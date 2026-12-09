"""Remote Streamable HTTP MCP server (/mcp) and personal Bearer token management."""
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
from storage import _read_json, _write_json, audit, token_hash
from auth import has_capability, load_users
from policy import Principal, decide, system_function
from projects import _resolve_project_ref, op_members, op_projects, visible_projects_for
from attachments import project_item_attachments_dispatch, todo_attachments_dispatch
from comments import comments_dispatch
from project_items import project_items_dispatch
from todos import todo_dispatch

def _load_mcp_tokens() -> dict:
    data = _read_json(MCP_TOKENS, {})
    return data if isinstance(data, dict) else {}


def _save_mcp_tokens(data: dict) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    _write_json(MCP_TOKENS, data)
    try:
        os.chmod(MCP_TOKENS, 0o600)
    except Exception:
        pass


def mcp_endpoint_url() -> str:
    return f"{PUBLIC_CHAT_BASE.rstrip('/')}/mcp"


def mcp_token_status(username: str) -> dict:
    with MCP_TOKEN_LOCK:
        row = _load_mcp_tokens().get(username)
    if not isinstance(row, dict) or not row.get("hash"):
        return {"ok": True, "active": False, "url": mcp_endpoint_url()}
    return {
        "ok": True,
        "active": True,
        "prefix": row.get("prefix") or "",
        "createdAt": row.get("createdAt"),
        "lastUsedAt": row.get("lastUsedAt"),
        "url": mcp_endpoint_url(),
    }


def mcp_token_rotate(username: str) -> dict:
    """Issue or rotate the caller's personal MCP token. Only SHA-256 is stored."""
    plaintext = "sdmcp_" + secrets.token_urlsafe(32)
    now = int(time.time())
    prefix = plaintext[:12] + "…"
    with MCP_TOKEN_LOCK:
        tokens = _load_mcp_tokens()
        tokens[username] = {
            "hash": token_hash(plaintext),
            "prefix": prefix,
            "createdAt": now,
            "lastUsedAt": None,
        }
        _save_mcp_tokens(tokens)
    audit({"kind": "mcp", "op": "token-rotate", "account": username, "result": "ok"})
    return {
        "ok": True,
        "active": True,
        "token": plaintext,
        "prefix": prefix,
        "createdAt": now,
        "lastUsedAt": None,
        "url": mcp_endpoint_url(),
    }


def mcp_token_revoke(username: str) -> dict:
    with MCP_TOKEN_LOCK:
        tokens = _load_mcp_tokens()
        existed = username in tokens
        if existed:
            tokens.pop(username, None)
            _save_mcp_tokens(tokens)
    audit({"kind": "mcp", "op": "token-revoke", "account": username, "existed": existed, "result": "ok"})
    return {"ok": True, "active": False, "url": mcp_endpoint_url()}


def resolve_mcp_bearer(auth_header: str) -> tuple[str, dict] | None:
    """Authenticate `Authorization: Bearer <token>` against stored SHA-256 hashes."""
    header = str(auth_header or "").strip()
    if not header.lower().startswith("bearer "):
        return None
    supplied = header[7:].strip()
    if not supplied:
        return None
    supplied_hash = token_hash(supplied)
    matched_user = None
    with MCP_TOKEN_LOCK:
        tokens = _load_mcp_tokens()
        for uname, row in tokens.items():
            if isinstance(row, dict) and row.get("hash") and hmac.compare_digest(str(row["hash"]), supplied_hash):
                matched_user = uname
                row["lastUsedAt"] = int(time.time())
                tokens[uname] = row
                _save_mcp_tokens(tokens)
                break
    if not matched_user:
        return None
    users = load_users()
    user = users.get(matched_user)
    if not isinstance(user, dict) or user.get("status") != "active":
        return None
    return matched_user, user


MCP_TOOLS = [
    {
        "name": "team_projects",
        "description": "获取当前账号有权限参与的组织与项目列表（含项目 ID、名称、所属组织、别名 aliases、状态及项目成员 username/note）与东八区当前日期星期。",
        "inputSchema": {"type": "object", "additionalProperties": False, "properties": {}},
    },
    {
        "name": "team_members",
        "description": "获取当前账号可见的已激活团队成员列表（含账号名 username 与岗位/称呼别名 note；普通成员仅见同项目协作成员）以及东八区当前日期与星期。",
        "inputSchema": {"type": "object", "additionalProperties": False, "properties": {}},
    },
    {
        "name": "team_todo_list",
        "description": "查询团队待办事项。可按视角（mine/created/all）、状态（open/done/all）、项目（ID/名称/别名/none）、关键词、负责人筛选；默认附带回执文字与附件清单（id/filename/size）及待我确认接收的转交任务，支持 unsynced_only=true 仅拉未同步条目。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "scope": {"type": "string", "enum": ["mine", "created", "all"]},
                "status": {"type": "string", "enum": ["open", "done", "all"]},
                "project": {"type": "string"},
                "keyword": {"type": "string"},
                "assignee": {"type": "string"},
                "include_replies": {"type": "boolean"},
                "unsynced_only": {"type": "boolean"},
            },
        },
    },
    {
        "name": "team_todo_create",
        "description": "创建并指派团队待办（支持单条或 items 批量）。【强制安全与项目归属规则】1) 每次派活前必须询问用户是否关联某个具体项目（提供可用项目清单）或传 project='none' 作为普通办公任务；2) 未获得用户明确确认前禁止传 confirmed=true，默认仅干跑校验并返回预览与可用项目清单不写库。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "title": {"type": "string"},
                "assignee": {"type": "string"},
                "project": {"type": "string"},
                "description": {"type": "string"},
                "priority": {"type": "string", "enum": ["high", "normal", "low"]},
                "due_date": {"type": "string"},
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["title", "assignee"],
                        "properties": {
                            "title": {"type": "string"},
                            "assignee": {"type": "string"},
                            "project": {"type": "string"},
                            "description": {"type": "string"},
                            "priority": {"type": "string", "enum": ["high", "normal", "low"]},
                            "due_date": {"type": "string"},
                        },
                    },
                },
                "confirmed": {"type": "boolean"},
            },
        },
    },
    {
        "name": "team_todo_update",
        "description": "更新或删除已有团队待办：提交/补充回执（reply_text/reply_summary，完成任务必须有非空回执文字或至少1个附件）、发起/接收/退回/撤回转交（transfer_to / transfer_action）、回写 synced_ref 去重编号；创建人或管理员可改派/编辑/重开/删除（delete=true 或改派 assignee 前，必须先向用户说明并取得同意，再传 confirmed=true——服务端对删除/改派驻留 428 二次确认）。普通员工禁止编辑/删除或绕过确认直接改派。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["id"],
            "properties": {
                "id": {"type": "integer"},
                "status": {"type": "string", "enum": ["open", "in_progress", "done"]},
                "assignee": {"type": "string"},
                "project": {"type": "string"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "priority": {"type": "string", "enum": ["high", "normal", "low"]},
                "due_date": {"type": "string"},
                "reply_text": {"type": "string"},
                "reply_summary": {"type": "string"},
                "synced_ref": {"type": "string"},
                "transfer_to": {"type": "string"},
                "transfer_note": {"type": "string"},
                "transfer_action": {"type": "string", "enum": ["transfer", "accept", "reject", "cancel"]},
                "comment": {"type": "string"},
                "delete": {"type": "boolean"},
                "confirmed": {"type": "boolean"},
            },
        },
    },
    {
        "name": "team_attachment_read",
        "description": "读取指定待办或项目需求/Bug 附件的内容（严格校验当前账号的项目与任务可见权限）：.txt/.md/.csv/.json/.log 返回纯文本，.xlsx 自动提取各工作表内容，图片/二进制返回元信息与受控下载路径。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["id"],
            "properties": {
                "id": {"type": "integer"},
                "kind": {"type": "string", "enum": ["todo", "project_item"]},
            },
        },
    },
    {
        "name": "team_project_inbox",
        "description": "拉取指定项目（或全部已授权项目）的「待审核需求 / Bug / 关联待办与回执」收件箱。默认 ready_only=true 仅拉取就绪项（待审核需求/Bug 及已完成带回执的关联待办）；传 unsynced_only=true 可过滤已同步到代码仓需求池的条目。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "project": {"type": "string"},
                "kind": {"type": "string", "enum": ["all", "requirement", "bug", "todo"]},
                "status": {"type": "string", "enum": ["all", "pending", "accepted", "done", "rejected"]},
                "ready_only": {"type": "boolean"},
                "unsynced_only": {"type": "boolean"},
            },
        },
    },
    {
        "name": "team_project_item_update",
        "description": "更新项目需求或 Bug 条目的处理状态与回写结果（仅管理员或项目负责人）：入池时置 accepted 并写 synced_ref，上线修复后置 done 并写 resolution_note，或驳回置 rejected。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["id"],
            "properties": {
                "id": {"type": "integer"},
                "status": {"type": "string", "enum": ["pending", "accepted", "done", "rejected"]},
                "resolution_note": {"type": "string"},
                "synced_ref": {"type": "string"},
                "comment": {"type": "string"},
            },
        },
    },
]


def _mcp_tool_result(data: dict, *, is_error: bool = False, text_summary: str | None = None) -> dict:
    txt = text_summary if text_summary is not None else json.dumps(data, ensure_ascii=False, indent=2)
    return {
        "content": [{"type": "text", "text": txt}],
        "structuredContent": data,
        "isError": is_error,
    }


def _mcp_execute_tool(actor: str, user: dict | None, name: str, args: dict) -> dict:
    args = args if isinstance(args, dict) else {}

    # 0.52.0: the four team_todo_* tools are the `todos` system function; the
    # verdict comes from policy.py, not from a grant of their own.
    if not decide(Principal(actor, user), "use", system_function("todos")):
        audit({"kind": "mcp", "op": name, "account": actor, "result": "denied", "status": 403, "need": "todos"})
        return _mcp_tool_result({"ok": False, "status": 403, "error": "this account has no tab.todos"}, is_error=True, text_summary="[403] this account has no tab.todos")

    if name == "team_projects":
        res = op_projects(actor, user)
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok"})
        return _mcp_tool_result(res)

    if name == "team_members":
        res = op_members(actor, user)
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok"})
        return _mcp_tool_result(res)

    if name == "team_todo_list":
        payload = {
            "action": "list",
            "scope": args.get("scope") or "mine",
            "status": args.get("status") or "open",
            "include_replies": args.get("include_replies", True) is not False,
        }
        if args.get("unsynced_only") is True:
            payload["unsynced_only"] = True
        for k in ("project", "keyword", "assignee"):
            if args.get(k):
                payload[k] = args[k]
        code, res = todo_dispatch(actor, user, payload)
        if code >= 400:
            audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
            return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "error")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'error')}")
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok", "count": len(res.get("todos") or [])})
        return _mcp_tool_result(res)

    if name == "team_todo_create":
        top_proj = str(args.get("project") or "").strip()
        if isinstance(args.get("items"), list) and len(args["items"]) > 0:
            drafts = [
                {
                    "title": str((e or {}).get("title") or "").strip(),
                    "assignee": str((e or {}).get("assignee") or "").strip(),
                    "description": str((e or {}).get("description") or "").strip(),
                    "priority": str((e or {}).get("priority") or "normal").strip() or "normal",
                    "due_date": "" if (e or {}).get("due_date") is None else str((e or {}).get("due_date")).strip(),
                    "project": top_proj if (e or {}).get("project") is None else str((e or {}).get("project")).strip(),
                }
                for e in args["items"]
            ]
        elif args.get("title") is not None or args.get("assignee") is not None:
            drafts = [
                {
                    "title": str(args.get("title") or "").strip(),
                    "assignee": str(args.get("assignee") or "").strip(),
                    "description": str(args.get("description") or "").strip(),
                    "priority": str(args.get("priority") or "normal").strip() or "normal",
                    "due_date": "" if args.get("due_date") is None else str(args.get("due_date")).strip(),
                    "project": top_proj,
                }
            ]
        else:
            return _mcp_tool_result({"ok": False, "status": 400, "error": "title+assignee or items required"}, is_error=True)

        confirmed = args.get("confirmed") is True
        previews = []
        for idx, draft in enumerate(drafts, start=1):
            code, chk = todo_dispatch(actor, user, {"action": "create", "dryRun": True, **draft})
            if code >= 400:
                audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
                return _mcp_tool_result({"ok": False, "status": code, "error": f"item {idx}: {chk.get('error', 'invalid')}"}, is_error=True, text_summary=f"[{code}] {chk.get('error', 'invalid')}")
            previews.append(chk.get("preview"))
        if not confirmed:
            vis_projs = [
                {"id": p["id"], "name": p["name"], "org_name": p["org_name"], "aliases": p["aliases"]}
                for p in visible_projects_for(actor, user)
                if p.get("status") != "archived"
            ]
            undecided = bool(vis_projs) and any(
                not str(d.get("project") or "").strip() for d in drafts
            )
            hint_lines = ["待确认预览（尚未写入，确认后请传 confirmed=true）：", json.dumps(previews, ensure_ascii=False, indent=2)]
            if undecided:
                proj_names = "、".join(f"#{p['id']} {p['name']}" for p in vis_projs)
                hint_lines.append(f"【必问项目归属】以上条目尚未指定是否关联项目。请向用户确认关联哪一个项目（可选：{proj_names}），或明确传 project='none' 作为普通办公任务。")
            return _mcp_tool_result(
                {
                    "ok": True,
                    "dryRun": True,
                    "needsConfirmation": True,
                    "project_decision_required": undecided,
                    "available_projects": vis_projs,
                    "preview": previews,
                    "created": [],
                },
                text_summary="\n".join(hint_lines),
            )
        created = []
        for draft in drafts:
            code, res = todo_dispatch(actor, user, {"action": "create", **draft})
            if code >= 400:
                return _mcp_tool_result({"ok": False, "status": code, "created": created, "error": res.get("error", "create failed")}, is_error=True)
            created.append(res.get("todo"))
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok", "created": len(created)})
        return _mcp_tool_result({"ok": True, "dryRun": False, "needsConfirmation": False, "created": created})

    if name == "team_todo_update":
        if args.get("delete") is True:
            todo_id = args.get("id")
            if args.get("confirmed") is not True:
                return _mcp_tool_result(
                    {"ok": True, "action": "delete", "id": todo_id, "dryRun": True, "needsConfirmation": True, "message": f"待确认删除 #{todo_id}，请先征得用户同意后再传 delete=true, confirmed=true"},
                )
            code, res = todo_dispatch(actor, user, {"action": "delete", "id": todo_id, "confirm": True})
            if code >= 400:
                audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
                return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "delete failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'delete failed')}")
            audit({"kind": "mcp", "op": name, "account": actor, "action": "delete", "result": "ok"})
            return _mcp_tool_result(res)
        t_act = str(args.get("transfer_action") or "").strip().lower()
        if t_act in ("transfer", "accept", "reject", "cancel") or args.get("transfer_to"):
            op_map = {
                "transfer": "transfer",
                "accept": "accept_transfer",
                "reject": "reject_transfer",
                "cancel": "cancel_transfer",
                "": "transfer",
            }
            t_payload = {"action": op_map[t_act], "id": args.get("id")}
            if args.get("transfer_to"):
                t_payload["to"] = args["transfer_to"]
            if args.get("transfer_note"):
                t_payload["note"] = args["transfer_note"]
            code, res = todo_dispatch(actor, user, t_payload)
            if code >= 400:
                audit({"kind": "mcp", "op": name, "account": actor, "action": t_payload["action"], "result": "denied" if code == 403 else "error", "status": code})
                return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "transfer failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'transfer failed')}")
            audit({"kind": "mcp", "op": name, "account": actor, "action": t_payload["action"], "result": "ok"})
            return _mcp_tool_result(res)
        comment_text = str(args.get("comment") or "").strip()
        payload = {"action": "update", "id": args.get("id")}
        for field in ("status", "assignee", "project", "title", "description", "priority", "due_date", "reply_text", "reply_summary", "synced_ref"):
            if field in args and args[field] is not None:
                payload[field] = args[field]
        # 0.53.0: 改派他人任务 is an L1 destructive action. The tool must have asked
        # the human first (confirmed=true), exactly like delete does.
        if "assignee" in payload and args.get("confirmed") is not True:
            return _mcp_tool_result(
                {
                    "ok": True,
                    "action": "reassign",
                    "id": args.get("id"),
                    "assignee": payload["assignee"],
                    "dryRun": True,
                    "needsConfirmation": True,
                    "message": f"待确认改派 #{args.get('id')} 给 {payload['assignee']}，请先征得用户同意后再传 assignee + confirmed=true",
                },
            )
        if payload.get("assignee") is not None:
            payload["confirm"] = True
        res = {"ok": True}
        if len(payload) > 2 or not comment_text:
            code, res = todo_dispatch(actor, user, payload)
            if code >= 400:
                audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
                return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "update failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'update failed')}")
        if comment_text:
            c_code, c_res = comments_dispatch(actor, user, {"action": "add", "target_type": "todo", "target_id": args.get("id"), "content": comment_text})
            if c_code >= 400:
                return _mcp_tool_result({"ok": False, "status": c_code, "error": c_res.get("error", "comment failed")}, is_error=True, text_summary=f"[{c_code}] {c_res.get('error', 'comment failed')}")
            res = {**res, "comment": c_res.get("comment"), "comments": c_res.get("comments")}
        audit({"kind": "mcp", "op": name, "account": actor, "action": "update", "result": "ok"})
        return _mcp_tool_result(res)

    if name == "team_attachment_read":
        code, res = todo_attachments_dispatch(actor, user, {"action": "read", "id": args.get("id"), "kind": args.get("kind") or "todo"})
        if code >= 400:
            audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
            return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "read failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'read failed')}")
        audit({"kind": "mcp", "op": name, "account": actor, "attId": args.get("id"), "result": "ok"})
        return _mcp_tool_result(res)

    if name == "team_project_inbox":
        payload = {
            "action": "inbox",
            "kind": args.get("kind") or "all",
            "status": args.get("status") or "all",
            "ready_only": args.get("ready_only", True) is not False,
            "unsynced_only": args.get("unsynced_only") is True,
        }
        if args.get("project"):
            payload["project"] = args["project"]
        code, res = project_items_dispatch(actor, user, payload)
        if code >= 400:
            audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
            return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "inbox failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'inbox failed')}")
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok", "items": len(res.get("items") or []), "todos": len(res.get("linkedTodos") or [])})
        return _mcp_tool_result(res)

    if name == "team_project_item_update":
        comment_text = str(args.get("comment") or "").strip()
        payload = {"action": "update", "id": args.get("id")}
        for field in ("status", "resolution_note", "synced_ref"):
            if field in args and args[field] is not None:
                payload[field] = args[field]
        res = {"ok": True}
        if len(payload) > 2 or not comment_text:
            code, res = project_items_dispatch(actor, user, payload)
            if code >= 400:
                audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
                return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "update failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'update failed')}")
        if comment_text:
            c_code, c_res = comments_dispatch(actor, user, {"action": "add", "target_type": "project_item", "target_id": args.get("id"), "content": comment_text})
            if c_code >= 400:
                return _mcp_tool_result({"ok": False, "status": c_code, "error": c_res.get("error", "comment failed")}, is_error=True, text_summary=f"[{c_code}] {c_res.get('error', 'comment failed')}")
            res = {**res, "comment": c_res.get("comment"), "comments": c_res.get("comments")}
        audit({"kind": "mcp", "op": name, "account": actor, "itemId": args.get("id"), "result": "ok"})
        return _mcp_tool_result(res)

    return _mcp_tool_result({"ok": False, "status": 404, "error": f"unknown tool {name}"}, is_error=True)


def mcp_handle_rpc(actor: str, user: dict | None, body) -> tuple[int, dict | None]:
    """Handle one MCP JSON-RPC 2.0 request over Streamable HTTP."""
    if not isinstance(body, dict) or body.get("jsonrpc") != "2.0" or not isinstance(body.get("method"), str):
        return 400, {"jsonrpc": "2.0", "id": body.get("id") if isinstance(body, dict) else None, "error": {"code": -32600, "message": "Invalid JSON-RPC 2.0 request"}}
    method = body["method"]
    req_id = body.get("id")
    params = body.get("params") if isinstance(body.get("params"), dict) else {}

    if method.startswith("notifications/") or ("id" not in body):
        return 202, None

    if method == "initialize":
        client_ver = str(params.get("protocolVersion") or MCP_PROTOCOL_VERSION)
        proto = client_ver if client_ver in ("2025-03-26", "2024-11-05") else MCP_PROTOCOL_VERSION
        audit({"kind": "mcp", "op": "initialize", "account": actor, "result": "ok"})
        return 200, {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": proto,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "spark-dash-gateway", "version": MCP_SERVER_VERSION},
            },
        }
    if method == "ping":
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": {}}
    if method == "tools/list":
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": {"tools": MCP_TOOLS}}
    if method == "tools/call":
        tool_name = str(params.get("name") or "").strip()
        tool_args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        if not tool_name:
            return 200, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": "missing tool name"}}
        result = _mcp_execute_tool(actor, user, tool_name, tool_args)
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": result}

    return 200, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"method not found: {method}"}}
