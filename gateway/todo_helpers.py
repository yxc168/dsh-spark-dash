"""Todo formatting, sorting, LLM reply summarization, and sidebar/tab badge summary."""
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
from storage import _todos_conn, add_usage, day_stamp
from auth import has_capability, is_admin_user
from ops import cached_engine_base, engine_model_name, recipe_entries
from projects import _has_any_projects, _project_lookup_map, user_project_ids
from attachments import _load_todo_attachments_map


def extract_json_payload(raw_text: str):
    """Tolerantly extract a JSON object/array from an LLM reply that may include
    <think>...</think> tags, markdown code fences, or surrounding prose."""
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", str(raw_text or ""), flags=re.I).strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.I)
    if fence:
        cleaned = fence.group(1).strip()
    for candidate in (cleaned,):
        try:
            return json.loads(candidate)
        except Exception:
            pass
    # Fallback: locate the first balanced JSON object or array
    for open_ch, close_ch in (("{", "}"), ("[", "]")):
        start = cleaned.find(open_ch)
        end = cleaned.rfind(close_ch)
        if start != -1 and end > start:
            try:
                return json.loads(cleaned[start : end + 1])
            except Exception:
                continue
    return None


def _call_local_llm_parse(messages: list[dict], timeout: int = 35) -> tuple[dict | None, str | None]:
    """Call the local inference engine on Spark for structured JSON parsing.
    Disables long thinking when supported and falls back cleanly on 400."""
    upstream = cached_engine_base()
    if not upstream:
        return None, "no engine is running on this Spark"
    host, port = upstream[0], upstream[1]
    model_id = engine_model_name(port)
    if not model_id:
        return None, "the local model engine did not report a served model"

    base_payload = {
        "model": model_id,
        "messages": messages,
        "temperature": 0.1,
        "max_tokens": 1024,
        "stream": False,
    }
    attempts = [
        {**base_payload, "chat_template_kwargs": {"enable_thinking": False}},
        base_payload,
    ]
    last_err = "model request failed"
    for idx, payload in enumerate(attempts):
        conn = http.client.HTTPConnection(host, port, timeout=timeout)
        try:
            conn.request(
                "POST",
                "/v1/chat/completions",
                body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )
            resp = conn.getresponse()
            raw = resp.read().decode("utf-8", errors="replace")
            if resp.status == 400 and idx == 0:
                last_err = f"engine rejected thinking flag (400): {raw[:160]}"
                continue
            if resp.status < 200 or resp.status >= 300:
                return None, f"engine returned HTTP {resp.status}: {raw[:160]}"
            data = json.loads(raw)
            choice = (data.get("choices") or [{}])[0]
            content = ((choice.get("message") or {}).get("content") or "").strip()
            return {"content": content, "usage": data.get("usage"), "model": model_id}, None
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
            if idx == 0 and "timed out" not in last_err.lower():
                continue
            return None, last_err
        finally:
            conn.close()
    return None, last_err

def _validate_due_date(raw) -> tuple[str | None, str | None]:
    if raw is None:
        return None, None
    text = str(raw).strip()
    if not text:
        return None, None
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return None, "due_date must be YYYY-MM-DD"
    try:
        datetime.strptime(text, "%Y-%m-%d")
    except ValueError:
        return None, "due_date is not a valid calendar date"
    return text, None

def _todo_sort_key(row: dict, today: str):
    done = row["status"] == "done"
    if done:
        return (1, 0, "", 0, -(int(row.get("completed_at") or row.get("updated_at") or 0)), -int(row["id"]))
    due = row.get("due_date") or ""
    overdue = bool(due) and due < today
    has_due = 0 if due else 1
    due_key = due if due else "9999-99-99"
    rank = TODO_PRIORITY_RANK.get(row.get("priority") or "normal", 1)
    return (0, 0 if overdue else 1, f"{has_due}:{due_key}", rank, -int(row.get("created_at") or 0), -int(row["id"]))


def _todo_public(
    row: sqlite3.Row | dict,
    actor: str,
    can_view_all: bool,
    today: str,
    project_map: dict[int, tuple[str, str]] | None = None,
    is_admin: bool = False,
    allowed_pids: set[int] | None = None,
    attachments_map: dict[int, list[dict]] | None = None,
    include_replies: bool = True,
    comments_map: dict[int, list[dict]] | None = None,
) -> dict:
    item = dict(row)
    tid = int(item["id"])
    due = item.get("due_date") or None
    done = item["status"] == "done"
    pid = int(item["project_id"]) if item.get("project_id") is not None else None
    pname, oname = (project_map or {}).get(pid, (None, None)) if pid is not None else (None, None)
    transfer_to = item.get("transfer_to") or None
    is_creator = item["creator"] == actor
    is_assignee = item["assignee"] == actor
    is_manager = is_admin or (can_view_all and (pid is None or (allowed_pids is not None and pid in allowed_pids)))
    return {
        "id": tid,
        "title": item["title"],
        "description": item["description"] or "",
        "creator": item["creator"],
        "assignee": item["assignee"],
        "priority": item["priority"],
        "status": item["status"],
        "due_date": due,
        "project_id": pid,
        "project_name": pname,
        "org_name": oname,
        "reply_text": (item.get("reply_text") or "") if include_replies else "",
        "reply_summary": item.get("reply_summary") or "",
        "replied_by": item.get("replied_by") or None,
        "replied_at": int(item["replied_at"]) if item.get("replied_at") is not None else None,
        "synced_ref": item.get("synced_ref") or None,
        "attachments": (attachments_map or {}).get(tid, []),
        "comments": (comments_map or {}).get(tid, []),
        "comment_count": len((comments_map or {}).get(tid, [])),
        "transfer_to": transfer_to,
        "transfer_by": item.get("transfer_by") or None,
        "transfer_note": item.get("transfer_note") or "",
        "transfer_at": int(item["transfer_at"]) if item.get("transfer_at") is not None else None,
        "transfer_reject_note": item.get("transfer_reject_note") or "",
        "transfer_rejected_by": item.get("transfer_rejected_by") or None,
        "created_at": int(item["created_at"]),
        "updated_at": int(item["updated_at"]),
        "completed_at": int(item["completed_at"]) if item.get("completed_at") is not None else None,
        "overdue": (not done) and bool(due) and due < today,
        "canStatus": bool(is_creator or is_assignee or is_manager),
        "canReply": bool(is_creator or is_assignee or is_manager),
        "canTransfer": bool((not done) and is_assignee and not transfer_to),
        "canCancelTransfer": bool((not done) and bool(transfer_to) and (is_assignee or is_creator or is_manager)),
        "canDecideTransfer": bool((not done) and transfer_to == actor),
        "canReassign": bool(is_creator or is_manager),
        "canEdit": bool(is_creator or is_manager),
        "canDelete": bool(is_creator or is_manager),
        "canReopen": bool(done and (is_creator or is_manager)),
    }


def _summarize_reply_with_llm(title: str, reply_text: str, timeout: int = 15) -> tuple[str | None, dict | None]:
    """Optional non-blocking LLM summarizer for long todo replies (REQ-021/022).
    Failure or timeout returns (None, None) and never blocks reply persistence."""
    messages = [
        {
            "role": "system",
            "content": "你是团队协作回执提炼助手。请把下面的待办回执原文提炼为 1~3 句简洁中文要点摘要（不超过 200 字），保留关键数字、结论与链接，禁止废话与 markdown 标题。",
        },
        {
            "role": "user",
            "content": f"任务标题：{title}\n回执原文：\n{reply_text[:4000]}",
        },
    ]
    res, err = _call_local_llm_parse(messages, timeout=timeout)
    if err or not res:
        return None, None
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", str(res.get("content") or ""), flags=re.I).strip()
    cleaned = cleaned[:TODO_SUMMARY_MAX].strip()
    return (cleaned or None), res.get("usage")


def _maybe_spawn_reply_summary(todo_id: int, title: str, reply_text: str, actor: str, summarizer=None) -> bool:
    """Spawn a best-effort daemon thread to populate reply_summary asynchronously.
    Strictly non-blocking: reply_text is already committed to SQLite before this runs."""
    if not reply_text or len(reply_text.strip()) < 40:
        return False
    if summarizer is None and os.environ.get("SPARK_DASH_DISABLE_ASYNC_SUMMARY") == "1":
        return False

    def _worker():
        try:
            fn = summarizer or _summarize_reply_with_llm
            out = fn(title, reply_text)
            if isinstance(out, tuple):
                summary_text, usage = out
            else:
                summary_text, usage = out, None
            if isinstance(usage, dict):
                add_usage(actor, usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0))
            summary_text = str(summary_text or "").strip()[:TODO_SUMMARY_MAX]
            if not summary_text:
                return
            with TODOS_LOCK:
                conn = _todos_conn()
                try:
                    conn.execute(
                        "UPDATE todos SET reply_summary = ?, updated_at = ? WHERE id = ? AND reply_text = ? AND (reply_summary = '' OR reply_summary IS NULL)",
                        (summary_text, int(time.time()), int(todo_id), reply_text),
                    )
                    conn.commit()
                finally:
                    conn.close()
        except Exception:
            pass

    t = threading.Thread(target=_worker, daemon=True)
    t.start()
    return True

def todo_summary(actor: str, user: dict | None) -> dict:
    can_view_all = has_capability(actor, user, "todos.view_all")
    admin = is_admin_user(user)
    today = day_stamp()
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            open_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM todos WHERE assignee = ? AND status != 'done'",
                    (actor,),
                ).fetchall()
            ]
            open_rows.sort(key=lambda r: _todo_sort_key(r, today))
            project_map = _project_lookup_map(conn)
            my_open = len(open_rows)
            my_overdue = sum(1 for r in open_rows if r.get("due_date") and r["due_date"] < today)
            my_open_ids = [int(r["id"]) for r in open_rows]
            top_open = []
            for r in open_rows[:2]:
                pid = int(r["project_id"]) if r.get("project_id") is not None else None
                pname = project_map.get(pid, (None, None))[0] if pid is not None else None
                top_open.append(
                    {
                        "id": int(r["id"]),
                        "title": r["title"],
                        "due_date": r.get("due_date") or None,
                        "priority": r.get("priority") or "normal",
                        "project_name": pname,
                        "creator": r["creator"],
                        "overdue": bool(r.get("due_date")) and r["due_date"] < today,
                    }
                )
            # Pending incoming transfers awaiting actor's acceptance (REQ-022)
            transfer_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM todos WHERE transfer_to = ? AND status != 'done' ORDER BY transfer_at DESC, id DESC",
                    (actor,),
                ).fetchall()
            ]
            incoming_transfer_ids = [int(r["id"]) for r in transfer_rows]
            incoming_transfers = []
            for r in transfer_rows[:5]:
                pid = int(r["project_id"]) if r.get("project_id") is not None else None
                pname = project_map.get(pid, (None, None))[0] if pid is not None else None
                incoming_transfers.append(
                    {
                        "id": int(r["id"]),
                        "title": r["title"],
                        "transfer_by": r.get("transfer_by") or r["assignee"],
                        "transfer_note": r.get("transfer_note") or "",
                        "project_name": pname,
                    }
                )
            # Completed todos created by actor & finished by someone else -> creator notification delta
            done_created_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT id, title, assignee, reply_summary, reply_text, completed_at FROM todos WHERE creator = ? AND assignee != ? AND status = 'done' ORDER BY completed_at DESC, id DESC LIMIT 50",
                    (actor, actor),
                ).fetchall()
            ]
            my_created_done_ids = [int(r["id"]) for r in done_created_rows]
            my_created_done_top = [
                {
                    "id": int(r["id"]),
                    "title": r["title"],
                    "assignee": r["assignee"],
                    "reply_summary": r.get("reply_summary") or "",
                    "reply_text_preview": str(r.get("reply_text") or "")[:120],
                    "completed_at": int(r["completed_at"]) if r.get("completed_at") is not None else None,
                }
                for r in done_created_rows[:5]
            ]
            created_open = conn.execute(
                "SELECT COUNT(*) FROM todos WHERE creator = ? AND status != 'done'",
                (actor,),
            ).fetchone()[0]
            if not can_view_all:
                total_open = None
            elif admin or not _has_any_projects(conn):
                total_open = conn.execute("SELECT COUNT(*) FROM todos WHERE status != 'done'").fetchone()[0]
            else:
                pids = [int(r["project_id"]) for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()]
                if pids:
                    placeholders = ",".join("?" for _ in pids)
                    total_open = conn.execute(
                        f"SELECT COUNT(*) FROM todos WHERE status != 'done' AND (project_id IN ({placeholders}) OR (project_id IS NULL AND (creator = ? OR assignee = ?)))",
                        [*pids, actor, actor],
                    ).fetchone()[0]
                else:
                    total_open = conn.execute(
                        "SELECT COUNT(*) FROM todos WHERE status != 'done' AND project_id IS NULL AND (creator = ? OR assignee = ?)",
                        (actor, actor),
                    ).fetchone()[0]
            if admin:
                pend_items = conn.execute("SELECT COUNT(*) FROM project_items WHERE status = 'pending'").fetchone()[0]
                ready_todos = conn.execute("SELECT COUNT(*) FROM todos WHERE project_id IS NOT NULL AND status = 'done' AND (synced_ref IS NULL OR synced_ref = '')").fetchone()[0]
                admin_pending_inbox = int(pend_items) + int(ready_todos)
            else:
                admin_pending_inbox = 0
        finally:
            conn.close()
    return {
        "ok": True,
        "username": actor,
        "canViewAll": can_view_all,
        "myOpenCount": int(my_open),
        "myOverdueCount": int(my_overdue),
        "incomingTransferCount": len(incoming_transfer_ids),
        "myBadgeCount": int(my_open) + len(incoming_transfer_ids),
        "adminPendingInboxCount": admin_pending_inbox,
        "myOpenIds": my_open_ids,
        "incomingTransferIds": incoming_transfer_ids,
        "incomingTransfers": incoming_transfers,
        "myCreatedDoneIds": my_created_done_ids,
        "myCreatedDoneTop": my_created_done_top,
        "topOpen": top_open,
        "createdOpenCount": int(created_open),
        "totalOpenCount": int(total_open) if total_open is not None else None,
    }
