"""Team todos CRUD, reply flow with completion guard, and two-step colleague transfer."""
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
from storage import _todos_conn, audit, day_stamp, user_project_ids
from auth import has_capability, is_admin_user, load_users
from projects import (
    _can_view_todo,
    _check_project_assignment,
    _has_any_projects,
    _project_lookup_map,
    _resolve_project_ref,
    active_members,
    visible_member_usernames,
)
from attachments import _load_todo_attachments_map
from comments import _delete_comments_for, _load_comments_map
from notify import notify_event_async
from domains import GLOBAL_DOMAIN, todo_domain
import confirm
from policy import Principal, can_manage_row, decide, system_function, visible_domains
from todo_helpers import (
    _maybe_spawn_reply_summary,
    _todo_public,
    _todo_sort_key,
    _validate_due_date,
    todo_summary,
)


def _feedback_assignee(conn: sqlite3.Connection, project_row: dict | None) -> str:
    """REQ-034: project feedback lands on the project owner, else the active admin.

    Project users open a requirement/bug from the project menu; it must become a
    todo on the owner's board without asking the reporter to pick an assignee.
    """
    if project_row is not None:
        owner = conn.execute(
            "SELECT username FROM project_members WHERE project_id = ? AND role = 'owner' ORDER BY rowid ASC LIMIT 1",
            (int(project_row["id"]),),
        ).fetchone()
        if owner and owner["username"] in active_members():
            return str(owner["username"])
    for name, row in load_users().items():
        if isinstance(row, dict) and row.get("status") == "active" and row.get("role") == "admin":
            return name
    return ""


def todo_dispatch(actor: str, user: dict | None, body: dict) -> tuple[int, dict]:
    """Handle /v1/op/todos with strict server-side permission, project isolation and audit checks."""
    # 0.52.0: 待办 is a system function, so the door is `policy.decide`, not a grant.
    if not decide(Principal(actor, user), "use", system_function("todos")):
        audit({"kind": "todo", "op": str(body.get("action") or "list"), "account": actor, "result": "denied", "need": "todos"})
        return 403, {"ok": False, "error": "this account has no tab.todos"}

    action = str(body.get("action") or "list").strip()
    admin = is_admin_user(user)
    # 0.50.0: 待办 is a global function; every account may ask for `scope=all`.
    # What comes back is limited by data domain, not by a separate "view all"
    # capability -- holding a menu grants everything that menu covers.
    can_view_all = True
    today = day_stamp()

    if action == "summary":
        return 200, todo_summary(actor, user)

    if action == "list":
        scope = str(body.get("scope") or "mine").strip()
        if scope not in ("mine", "created", "all"):
            return 400, {"ok": False, "error": "scope must be mine, created or all"}
        if scope == "all" and not can_view_all:
            audit({"kind": "todo", "op": "list", "scope": "all", "account": actor, "result": "denied", "need": "todos.view_all"})
            return 403, {"ok": False, "error": "this account has no todos.view_all"}
        status_filter = str(body.get("status") or "open").strip()
        if status_filter not in ("open", "done", "all"):
            return 400, {"ok": False, "error": "status must be open, done or all"}

        raw_proj = body.get("project_id") if body.get("project_id") not in (None, "") else body.get("project")
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                proj_ref, p_code, p_err = _resolve_project_ref(conn, raw_proj, actor, user, require_active=False)
                if p_err:
                    if p_code == 403:
                        audit({"kind": "todo", "op": "list", "account": actor, "project": str(raw_proj), "result": "denied"})
                    return p_code or 400, {"ok": False, "error": p_err}

                clauses = []
                params = []
                if scope == "mine":
                    clauses.append("assignee = ?")
                    params.append(actor)
                elif scope == "created":
                    clauses.append("creator = ?")
                    params.append(actor)
                elif scope == "all" and not admin:
                    domains = visible_domains(Principal(actor, user, conn, allowed_pids))
                    if "*" not in domains:
                        placeholders = ",".join("?" for _ in domains)
                        clauses.append(
                            f"(domain IN ({placeholders}) OR creator = ? OR assignee = ? OR transfer_to = ?)"
                        )
                        params.extend(sorted(domains))
                        params.extend([actor, actor, actor])

                if proj_ref == "NONE":
                    clauses.append("project_id IS NULL")
                elif isinstance(proj_ref, dict):
                    clauses.append("project_id = ?")
                    params.append(int(proj_ref["id"]))

                if status_filter == "open":
                    clauses.append("status != 'done'")
                elif status_filter == "done":
                    clauses.append("status = 'done'")
                assignee_filter = str(body.get("assignee") or "").strip()
                if assignee_filter:
                    clauses.append("assignee = ?")
                    params.append(assignee_filter)
                if body.get("unsynced_only") is True:
                    clauses.append("(synced_ref IS NULL OR synced_ref = '')")
                where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
                rows = [dict(r) for r in conn.execute(f"SELECT * FROM todos {where}", params).fetchall()]
                incoming_rows = []
                if scope == "mine" and status_filter != "done":
                    inc_clauses = ["transfer_to = ?", "status != 'done'"]
                    inc_params: list = [actor]
                    if proj_ref == "NONE":
                        inc_clauses.append("project_id IS NULL")
                    elif isinstance(proj_ref, dict):
                        inc_clauses.append("project_id = ?")
                        inc_params.append(int(proj_ref["id"]))
                    incoming_rows = [
                        dict(r)
                        for r in conn.execute(
                            f"SELECT * FROM todos WHERE {' AND '.join(inc_clauses)} ORDER BY transfer_at DESC, id DESC",
                            inc_params,
                        ).fetchall()
                    ]
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, rows + incoming_rows)
                comments_map = _load_comments_map(conn, "todo", [int(r["id"]) for r in rows + incoming_rows])
            finally:
                conn.close()
        keyword = str(body.get("keyword") or "").strip().lower()
        if keyword:
            rows = [
                r for r in rows
                if keyword in str(r.get("title") or "").lower() or keyword in str(r.get("description") or "").lower()
            ]
        include_replies = body.get("include_replies", True) is not False
        rows.sort(key=lambda r: _todo_sort_key(r, today))
        items = [
            _todo_public(r, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, include_replies, comments_map)
            for r in rows
        ]
        incoming_public = [
            _todo_public(r, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, include_replies, comments_map)
            for r in incoming_rows
        ]
        summary = todo_summary(actor, user)
        return 200, {
            "ok": True,
            "todos": items,
            "incomingTransfers": incoming_public,
            "summary": summary,
            "scope": scope,
            "status": status_filter,
        }

    if action == "create":
        title = str(body.get("title") or "").strip()
        if not title:
            return 400, {"ok": False, "error": "title is required"}
        if len(title) > 120:
            return 400, {"ok": False, "error": "title must be at most 120 characters"}
        description = str(body.get("description") or "").strip()
        if len(description) > 2000:
            return 400, {"ok": False, "error": "description must be at most 2000 characters"}
        assignee = str(body.get("assignee") or "").strip()
        feedback = body.get("feedback") is True
        priority = str(body.get("priority") or "normal").strip()
        if priority not in TODO_PRIORITIES:
            return 400, {"ok": False, "error": "priority must be high, normal or low"}
        due_date, due_err = _validate_due_date(body.get("due_date"))
        if due_err:
            return 400, {"ok": False, "error": due_err}

        raw_proj = body.get("project_id") if body.get("project_id") not in (None, "") else body.get("project")
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                proj_ref, p_code, p_err = _resolve_project_ref(conn, raw_proj, actor, user, require_active=True)
                if p_err:
                    if p_code == 403:
                        audit({"kind": "todo", "op": "create", "account": actor, "project": str(raw_proj), "result": "denied"})
                    return p_code or 400, {"ok": False, "error": p_err}
                project_row = proj_ref if isinstance(proj_ref, dict) else None
                if feedback and project_row is None:
                    return 400, {"ok": False, "error": "feedback requires a project"}
                # REQ-034: feedback without an explicit assignee lands on the
                # project owner (or the active admin when the project has none).
                if not assignee and feedback:
                    assignee = _feedback_assignee(conn, project_row)
                    if not assignee:
                        return 400, {"ok": False, "error": "no project owner or active admin to receive this feedback"}
                if not assignee:
                    return 400, {"ok": False, "error": "assignee is required"}
                if assignee not in active_members():
                    return 400, {"ok": False, "error": f"assignee '{assignee}' is not an active account"}
                a_code, a_err = _check_project_assignment(conn, actor, user, project_row, assignee)
                if a_err:
                    audit({"kind": "todo", "op": "create", "account": actor, "assignee": assignee, "projectId": project_row["id"] if project_row else None, "result": "denied"})
                    return a_code or 400, {"ok": False, "error": a_err}

                pid = int(project_row["id"]) if project_row else None
                domain = f"project:{pid}" if pid is not None else str(body.get("domain") or GLOBAL_DOMAIN).strip()
                if pid is None and domain != GLOBAL_DOMAIN and "*" not in (domains := visible_domains(Principal(actor, user, conn, allowed_pids))) and domain not in domains:
                    return 400, {"ok": False, "error": f"this account has no menu for domain '{domain}'"}

                if body.get("dryRun") is True:
                    return 200, {
                        "ok": True,
                        "dryRun": True,
                        "preview": {
                            "title": title,
                            "description": description,
                            "creator": actor,
                            "assignee": assignee,
                            "priority": priority,
                            "due_date": due_date,
                            "project_id": pid,
                            "project_name": project_row["name"] if project_row else None,
                            "org_name": project_row["org_name"] if project_row else None,
                        },
                    }
                cur = conn.execute(
                    """
                    INSERT INTO todos (title, description, creator, assignee, priority, status, due_date, project_id, domain, created_at, updated_at, completed_at)
                    VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, NULL)
                    """,
                    (title, description, actor, assignee, priority, due_date, pid, domain, now, now),
                )
                todo_id = cur.lastrowid
                conn.commit()
                row = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [row])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "create", "account": actor, "todoId": int(todo_id), "assignee": assignee, "projectId": pid, "priority": priority, "result": "ok"})
        pub = _todo_public(row, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True)
        notify_event_async("todo_created", {"project_name": pub.get("project_name"), "title": title, "actor": actor, "assignee": assignee, "due_date": due_date or ""}, project_id=pid)
        return 200, {"ok": True, "todo": pub, "summary": todo_summary(actor, user)}

    if action == "update":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                existing_pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_creator = existing["creator"] == actor
                is_assignee = existing["assignee"] == actor
                is_manager = can_manage_row(Principal(actor, user, conn, allowed_pids), existing) and existing["assignee"] != actor

                if not (is_creator or is_assignee or is_manager):
                    audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "not allowed to update this todo"}

                content_keys = [k for k in ("title", "description", "priority", "due_date", "project_id", "project") if k in body]
                if content_keys and not (is_creator or is_manager):
                    audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "fields": content_keys, "result": "denied"})
                    return 403, {"ok": False, "error": "only the creator or an admin can edit this todo"}

                if "assignee" in body and not (is_creator or is_manager):
                    audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "fields": ["assignee"], "result": "denied"})
                    return 403, {"ok": False, "error": "员工不能直接改派，请使用转交并等待对方确认"}

                # 0.53.0: handing someone else's work to a third person is an L1
                # destructive action -- allowed by the menu, but it must be asked
                # for twice. A no-op (same assignee) does not ask.
                if "assignee" in body and str(body.get("assignee") or "").strip() != str(existing["assignee"]):
                    passed, code, payload = confirm.require("todo.reassign", body, actor, {"todoId": todo_id, "assignee": str(body.get("assignee") or "").strip()})
                    if not passed:
                        return code, payload

                updates = {}
                if "title" in body:
                    title = str(body.get("title") or "").strip()
                    if not title:
                        return 400, {"ok": False, "error": "title is required"}
                    if len(title) > 120:
                        return 400, {"ok": False, "error": "title must be at most 120 characters"}
                    updates["title"] = title
                if "description" in body:
                    desc = str(body.get("description") or "").strip()
                    if len(desc) > 2000:
                        return 400, {"ok": False, "error": "description must be at most 2000 characters"}
                    updates["description"] = desc
                if "priority" in body:
                    priority = str(body.get("priority") or "").strip()
                    if priority not in TODO_PRIORITIES:
                        return 400, {"ok": False, "error": "priority must be high, normal or low"}
                    updates["priority"] = priority
                if "due_date" in body:
                    due_date, due_err = _validate_due_date(body.get("due_date"))
                    if due_err:
                        return 400, {"ok": False, "error": due_err}
                    updates["due_date"] = due_date

                target_project_row = None
                project_changed = False
                if "project_id" in body or "project" in body:
                    raw_proj = body.get("project_id") if "project_id" in body else body.get("project")
                    if raw_proj is None or str(raw_proj).strip() == "" or str(raw_proj).strip().lower() in ("none", "unassigned", "null", "未归类"):
                        updates["project_id"] = None
                        target_project_row = None
                        project_changed = True
                    else:
                        proj_ref, p_code, p_err = _resolve_project_ref(conn, raw_proj, actor, user, require_active=True)
                        if p_err:
                            if p_code == 403:
                                audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "project": str(raw_proj), "result": "denied"})
                            return p_code or 400, {"ok": False, "error": p_err}
                        target_project_row = proj_ref if isinstance(proj_ref, dict) else None
                        updates["project_id"] = int(target_project_row["id"]) if target_project_row else None
                        project_changed = True
                elif existing_pid is not None:
                    prow = conn.execute(
                        "SELECT p.id, p.org_id, o.name AS org_name, p.name, p.status FROM projects p JOIN orgs o ON o.id = p.org_id WHERE p.id = ?",
                        (existing_pid,),
                    ).fetchone()
                    target_project_row = dict(prow) if prow else None

                if "assignee" in body:
                    assignee = str(body.get("assignee") or "").strip()
                    if not assignee or assignee not in active_members():
                        return 400, {"ok": False, "error": f"assignee '{assignee}' is not an active account"}
                    updates["assignee"] = assignee
                    # Direct manager/creator reassignment clears any pending transfer request.
                    updates["transfer_to"] = None
                    updates["transfer_by"] = None
                    updates["transfer_note"] = ""
                    updates["transfer_at"] = None
                    updates["transfer_reject_note"] = ""
                    updates["transfer_rejected_by"] = None

                if project_changed or "assignee" in body:
                    effective_assignee = updates.get("assignee", existing["assignee"])
                    a_code, a_err = _check_project_assignment(conn, actor, user, target_project_row, effective_assignee)
                    if a_err:
                        audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "assignee": effective_assignee, "result": "denied"})
                        return a_code or 400, {"ok": False, "error": a_err}

                spawn_summary_payload = None
                if "reply_text" in body:
                    rtext = str(body.get("reply_text") or "")
                    if len(rtext) > TODO_REPLY_MAX:
                        return 400, {"ok": False, "error": f"reply_text must be at most {TODO_REPLY_MAX} characters"}
                    updates["reply_text"] = rtext
                    updates["replied_by"] = actor if rtext.strip() else None
                    updates["replied_at"] = int(time.time()) if rtext.strip() else None
                    if "reply_summary" not in body:
                        updates["reply_summary"] = ""
                        if rtext.strip():
                            spawn_summary_payload = (todo_id, updates.get("title", existing["title"]), rtext, actor)
                if "reply_summary" in body:
                    rsum = str(body.get("reply_summary") or "").strip()
                    if len(rsum) > TODO_SUMMARY_MAX:
                        return 400, {"ok": False, "error": f"reply_summary must be at most {TODO_SUMMARY_MAX} characters"}
                    updates["reply_summary"] = rsum
                if "synced_ref" in body:
                    sref = str(body.get("synced_ref") or "").strip()
                    if len(sref) > TODO_SYNCED_REF_MAX:
                        return 400, {"ok": False, "error": f"synced_ref must be at most {TODO_SYNCED_REF_MAX} characters"}
                    updates["synced_ref"] = sref or None

                if "status" in body:
                    status = str(body.get("status") or "").strip()
                    if status not in TODO_STATUSES:
                        return 400, {"ok": False, "error": "status must be open, in_progress or done"}
                    if existing["status"] == "done" and status != "done" and not (is_creator or is_manager):
                        audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "result": "denied"})
                        return 403, {"ok": False, "error": "only the creator or an admin can reopen a completed todo"}
                    if status == "done" and existing["status"] != "done":
                        eff_reply = updates["reply_text"] if "reply_text" in updates else (existing.get("reply_text") or "")
                        att_cnt = conn.execute("SELECT COUNT(*) FROM todo_attachments WHERE todo_id = ?", (todo_id,)).fetchone()[0]
                        if not str(eff_reply).strip() and att_cnt == 0:
                            return 400, {"ok": False, "error": "完成任务前必须填写回执文字或至少上传 1 个附件"}
                        updates["completed_at"] = int(time.time())
                        updates["transfer_to"] = None
                        updates["transfer_by"] = None
                        updates["transfer_note"] = ""
                        updates["transfer_at"] = None
                    elif status != "done" and existing["status"] == "done":
                        updates["completed_at"] = None
                    updates["status"] = status

                project_map = _project_lookup_map(conn)
                if not updates:
                    attachments_map = _load_todo_attachments_map(conn, [existing])
                    return 200, {"ok": True, "todo": _todo_public(existing, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True), "summary": todo_summary(actor, user)}

                updates["updated_at"] = int(time.time())
                cols = ", ".join(f"{col} = ?" for col in updates)
                vals = list(updates.values()) + [todo_id]
                conn.execute(f"UPDATE todos SET {cols} WHERE id = ?", vals)
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        if spawn_summary_payload and body.get("summarize", True) is not False:
            _maybe_spawn_reply_summary(*spawn_summary_payload, summarizer=body.get("_summarizer"))
        audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "fields": sorted(k for k in updates if k != "updated_at"), "result": "ok"})
        if "assignee" in updates:
            confirm.record("todo.reassign", actor, {"todoId": todo_id, "assignee": updates["assignee"]}, "ok")
        return 200, {
            "ok": True,
            "todo": _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True),
            "summary": todo_summary(actor, user),
        }

    if action == "reply":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        reply_text = str(body.get("reply_text") if body.get("reply_text") is not None else body.get("reply") or "")
        if len(reply_text) > TODO_REPLY_MAX:
            return 400, {"ok": False, "error": f"reply_text must be at most {TODO_REPLY_MAX} characters"}
        manual_summary = str(body.get("reply_summary") or "").strip()
        if len(manual_summary) > TODO_SUMMARY_MAX:
            return 400, {"ok": False, "error": f"reply_summary must be at most {TODO_SUMMARY_MAX} characters"}
        mode = str(body.get("mode") or "").strip().lower()
        if mode in ("continue", "draft", "save"):
            mark_done = False
        elif mode in ("complete", "done"):
            mark_done = True
        else:
            mark_done = body.get("mark_done", True) is not False
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                existing_pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_creator = existing["creator"] == actor
                is_assignee = existing["assignee"] == actor
                is_manager = can_manage_row(Principal(actor, user, conn, allowed_pids), existing) and existing["assignee"] != actor
                if not (is_creator or is_assignee or is_manager):
                    audit({"kind": "todo", "op": "reply", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "not allowed to reply to this todo"}

                att_cnt = conn.execute("SELECT COUNT(*) FROM todo_attachments WHERE todo_id = ?", (todo_id,)).fetchone()[0]
                if mark_done and not reply_text.strip() and att_cnt == 0:
                    return 400, {"ok": False, "error": "完成任务前必须填写回执文字或至少上传 1 个附件"}

                updates = {
                    "reply_text": reply_text,
                    "reply_summary": manual_summary,
                    "replied_by": actor if (reply_text.strip() or att_cnt > 0) else existing.get("replied_by"),
                    "replied_at": now if (reply_text.strip() or att_cnt > 0) else existing.get("replied_at"),
                    "updated_at": now,
                }
                if mark_done:
                    if existing["status"] != "done":
                        updates["status"] = "done"
                        updates["completed_at"] = now
                    updates["transfer_to"] = None
                    updates["transfer_by"] = None
                    updates["transfer_note"] = ""
                    updates["transfer_at"] = None
                elif existing["status"] == "open":
                    # "稍后继续" moves open task into in_progress so it stays tracked.
                    updates["status"] = "in_progress"
                cols = ", ".join(f"{col} = ?" for col in updates)
                conn.execute(f"UPDATE todos SET {cols} WHERE id = ?", list(updates.values()) + [todo_id])
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        if not manual_summary and reply_text.strip() and body.get("summarize", True) is not False:
            _maybe_spawn_reply_summary(todo_id, fresh["title"], reply_text, actor, summarizer=body.get("_summarizer"))
        audit({"kind": "todo", "op": "reply", "account": actor, "todoId": todo_id, "markDone": bool(mark_done), "attachments": int(att_cnt), "result": "ok"})
        pub = _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True)
        if mark_done:
            notify_event_async("todo_completed", {"project_name": pub.get("project_name"), "title": fresh["title"], "actor": actor, "assignee": fresh["assignee"], "creator": fresh["creator"]}, project_id=fresh.get("project_id"))
        return 200, {"ok": True, "todo": pub, "summary": todo_summary(actor, user)}

    if action == "transfer":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        target_user = str(body.get("to") or body.get("transfer_to") or "").strip()
        if not target_user:
            return 400, {"ok": False, "error": "transfer target user is required"}
        if target_user == actor:
            return 400, {"ok": False, "error": "cannot transfer a todo to yourself"}
        if target_user not in active_members():
            return 400, {"ok": False, "error": f"target '{target_user}' is not an active account"}
        note = str(body.get("note") or body.get("transfer_note") or "").strip()[:500]
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                if existing["status"] == "done":
                    return 400, {"ok": False, "error": "cannot transfer a completed todo"}
                if existing["assignee"] != actor:
                    audit({"kind": "todo", "op": "transfer", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "only the current assignee can initiate a transfer"}
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                existing_pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_creator = existing["creator"] == actor
                is_manager = can_manage_row(Principal(actor, user, conn, allowed_pids), existing) and existing["assignee"] != actor
                # Bouncing the work back is a creator/admin privilege only: inside a
                # domain a manager could otherwise rubber-stamp their own transfer.
                if not (is_creator or admin) and target_user == existing["creator"]:
                    audit({"kind": "todo", "op": "transfer", "account": actor, "todoId": todo_id, "to": target_user, "result": "denied"})
                    return 403, {"ok": False, "error": "不能把任务转交或退回给发起人"}
                target_project_row = None
                if existing_pid is not None:
                    prow = conn.execute(
                        "SELECT p.id, p.org_id, o.name AS org_name, p.name, p.status FROM projects p JOIN orgs o ON o.id = p.org_id WHERE p.id = ?",
                        (existing_pid,),
                    ).fetchone()
                    target_project_row = dict(prow) if prow else None
                a_code, a_err = _check_project_assignment(conn, actor, user, target_project_row, target_user)
                if a_err:
                    audit({"kind": "todo", "op": "transfer", "account": actor, "todoId": todo_id, "to": target_user, "result": "denied"})
                    return 403, {"ok": False, "error": a_err}
                conn.execute(
                    """
                    UPDATE todos
                    SET transfer_to = ?, transfer_by = ?, transfer_note = ?, transfer_at = ?,
                        transfer_reject_note = '', transfer_rejected_by = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (target_user, actor, note, now, now, todo_id),
                )
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "transfer", "account": actor, "todoId": todo_id, "to": target_user, "result": "ok"})
        pub = _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True)
        notify_event_async("todo_transfer", {"stage": "transfer", "project_name": pub.get("project_name"), "title": fresh["title"], "actor": actor, "to": target_user}, project_id=fresh.get("project_id"))
        return 200, {"ok": True, "todo": pub, "summary": todo_summary(actor, user)}

    if action == "cancel_transfer":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                existing_pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_manager = can_manage_row(Principal(actor, user, conn, allowed_pids), existing) and existing["assignee"] != actor
                if existing["assignee"] != actor and existing["creator"] != actor and not is_manager:
                    return 403, {"ok": False, "error": "not allowed to cancel this transfer"}
                if not existing.get("transfer_to"):
                    return 400, {"ok": False, "error": "no pending transfer to cancel"}
                conn.execute(
                    "UPDATE todos SET transfer_to = NULL, transfer_by = NULL, transfer_note = '', transfer_at = NULL, updated_at = ? WHERE id = ?",
                    (now, todo_id),
                )
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "cancel_transfer", "account": actor, "todoId": todo_id, "result": "ok"})
        return 200, {
            "ok": True,
            "todo": _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True),
            "summary": todo_summary(actor, user),
        }

    if action == "accept_transfer":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                if existing.get("transfer_to") != actor:
                    audit({"kind": "todo", "op": "accept_transfer", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "only the target colleague can accept this transfer"}
                if existing["status"] == "done":
                    return 400, {"ok": False, "error": "todo is already completed"}
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                conn.execute(
                    """
                    UPDATE todos
                    SET assignee = ?, transfer_to = NULL, transfer_by = NULL, transfer_note = '', transfer_at = NULL,
                        transfer_reject_note = '', transfer_rejected_by = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (actor, now, todo_id),
                )
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "accept_transfer", "account": actor, "todoId": todo_id, "from": existing["assignee"], "result": "ok"})
        pub = _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True)
        notify_event_async("todo_transfer", {"stage": "accept", "project_name": pub.get("project_name"), "title": fresh["title"], "actor": actor, "to": actor}, project_id=fresh.get("project_id"))
        return 200, {"ok": True, "todo": pub, "summary": todo_summary(actor, user)}

    if action == "reject_transfer":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        note = str(body.get("note") or body.get("reject_note") or "").strip()[:500]
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                if existing.get("transfer_to") != actor:
                    audit({"kind": "todo", "op": "reject_transfer", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "only the target colleague can reject this transfer"}
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                conn.execute(
                    """
                    UPDATE todos
                    SET transfer_to = NULL, transfer_by = NULL, transfer_note = '', transfer_at = NULL,
                        transfer_reject_note = ?, transfer_rejected_by = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (note, actor, now, todo_id),
                )
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "reject_transfer", "account": actor, "todoId": todo_id, "returnedTo": existing["assignee"], "result": "ok"})
        pub = _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True)
        notify_event_async("todo_transfer", {"stage": "reject", "project_name": pub.get("project_name"), "title": fresh["title"], "actor": actor, "to": existing["assignee"]}, project_id=fresh.get("project_id"))
        return 200, {"ok": True, "todo": pub, "summary": todo_summary(actor, user)}

    if action == "delete":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                is_manager = can_manage_row(Principal(actor, user, conn, allowed_pids), row) and row["assignee"] != actor
                if row["creator"] != actor and not is_manager:
                    audit({"kind": "todo", "op": "delete", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "only the creator or an admin can delete this todo"}
                # 0.53.0: L1. Permission said yes; this asks "did you mean to".
                passed, code, payload = confirm.require("todo.delete", body, actor, {"todoId": todo_id})
                if not passed:
                    return code, payload
                _delete_comments_for(conn, "todo", todo_id)
                conn.execute("DELETE FROM todo_attachments WHERE todo_id = ?", (todo_id,))
                conn.execute("DELETE FROM todos WHERE id = ?", (todo_id,))
                conn.commit()
            finally:
                conn.close()
        # Clean up disk attachments for this todo (REQ-022)
        att_dir = (ATTACHMENTS_DIR / "todos" / str(todo_id)).resolve()
        try:
            att_dir.relative_to((ATTACHMENTS_DIR / "todos").resolve())
            if att_dir.exists():
                shutil.rmtree(att_dir, ignore_errors=True)
        except Exception:
            pass
        audit({"kind": "todo", "op": "delete", "account": actor, "todoId": todo_id, "result": "ok"})
        confirm.record("todo.delete", actor, {"todoId": todo_id}, "ok")
        return 200, {"ok": True, "id": todo_id, "summary": todo_summary(actor, user)}

    return 400, {"ok": False, "error": f"unknown todo action {action}"}
