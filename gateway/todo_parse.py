"""Natural-language one-liner todo parser backed by the local Spark engine."""
from __future__ import annotations

import base64
import hashlib
import hmac
import http.client
import io
import json
import mimetypes
import os
import re
import secrets
import shutil
import sqlite3
import ssl
import subprocess
import sys
import threading
import time
import urllib.parse
import uuid
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from config import *
from storage import _todos_conn, add_usage, audit
from auth import has_capability, load_users
from ops import cached_engine_base, engine_model_name, recipe_entries
from projects import (
    _resolve_project_ref,
    active_member_directory,
    today_info,
    visible_projects_for,
)
from todo_helpers import _call_local_llm_parse, _validate_due_date, extract_json_payload

def build_todo_parse_messages(actor: str, user: dict | None, text: str, default_project_id: int | None = None) -> tuple[list[dict], list[dict], list[dict]]:
    """Build strictly isolated prompt messages containing ONLY the caller's
    authorized active projects and visible peers (never leaking unauthorized
    projects or out-of-org accounts)."""
    projects = [p for p in visible_projects_for(actor, user) if p.get("status") != "archived"]
    directory = active_member_directory(actor, user)
    info = today_info()

    proj_lines = []
    for p in projects:
        alias = f"（别名：{p['aliases']}）" if p.get("aliases") else ""
        mems = "、".join(
            f"{m['username']}({m['note']})" if m.get("note") else m["username"]
            for m in (p.get("members") or [])
        ) or "无成员"
        proj_lines.append(f"- id={p['id']} 名称={p['name']}{alias} 组织={p['org_name']} 成员=[{mems}]")
    mem_lines = [
        f"- {m['username']}" + (f"（{m['note']}）" if m.get("note") else "")
        for m in directory
    ]
    default_proj = next((p for p in projects if int(p["id"]) == default_project_id), None) if default_project_id else None
    default_hint = f"\n当前界面默认选中的项目：id={default_proj['id']} 名称={default_proj['name']}（若用户输入未提及其他项目，可归入此项目）。" if default_proj else ""

    system_prompt = (
        "你是团队待办解析器。把用户的一段自然语言拆成 1 到多条结构化待办草稿，只输出纯 JSON，禁止输出 markdown 围栏或多余解释。\n"
        f"当前日期（{info['timezone']}）：{info['today']} {info['weekday']}。\n"
        f"当前发起人账号：{actor}。\n"
        "可见项目列表：\n"
        + ("\n".join(proj_lines) if proj_lines else "（无项目）")
        + "\n可见成员列表（username 与岗位别名）：\n"
        + ("\n".join(mem_lines) if mem_lines else "（无成员）")
        + default_hint
        + "\n输出 JSON 格式："
        '{"items":[{"title":"简明任务标题(<=120字)","assignee":"必须为上述成员的精确username，不确定留空串","project":"匹配上述项目的精确id或名称，无匹配留空串","priority":"high或normal或low","due_date":"YYYY-MM-DD或空串","description":"补充说明或空串"}]}'
        "\n规则：\n"
        "1. 一句话涉及多人或多件事时拆成多条 items。\n"
        "2. 称呼/岗位别名必须映射到对应精确 username；不要编造不在列表中的人或项目。\n"
        "3. 相对时间（明天/后天/本周五/下周一/月底等）按东八区当前日期换算成 YYYY-MM-DD。\n"
        "4. 提到紧急/加急/高优/马上则 priority=high，不急/低优则 low，否则 normal。"
    )
    return [{"role": "system", "content": system_prompt}, {"role": "user", "content": text}], projects, directory


def _match_visible_member(raw: str, directory: list[dict]) -> str:
    candidate = str(raw or "").strip()
    if not candidate:
        return ""
    for m in directory:
        if m["username"] == candidate:
            return m["username"]
    low = candidate.lower()
    for m in directory:
        if m["username"].lower() == low:
            return m["username"]
    # Match unique alias/note token
    matches = [
        m["username"]
        for m in directory
        if low in str(m.get("note") or "").lower() or low in m["username"].lower()
    ]
    return matches[0] if len(matches) == 1 else ""


def todo_parse_dispatch(actor: str, user: dict | None, body: dict, llm_caller=None) -> tuple[int, dict]:
    """POST /v1/op/todos/parse (REQ-019): parse natural language into validated
    preview drafts without writing to SQLite."""
    if not has_capability(actor, user, "tab.todos"):
        audit({"kind": "todo", "op": "parse", "account": actor, "result": "denied", "need": "tab.todos"})
        return 403, {"ok": False, "error": "this account has no tab.todos"}

    raw_text = str(body.get("text") or "").strip()
    if not raw_text:
        return 400, {"ok": False, "error": "text is required"}
    if len(raw_text) > 2000:
        return 400, {"ok": False, "error": "text must be at most 2000 characters"}

    default_pid = None
    if body.get("default_project_id") not in (None, "", "none"):
        try:
            default_pid = int(body.get("default_project_id"))
        except (TypeError, ValueError):
            default_pid = None

    messages, projects, directory = build_todo_parse_messages(actor, user, raw_text, default_pid)
    caller = llm_caller or _call_local_llm_parse
    result, err = caller(messages)
    if err or not result:
        audit({"kind": "todo", "op": "parse", "account": actor, "result": "error", "error": str(err or "engine error")[:160]})
        return 503, {"ok": False, "error": f"AI 解析暂不可用：{err or '本地模型未响应'}，可切换手动填写"}

    usage = result.get("usage")
    if isinstance(usage, dict):
        add_usage(actor, usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0))

    parsed = extract_json_payload(result.get("content", ""))
    raw_items = parsed.get("items") if isinstance(parsed, dict) else parsed if isinstance(parsed, list) else None
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        audit({"kind": "todo", "op": "parse", "account": actor, "result": "error", "error": "invalid_json"})
        return 422, {"ok": False, "error": "模型未返回有效的待办结构，请重试或切换手动填写"}

    proj_by_id = {int(p["id"]): p for p in projects}
    drafts = []
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            for item in raw_items[:20]:
                if not isinstance(item, dict):
                    continue
                issues = []
                title = str(item.get("title") or "").strip()[:120]
                if not title:
                    issues.append("缺少标题")
                description = str(item.get("description") or "").strip()[:2000]
                priority = str(item.get("priority") or "normal").strip().lower()
                if priority not in TODO_PRIORITIES:
                    priority = "normal"

                due_raw = str(item.get("due_date") or "").strip()
                due_date, due_err = _validate_due_date(due_raw)
                if due_err:
                    due_date = None
                    issues.append(f"截止日期「{due_raw}」格式无效，请手动选择")

                proj_raw = item.get("project") if item.get("project") not in (None, "") else item.get("project_id")
                project_id = None
                project_name = None
                if proj_raw not in (None, ""):
                    p_ref, p_code, p_err = _resolve_project_ref(conn, proj_raw, actor, user, require_active=True)
                    if isinstance(p_ref, dict) and int(p_ref["id"]) in proj_by_id:
                        project_id = int(p_ref["id"])
                        project_name = p_ref["name"]
                    elif p_ref != "NONE" and p_err:
                        issues.append(f"项目「{proj_raw}」未匹配或无权限，请手动选择")

                assignee_raw = str(item.get("assignee") or "").strip()
                assignee = _match_visible_member(assignee_raw, directory)
                if not assignee:
                    if assignee_raw:
                        issues.append(f"未在可见成员中找到「{assignee_raw}」，请手动选择负责人")
                    else:
                        issues.append("未识别负责人，请手动选择")
                elif project_id is not None:
                    proj_members = {m["username"] for m in (proj_by_id[project_id].get("members") or [])}
                    if assignee not in proj_members:
                        issues.append(f"「{assignee}」不在项目「{project_name}」授权成员中，请调整项目或负责人")

                drafts.append(
                    {
                        "title": title,
                        "description": description,
                        "assignee": assignee,
                        "project_id": project_id,
                        "project_name": project_name,
                        "priority": priority,
                        "due_date": due_date or "",
                        "issues": issues,
                    }
                )
        finally:
            conn.close()

    if not drafts:
        return 422, {"ok": False, "error": "未解析出可用待办条目，请换一种说法或切换手动填写"}

    audit({"kind": "todo", "op": "parse", "account": actor, "count": len(drafts), "result": "ok"})
    return 200, {"ok": True, "items": drafts, "model": result.get("model") or ""}
