"""Organizations, projects, membership isolation, alias resolution, and access checks."""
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
from storage import _todos_conn, audit, user_project_ids
import confirm
from auth import has_capability, is_admin_user, load_users

def _has_any_projects(conn: sqlite3.Connection) -> bool:
    return conn.execute("SELECT COUNT(*) FROM projects").fetchone()[0] > 0


def _project_members_map(conn: sqlite3.Connection) -> dict[int, list[dict]]:
    users = load_users()
    out: dict[int, list[dict]] = {}
    for row in conn.execute("SELECT project_id, username, role FROM project_members ORDER BY username").fetchall():
        uname = row["username"]
        u = users.get(uname)
        if not isinstance(u, dict) or u.get("status") != "active":
            continue
        out.setdefault(int(row["project_id"]), []).append(
            {"username": uname, "note": str(u.get("note") or ""), "role": row["role"] or "member"}
        )
    return out


def _project_stats_map(conn: sqlite3.Connection) -> dict[int, dict]:
    stats: dict[int, dict] = {}
    def _slot(pid: int) -> dict:
        return stats.setdefault(pid, {"pendingRequirements": 0, "pendingBugs": 0, "linkedTodoCount": 0, "readyTodoCount": 0})
    for r in conn.execute("SELECT project_id, kind, COUNT(*) AS cnt FROM project_items WHERE status = 'pending' GROUP BY project_id, kind").fetchall():
        slot = _slot(int(r["project_id"]))
        if r["kind"] == "bug":
            slot["pendingBugs"] = int(r["cnt"])
        else:
            slot["pendingRequirements"] = int(r["cnt"])
    for r in conn.execute("SELECT project_id, status, COUNT(*) AS cnt FROM todos WHERE project_id IS NOT NULL GROUP BY project_id, status").fetchall():
        slot = _slot(int(r["project_id"]))
        slot["linkedTodoCount"] += int(r["cnt"])
        if r["status"] == "done":
            slot["readyTodoCount"] += int(r["cnt"])
    return stats


def visible_projects_for(actor: str, user: dict | None) -> list[dict]:
    """Admin sees all projects; regular members see only projects they belong to."""
    admin = is_admin_user(user)
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            members_map = _project_members_map(conn)
            stats_map = _project_stats_map(conn)
            if admin:
                rows = conn.execute(
                    """
                    SELECT p.id, p.org_id, o.name AS org_name, p.name, p.aliases, p.description, p.url, p.status, p.created_at
                    FROM projects p
                    JOIN orgs o ON o.id = p.org_id
                    ORDER BY o.id ASC, p.status ASC, p.id ASC
                    """
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT p.id, p.org_id, o.name AS org_name, p.name, p.aliases, p.description, p.url, p.status, p.created_at
                    FROM projects p
                    JOIN orgs o ON o.id = p.org_id
                    JOIN project_members pm ON pm.project_id = p.id
                    WHERE pm.username = ?
                    ORDER BY o.id ASC, p.status ASC, p.id ASC
                    """,
                    (actor,),
                ).fetchall()
            result = []
            for r in rows:
                pid = int(r["id"])
                st = stats_map.get(pid, {"pendingRequirements": 0, "pendingBugs": 0, "linkedTodoCount": 0, "readyTodoCount": 0})
                result.append(
                    {
                        "id": pid,
                        "org_id": int(r["org_id"]),
                        "org_name": r["org_name"],
                        "name": r["name"],
                        "aliases": r["aliases"] or "",
                        "description": r["description"] or "",
                        "url": r["url"] or "",
                        "status": r["status"] or "active",
                        "created_at": int(r["created_at"]),
                        "members": members_map.get(pid, []),
                        **st,
                    }
                )
            return result
        finally:
            conn.close()


def visible_member_usernames(actor: str | None, user: dict | None) -> list[str]:
    """Admins (or actor=None legacy callers) see all active accounts.
    Regular members see only active accounts who share at least one authorized
    project with them, plus themselves (strict cross-org isolation)."""
    all_active = active_members()
    if actor is None or is_admin_user(user):
        return all_active
    active_set = set(all_active)
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            rows = conn.execute(
                """
                SELECT DISTINCT pm2.username
                FROM project_members pm1
                JOIN project_members pm2 ON pm1.project_id = pm2.project_id
                WHERE pm1.username = ?
                """,
                (actor,),
            ).fetchall()
            peers = {r["username"] for r in rows if r["username"] in active_set}
            if actor in active_set:
                peers.add(actor)
            return sorted(peers)
        finally:
            conn.close()


def _project_lookup_map(conn: sqlite3.Connection) -> dict[int, tuple[str, str]]:
    rows = conn.execute(
        "SELECT p.id, p.name, o.name AS org_name FROM projects p JOIN orgs o ON o.id = p.org_id"
    ).fetchall()
    return {int(r["id"]): (r["name"], r["org_name"]) for r in rows}


def _split_aliases(raw: str) -> list[str]:
    return [part.strip().lower() for part in re.split(r"[,，/、|;\n]+", str(raw or "")) if part.strip()]


def _resolve_project_ref(conn: sqlite3.Connection, raw, actor: str, user: dict | None, *, require_active: bool = False):
    """Resolve a project id, name, or alias into (project_row_or_sentinel, status_code, error)."""
    if raw is None:
        return None, None, None
    if isinstance(raw, bool):
        return None, 400, "invalid project reference"
    text = str(raw).strip()
    if not text:
        return None, None, None
    if text.lower() in ("none", "unassigned", "null", "未归类"):
        return "NONE", None, None

    admin = is_admin_user(user)
    allowed_pids = None if admin else {
        int(r["project_id"])
        for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
    }

    rows = conn.execute(
        """
        SELECT p.id, p.org_id, o.name AS org_name, p.name, p.aliases, p.description, p.status
        FROM projects p
        JOIN orgs o ON o.id = p.org_id
        ORDER BY p.id ASC
        """
    ).fetchall()

    matched = None
    if re.fullmatch(r"\d+", text):
        wanted_id = int(text)
        matched = next((r for r in rows if int(r["id"]) == wanted_id), None)
    else:
        needle = text.lower()
        # Prefer exact match on name or alias within visible projects first, then globally
        # so an unauthorized exact match returns 403 while ambiguous names resolve cleanly.
        vis_rows = rows if admin else [r for r in rows if int(r["id"]) in allowed_pids]
        for pool in (vis_rows, rows):
            matched = next((r for r in pool if str(r["name"]).strip().lower() == needle), None)
            if matched:
                break
            matched = next((r for r in pool if needle in _split_aliases(r["aliases"])), None)
            if matched:
                break
        if not matched:
            partials = [
                r for r in vis_rows
                if needle in str(r["name"]).lower() or any(needle in a for a in _split_aliases(r["aliases"]))
            ]
            if len(partials) == 1:
                matched = partials[0]
            elif len(partials) > 1:
                names = "、".join(r["name"] for r in partials[:5])
                return None, 400, f"project '{text}' is ambiguous (matches: {names})"

    if not matched:
        return None, 400, f"project '{text}' not found"
    pid = int(matched["id"])
    if not admin and pid not in allowed_pids:
        return None, 403, "not authorized for this project"
    if require_active and matched["status"] != "active":
        return None, 400, f"project '{matched['name']}' is archived"
    return dict(matched), None, None


def projects_admin_public() -> dict:
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            orgs = [
                {"id": int(r["id"]), "name": r["name"], "created_at": int(r["created_at"])}
                for r in conn.execute("SELECT id, name, created_at FROM orgs ORDER BY id ASC").fetchall()
            ]
            members_map = _project_members_map(conn)
            stats_map = _project_stats_map(conn)
            projects = []
            for r in conn.execute(
                """
                SELECT p.id, p.org_id, o.name AS org_name, p.name, p.aliases, p.description, p.url, p.status, p.created_at
                FROM projects p
                JOIN orgs o ON o.id = p.org_id
                ORDER BY o.id ASC, p.status ASC, p.id ASC
                """
            ).fetchall():
                pid = int(r["id"])
                st = stats_map.get(pid, {"pendingRequirements": 0, "pendingBugs": 0, "linkedTodoCount": 0, "readyTodoCount": 0})
                projects.append(
                    {
                        "id": pid,
                        "org_id": int(r["org_id"]),
                        "org_name": r["org_name"],
                        "name": r["name"],
                        "aliases": r["aliases"] or "",
                        "description": r["description"] or "",
                        "url": r["url"] or "",
                        "status": r["status"] or "active",
                        "created_at": int(r["created_at"]),
                        "members": members_map.get(pid, []),
                        **st,
                    }
                )
            memberships: dict[str, list[int]] = {}
            for row in conn.execute("SELECT username, project_id FROM project_members ORDER BY project_id ASC").fetchall():
                memberships.setdefault(row["username"], []).append(int(row["project_id"]))
            return {"ok": True, "orgs": orgs, "projects": projects, "memberships": memberships}
        finally:
            conn.close()


def admin_projects_dispatch(body: dict, actor: str | None = None) -> tuple[int, dict]:
    action = str(body.get("action") or "list").strip()
    if action == "list":
        return 200, projects_admin_public()

    if action == "org-save":
        name = str(body.get("name") or "").strip()[:60]
        if not name:
            return 400, {"ok": False, "error": "organization name is required"}
        org_id = body.get("id")
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                if org_id:
                    oid = int(org_id)
                    if not conn.execute("SELECT 1 FROM orgs WHERE id = ?", (oid,)).fetchone():
                        return 404, {"ok": False, "error": "organization not found"}
                    conn.execute("UPDATE orgs SET name = ? WHERE id = ?", (name, oid))
                else:
                    cur = conn.execute("INSERT INTO orgs (name, created_at) VALUES (?, ?)", (name, now))
                    oid = int(cur.lastrowid)
                conn.commit()
            except sqlite3.IntegrityError:
                return 400, {"ok": False, "error": f"organization '{name}' already exists"}
            finally:
                conn.close()
        audit({"kind": "admin", "op": "org-save", "orgId": oid, "name": name, "result": "ok"})
        return 200, {"id": oid, **projects_admin_public()}

    if action == "org-delete":
        try:
            oid = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid org id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                if conn.execute("SELECT COUNT(*) FROM orgs").fetchone()[0] <= 1:
                    return 400, {"ok": False, "error": "cannot delete the last organization"}
                if conn.execute("SELECT COUNT(*) FROM projects WHERE org_id = ?", (oid,)).fetchone()[0] > 0:
                    return 400, {"ok": False, "error": "organization still has projects"}
                conn.execute("DELETE FROM orgs WHERE id = ?", (oid,))
                conn.commit()
            finally:
                conn.close()
        audit({"kind": "admin", "op": "org-delete", "orgId": oid, "result": "ok"})
        return 200, projects_admin_public()

    if action == "project-save":
        name = str(body.get("name") or "").strip()[:60]
        if not name:
            return 400, {"ok": False, "error": "project name is required"}
        aliases = str(body.get("aliases") or "").strip()[:160]
        description = str(body.get("description") or "").strip()[:500]
        url = str(body.get("url") or "").strip()[:300]
        if url and not re.match(r"^https?://", url, flags=re.I):
            return 400, {"ok": False, "error": "project url must start with http:// or https://"}
        status = str(body.get("status") or "active").strip()
        if status not in ("active", "archived"):
            return 400, {"ok": False, "error": "status must be active or archived"}
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                raw_org = body.get("org_id")
                if raw_org is None or str(raw_org).strip() == "":
                    row_org = conn.execute("SELECT id FROM orgs ORDER BY id ASC LIMIT 1").fetchone()
                    oid = int(row_org["id"])
                else:
                    oid = int(raw_org)
                    if not conn.execute("SELECT 1 FROM orgs WHERE id = ?", (oid,)).fetchone():
                        return 400, {"ok": False, "error": "unknown organization"}
                raw_pid = body.get("id")
                if raw_pid:
                    pid = int(raw_pid)
                    if not conn.execute("SELECT 1 FROM projects WHERE id = ?", (pid,)).fetchone():
                        return 404, {"ok": False, "error": "project not found"}
                    conn.execute(
                        "UPDATE projects SET org_id = ?, name = ?, aliases = ?, description = ?, url = ?, status = ? WHERE id = ?",
                        (oid, name, aliases, description, url, status, pid),
                    )
                else:
                    cur = conn.execute(
                        "INSERT INTO projects (org_id, name, aliases, description, url, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                        (oid, name, aliases, description, url, status, now),
                    )
                    pid = int(cur.lastrowid)
                conn.commit()
            finally:
                conn.close()
        audit({"kind": "admin", "op": "project-save", "projectId": pid, "orgId": oid, "name": name, "url": url, "status": status, "result": "ok"})
        return 200, {"id": pid, **projects_admin_public()}

    if action in ("project-archive", "project-activate"):
        try:
            pid = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid project id is required"}
        # 0.53.0: archiving a project hides it from everyone assigned to it, so it
        # asks twice (L1). Re-activating does not: it only gives access back.
        if action == "project-archive":
            passed, code, payload = confirm.require("project.archive", body, actor or "admin", {"projectId": pid})
            if not passed:
                return code, payload
        new_status = "archived" if action == "project-archive" else "active"
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                if not conn.execute("SELECT 1 FROM projects WHERE id = ?", (pid,)).fetchone():
                    return 404, {"ok": False, "error": "project not found"}
                conn.execute("UPDATE projects SET status = ? WHERE id = ?", (new_status, pid))
                conn.commit()
            finally:
                conn.close()
        audit({"kind": "admin", "op": action, "projectId": pid, "result": "ok"})
        if action == "project-archive":
            confirm.record("project.archive", actor or "admin", {"projectId": pid}, "ok")
        return 200, projects_admin_public()

    if action == "assign-member":
        username = str(body.get("username") or "").strip()
        if username not in load_users():
            return 404, {"ok": False, "error": "unknown account"}
        raw_ids = body.get("project_ids")
        if not isinstance(raw_ids, list):
            return 400, {"ok": False, "error": "project_ids must be a list"}
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                valid_pids = {int(r["id"]) for r in conn.execute("SELECT id FROM projects").fetchall()}
                clean_ids = sorted({int(x) for x in raw_ids if str(x).isdigit() and int(x) in valid_pids})
                conn.execute("DELETE FROM project_members WHERE username = ?", (username,))
                for pid in clean_ids:
                    conn.execute(
                        "INSERT OR IGNORE INTO project_members (project_id, username, role, created_at) VALUES (?, ?, 'member', ?)",
                        (pid, username, now),
                    )
                conn.commit()
            finally:
                conn.close()
        audit({"kind": "admin", "op": "project-assign", "account": username, "projectIds": clean_ids, "result": "ok"})
        return 200, {"username": username, "project_ids": clean_ids, **projects_admin_public()}

    return 400, {"ok": False, "error": f"unknown projects admin action {action}"}


WEEKDAYS_ZH = ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")
WEEKDAYS_EN = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")


def today_info(ts: float | None = None) -> dict:
    """Current date and weekday in the owner's timezone (default Asia/Shanghai)
    so AI tools never miscalculate 'tomorrow' or 'next Friday'."""
    moment = time.time() if ts is None else ts
    dt = datetime.fromtimestamp(moment, DAY_TZ) if DAY_TZ is not None else datetime.fromtimestamp(moment)
    wd = dt.weekday()
    return {
        "today": dt.strftime("%Y-%m-%d"),
        "weekday": WEEKDAYS_ZH[wd],
        "weekdayEn": WEEKDAYS_EN[wd],
        "timezone": os.environ.get("SPARK_DASH_TZ", "Asia/Shanghai"),
    }


def active_members() -> list[str]:
    """Approved, active account usernames only — never hashes or tokens."""
    users = load_users()
    return sorted(name for name, row in users.items() if isinstance(row, dict) and row.get("status") == "active")


def active_member_directory(actor: str | None = None, user: dict | None = None) -> list[dict]:
    """Approved, active accounts visible to `actor` with optional role/alias note.
    Regular members only see peers sharing at least one authorized project (+ self);
    admins (or actor=None) see all active accounts. Never exposes secrets."""
    users = load_users()
    allowed = visible_member_usernames(actor, user)
    return [
        {"username": name, "note": str((users.get(name) or {}).get("note") or "")}
        for name in allowed
    ]


def op_members(actor: str | None = None, user: dict | None = None) -> dict:
    directory = active_member_directory(actor, user)
    return {
        "ok": True,
        "members": [entry["username"] for entry in directory],
        "directory": directory,
        **today_info(),
    }


def op_projects(actor: str, user: dict | None) -> dict:
    return {
        "ok": True,
        "projects": visible_projects_for(actor, user),
        **today_info(),
    }

def _can_view_todo(conn: sqlite3.Connection, todo_row: dict, actor: str, user: dict | None) -> bool:
    """Compatibility wrapper: the row-visibility rule lives in `policy.py` (0.52.0).

    Kept because `gateway.py` re-exports it and older callers import it; it now
    answers through `policy.can_read_row` so there is one rule, not two.
    """
    from policy import Principal, can_read_row

    return can_read_row(Principal(actor, user, conn), dict(todo_row))

def _can_access_project(conn: sqlite3.Connection, project_id: int, actor: str, user: dict | None) -> tuple[bool, bool]:
    """Return (can_view, can_manage) for a project."""
    if is_admin_user(user):
        return True, True
    row = conn.execute(
        "SELECT role FROM project_members WHERE project_id = ? AND username = ?",
        (int(project_id), actor),
    ).fetchone()
    if not row:
        return False, False
    return True, (row["role"] == "owner")

def _check_project_assignment(conn: sqlite3.Connection, actor: str, user: dict | None, project_row: dict | None, assignee: str) -> tuple[int | None, str | None]:
    """Enforce project membership isolation on create/update/reassign (REQ-017).

    An active admin is allowed to receive work in any project (REQ-034): feedback
    from project users is routed to the owner/admin even when the admin is not a
    listed member of that project.
    """
    admin = is_admin_user(user)
    users = load_users()
    target_user = users.get(assignee)
    assignee_is_admin = isinstance(target_user, dict) and is_admin_user(target_user)
    if project_row is not None:
        pid = int(project_row["id"])
        members = {
            r["username"]
            for r in conn.execute("SELECT username FROM project_members WHERE project_id = ?", (pid,)).fetchall()
        }
        if not admin and actor not in members:
            return 403, f"you are not a member of project '{project_row['name']}'"
        if assignee not in members and not assignee_is_admin:
            return 400, f"assignee '{assignee}' is not authorized for project '{project_row['name']}'"
        return None, None
    # Unassigned (project_id=None): when projects exist in the system, regular
    # members may only assign to peers visible in shared projects (or themselves).
    if not admin and _has_any_projects(conn):
        rows = conn.execute(
            """
            SELECT DISTINCT pm2.username
            FROM project_members pm1
            JOIN project_members pm2 ON pm1.project_id = pm2.project_id
            WHERE pm1.username = ?
            """,
            (actor,),
        ).fetchall()
        peers = {r["username"] for r in rows}
        peers.add(actor)
        if assignee not in peers and not assignee_is_admin:
            return 403, f"assignee '{assignee}' is outside your authorized projects"
    return None, None
