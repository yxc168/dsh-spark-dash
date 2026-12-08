"""Project requirements/bugs inbox, review status transitions, and linked ready todos."""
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
from storage import _todos_conn, audit, day_stamp
from auth import has_capability, is_admin_user
from projects import _can_access_project, _project_lookup_map, _resolve_project_ref, user_project_ids
from attachments import _load_project_item_attachments_map, _load_todo_attachments_map
from comments import _delete_comments_for, _load_comments_map
from notify import notify_event_async
from todo_helpers import _todo_public

def _project_item_public(row: dict, project_map: dict[int, tuple[str, str]], att_map: dict[int, list[dict]], actor: str, can_manage: bool, comments_map: dict[int, list[dict]] | None = None) -> dict:
    iid = int(row["id"])
    pid = int(row["project_id"])
    pname, oname = project_map.get(pid, (None, None))
    is_creator = row["creator"] == actor
    return {
        "id": iid,
        "project_id": pid,
        "project_name": pname,
        "org_name": oname,
        "kind": row["kind"],
        "title": row["title"],
        "content": row.get("content") or "",
        "status": row["status"],
        "resolution_note": row.get("resolution_note") or "",
        "creator": row["creator"],
        "synced_ref": row.get("synced_ref") or None,
        "attachments": att_map.get(iid, []),
        "comments": (comments_map or {}).get(iid, []),
        "comment_count": len((comments_map or {}).get(iid, [])),
        "created_at": int(row["created_at"]),
        "updated_at": int(row["updated_at"]),
        "canManage": bool(can_manage),
        "canDelete": bool(can_manage or (is_creator and row["status"] == "pending")),
    }


def project_items_dispatch(actor: str, user: dict | None, body: dict) -> tuple[int, dict]:
    """Handle POST /v1/op/projects/items: inbox / create / update / delete (REQ-023)."""
    if not (has_capability(actor, user, "tab.projects") or has_capability(actor, user, "tab.todos")):
        audit({"kind": "proj-item", "op": str(body.get("action") or "inbox"), "account": actor, "result": "denied", "need": "tab.projects"})
        return 403, {"ok": False, "error": "this account has no tab.projects"}

    action = str(body.get("action") or "inbox").strip()
    admin = is_admin_user(user)
    can_view_all = has_capability(actor, user, "todos.view_all")
    today = day_stamp()

    if action in ("inbox", "list"):
        raw_proj = body.get("project_id") if body.get("project_id") not in (None, "") else body.get("project")
        kind_filter = str(body.get("kind") or "all").strip().lower()
        status_filter = str(body.get("status") or "all").strip().lower()
        ready_only = body.get("ready_only") is True
        unsynced_only = body.get("unsynced_only") is True

        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                owner_pids = {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ? AND role = 'owner'", (actor,)).fetchall()
                }
                target_pids: list[int] | None = None
                if raw_proj not in (None, ""):
                    proj_ref, p_code, p_err = _resolve_project_ref(conn, raw_proj, actor, user, require_active=False)
                    if p_err:
                        if p_code == 403:
                            audit({"kind": "proj-item", "op": "inbox", "account": actor, "project": str(raw_proj), "result": "denied"})
                        return p_code or 400, {"ok": False, "error": p_err}
                    if not isinstance(proj_ref, dict):
                        return 400, {"ok": False, "error": "valid project is required"}
                    target_pids = [int(proj_ref["id"])]
                elif not admin:
                    target_pids = sorted(allowed_pids or set())

                project_map = _project_lookup_map(conn)
                item_rows: list[dict] = []
                if kind_filter in ("all", "requirement", "bug"):
                    if target_pids is None or len(target_pids) > 0:
                        clauses = []
                        params: list = []
                        if target_pids is not None:
                            ph = ",".join("?" for _ in target_pids)
                            clauses.append(f"project_id IN ({ph})")
                            params.extend(target_pids)
                        if kind_filter in ("requirement", "bug"):
                            clauses.append("kind = ?")
                            params.append(kind_filter)
                        if status_filter in PROJECT_ITEM_STATUSES:
                            clauses.append("status = ?")
                            params.append(status_filter)
                        elif ready_only:
                            clauses.append("status IN ('pending', 'accepted')")
                        if unsynced_only:
                            clauses.append("(synced_ref IS NULL OR synced_ref = '')")
                        where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
                        item_rows = [dict(r) for r in conn.execute(f"SELECT * FROM project_items {where} ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'accepted' THEN 1 WHEN 'done' THEN 2 ELSE 3 END, id DESC", params).fetchall()]
                item_att_map = _load_project_item_attachments_map(conn, item_rows)
                item_comments_map = _load_comments_map(conn, "project_item", [int(r["id"]) for r in item_rows])

                linked_todo_rows: list[dict] = []
                if kind_filter in ("all", "todo"):
                    if target_pids is None or len(target_pids) > 0:
                        tclauses = ["project_id IS NOT NULL"]
                        tparams: list = []
                        if target_pids is not None:
                            ph = ",".join("?" for _ in target_pids)
                            tclauses.append(f"project_id IN ({ph})")
                            tparams.extend(target_pids)
                        if ready_only:
                            tclauses.append("status = 'done'")
                        if unsynced_only:
                            tclauses.append("(synced_ref IS NULL OR synced_ref = '')")
                        linked_todo_rows = [
                            dict(r)
                            for r in conn.execute(
                                f"SELECT * FROM todos WHERE {' AND '.join(tclauses)} ORDER BY CASE status WHEN 'done' THEN 0 ELSE 1 END, updated_at DESC, id DESC",
                                tparams,
                            ).fetchall()
                        ]
                todo_att_map = _load_todo_attachments_map(conn, linked_todo_rows)
                todo_comments_map = _load_comments_map(conn, "todo", [int(r["id"]) for r in linked_todo_rows])
            finally:
                conn.close()

        items_out = [
            _project_item_public(r, project_map, item_att_map, actor, admin or int(r["project_id"]) in owner_pids, item_comments_map)
            for r in item_rows
        ]
        todos_out = []
        for r in linked_todo_rows:
            pub = _todo_public(r, actor, can_view_all, today, project_map, admin, allowed_pids, todo_att_map, True, todo_comments_map)
            pub["ready"] = r["status"] == "done"
            pub["stage"] = "pending_review" if r["status"] == "done" else "awaiting_feedback"
            todos_out.append(pub)
        return 200, {"ok": True, "items": items_out, "linkedTodos": todos_out}

    if action == "create":
        raw_proj = body.get("project_id") if body.get("project_id") not in (None, "") else body.get("project")
        kind = str(body.get("kind") or "requirement").strip().lower()
        if kind not in PROJECT_ITEM_KINDS:
            return 400, {"ok": False, "error": "kind must be requirement or bug"}
        title = str(body.get("title") or "").strip()
        content = str(body.get("content") or "").strip()
        if not title and content:
            title = content.splitlines()[0].strip()[:120]
        if not title:
            return 400, {"ok": False, "error": "title or content is required"}
        if len(title) > 120:
            return 400, {"ok": False, "error": "title must be at most 120 characters"}
        if len(content) > 8000:
            return 400, {"ok": False, "error": "content must be at most 8000 characters"}
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                proj_ref, p_code, p_err = _resolve_project_ref(conn, raw_proj, actor, user, require_active=True)
                if p_err or not isinstance(proj_ref, dict):
                    if p_code == 403:
                        audit({"kind": "proj-item", "op": "create", "account": actor, "project": str(raw_proj), "result": "denied"})
                    return p_code or 400, {"ok": False, "error": p_err or "valid project_id is required"}
                pid = int(proj_ref["id"])
                cur = conn.execute(
                    """
                    INSERT INTO project_items (project_id, kind, title, content, status, resolution_note, creator, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 'pending', '', ?, ?, ?)
                    """,
                    (pid, kind, title, content, actor, now, now),
                )
                iid = int(cur.lastrowid)
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM project_items WHERE id = ?", (iid,)).fetchone())
                project_map = _project_lookup_map(conn)
                _, can_manage = _can_access_project(conn, pid, actor, user)
            finally:
                conn.close()
        audit({"kind": "proj-item", "op": "create", "account": actor, "projectId": pid, "itemId": iid, "kindType": kind, "result": "ok"})
        pub = _project_item_public(fresh, project_map, {}, actor, can_manage)
        notify_event_async("project_item_created", {"project_name": pub.get("project_name"), "title": pub["title"], "kind": kind, "actor": actor}, project_id=pid)
        return 200, {"ok": True, "item": pub}

    if action == "update":
        try:
            iid = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid item id is required"}
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM project_items WHERE id = ?", (iid,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "project item not found"}
                existing = dict(row)
                pid = int(existing["project_id"])
                can_view, can_manage = _can_access_project(conn, pid, actor, user)
                is_creator = existing["creator"] == actor
                if not can_view:
                    audit({"kind": "proj-item", "op": "update", "account": actor, "itemId": iid, "result": "denied"})
                    return 403, {"ok": False, "error": "not authorized for this project"}
                if any(k in body for k in ("status", "resolution_note", "synced_ref")) and not can_manage:
                    audit({"kind": "proj-item", "op": "update", "account": actor, "itemId": iid, "result": "denied"})
                    return 403, {"ok": False, "error": "only an admin or project owner can update review status"}
                if any(k in body for k in ("title", "content")) and not (can_manage or (is_creator and existing["status"] == "pending")):
                    return 403, {"ok": False, "error": "cannot edit this item"}

                updates = {}
                if "title" in body:
                    t = str(body.get("title") or "").strip()[:120]
                    if not t:
                        return 400, {"ok": False, "error": "title is required"}
                    updates["title"] = t
                if "content" in body:
                    c = str(body.get("content") or "").strip()
                    if len(c) > 8000:
                        return 400, {"ok": False, "error": "content must be at most 8000 characters"}
                    updates["content"] = c
                if "status" in body:
                    st = str(body.get("status") or "").strip().lower()
                    if st not in PROJECT_ITEM_STATUSES:
                        return 400, {"ok": False, "error": "status must be pending, accepted, done or rejected"}
                    updates["status"] = st
                if "resolution_note" in body:
                    updates["resolution_note"] = str(body.get("resolution_note") or "").strip()[:2000]
                if "synced_ref" in body:
                    sref = str(body.get("synced_ref") or "").strip()[:TODO_SYNCED_REF_MAX]
                    updates["synced_ref"] = sref or None

                project_map = _project_lookup_map(conn)
                if not updates:
                    att_map = _load_project_item_attachments_map(conn, [existing])
                    return 200, {"ok": True, "item": _project_item_public(existing, project_map, att_map, actor, can_manage)}
                updates["updated_at"] = now
                cols = ", ".join(f"{k} = ?" for k in updates)
                conn.execute(f"UPDATE project_items SET {cols} WHERE id = ?", list(updates.values()) + [iid])
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM project_items WHERE id = ?", (iid,)).fetchone())
                att_map = _load_project_item_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "proj-item", "op": "update", "account": actor, "itemId": iid, "fields": sorted(k for k in updates if k != "updated_at"), "result": "ok"})
        return 200, {"ok": True, "item": _project_item_public(fresh, project_map, att_map, actor, can_manage)}

    if action == "delete":
        try:
            iid = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid item id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM project_items WHERE id = ?", (iid,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "project item not found"}
                existing = dict(row)
                pid = int(existing["project_id"])
                _, can_manage = _can_access_project(conn, pid, actor, user)
                if not (can_manage or (existing["creator"] == actor and existing["status"] == "pending")):
                    audit({"kind": "proj-item", "op": "delete", "account": actor, "itemId": iid, "result": "denied"})
                    return 403, {"ok": False, "error": "not allowed to delete this item"}
                _delete_comments_for(conn, "project_item", iid)
                conn.execute("DELETE FROM project_item_attachments WHERE item_id = ?", (iid,))
                conn.execute("DELETE FROM project_items WHERE id = ?", (iid,))
                conn.commit()
            finally:
                conn.close()
        att_dir = (ATTACHMENTS_DIR / "project_items" / str(iid)).resolve()
        try:
            att_dir.relative_to((ATTACHMENTS_DIR / "project_items").resolve())
            if att_dir.exists():
                shutil.rmtree(att_dir, ignore_errors=True)
        except Exception:
            pass
        audit({"kind": "proj-item", "op": "delete", "account": actor, "itemId": iid, "result": "ok"})
        return 200, {"ok": True, "id": iid}

    return 400, {"ok": False, "error": f"unknown project item action {action}"}
