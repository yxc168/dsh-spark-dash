"""Lightweight progress comments for todos & project items (REQ-025).

Access control mirrors the target object: only callers who may view the target
todo or project item can list or post comments; unauthorized requests return 403
and are logged to audit.log. Deleting a todo or project item cascades its comments.
"""
from __future__ import annotations

import sqlite3
import time

from config import COMMENT_MAX_CHARS, TODOS_LOCK
from storage import _todos_conn, audit
from auth import is_admin_user
from policy import Principal, can_read_row
from projects import _can_access_project

VALID_TARGET_TYPES = ("todo", "project_item")


def _comment_public(row: dict) -> dict:
    return {
        "id": int(row["id"]),
        "target_type": str(row["target_type"]),
        "target_id": int(row["target_id"]),
        "author": str(row["author"]),
        "content": str(row["content"]),
        "created_at": int(row["created_at"]),
    }


def _load_comments_map(conn: sqlite3.Connection, target_type: str, target_ids: list[int]) -> dict[int, list[dict]]:
    ids = [int(i) for i in target_ids if i is not None]
    if not ids or target_type not in VALID_TARGET_TYPES:
        return {}
    placeholders = ",".join("?" for _ in ids)
    rows = conn.execute(
        f"SELECT id, target_type, target_id, author, content, created_at FROM collab_comments "
        f"WHERE target_type = ? AND target_id IN ({placeholders}) ORDER BY created_at ASC, id ASC",
        (target_type, *ids),
    ).fetchall()
    out: dict[int, list[dict]] = {}
    for r in rows:
        item = _comment_public(dict(r))
        out.setdefault(item["target_id"], []).append(item)
    return out


def _delete_comments_for(conn: sqlite3.Connection, target_type: str, target_id: int) -> None:
    if target_type not in VALID_TARGET_TYPES:
        return
    conn.execute(
        "DELETE FROM collab_comments WHERE target_type = ? AND target_id = ?",
        (target_type, int(target_id)),
    )


def _check_target_access(conn: sqlite3.Connection, actor: str, user: dict | None, target_type: str, target_id: int) -> tuple[int, str | None]:
    """Return (200, None) if allowed, (404, msg) if missing, (403, msg) if denied."""
    if target_type == "todo":
        row = conn.execute("SELECT * FROM todos WHERE id = ?", (int(target_id),)).fetchone()
        if not row:
            return 404, "todo not found"
        if not can_read_row(Principal(actor, user, conn), dict(row)):
            return 403, "no permission to view or comment on this todo"
        return 200, None
    if target_type == "project_item":
        row = conn.execute("SELECT id, project_id FROM project_items WHERE id = ?", (int(target_id),)).fetchone()
        if not row:
            return 404, "project item not found"
        can_view, _ = _can_access_project(conn, int(row["project_id"]), actor, user)
        if not can_view:
            return 403, "no permission to view or comment on this project item"
        return 200, None
    return 400, "invalid target_type"


def comments_dispatch(actor: str, user: dict | None, body: dict) -> tuple[int, dict]:
    action = str((body or {}).get("action") or "list").strip()
    if action not in ("list", "add", "create", "delete"):
        return 400, {"ok": False, "error": f"unknown comment action '{action}'"}

    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            if action == "delete":
                try:
                    cid = int(body.get("id"))
                except (TypeError, ValueError):
                    return 400, {"ok": False, "error": "valid comment id is required"}
                row = conn.execute("SELECT * FROM collab_comments WHERE id = ?", (cid,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "comment not found"}
                if not is_admin_user(user) and str(row["author"]) != actor:
                    audit({"kind": "comments", "op": "delete", "account": actor, "id": cid, "result": "denied", "status": 403})
                    return 403, {"ok": False, "error": "only the author or admin can delete this comment"}
                target_type = str(row["target_type"])
                target_id = int(row["target_id"])
                conn.execute("DELETE FROM collab_comments WHERE id = ?", (cid,))
                conn.commit()
                audit({"kind": "comments", "op": "delete", "account": actor, "id": cid, "target_type": target_type, "target_id": target_id})
                remaining = _load_comments_map(conn, target_type, [target_id]).get(target_id, [])
                return 200, {"ok": True, "deleted": cid, "comments": remaining}

            target_type = str(body.get("target_type") or "").strip()
            if target_type not in VALID_TARGET_TYPES:
                return 400, {"ok": False, "error": "target_type must be 'todo' or 'project_item'"}
            try:
                target_id = int(body.get("target_id"))
            except (TypeError, ValueError):
                return 400, {"ok": False, "error": "valid target_id is required"}

            code, err = _check_target_access(conn, actor, user, target_type, target_id)
            if code != 200:
                if code == 403:
                    audit({"kind": "comments", "op": action, "account": actor, "target_type": target_type, "target_id": target_id, "result": "denied", "status": 403})
                return code, {"ok": False, "error": err}

            if action == "list":
                items = _load_comments_map(conn, target_type, [target_id]).get(target_id, [])
                return 200, {"ok": True, "comments": items}

            # add / create
            content = str(body.get("content") or "").strip()
            if not content:
                return 400, {"ok": False, "error": "comment content is required"}
            if len(content) > COMMENT_MAX_CHARS:
                return 400, {"ok": False, "error": f"comment must be <= {COMMENT_MAX_CHARS} characters"}
            now = int(time.time())
            cur = conn.execute(
                "INSERT INTO collab_comments (target_type, target_id, author, content, created_at) VALUES (?, ?, ?, ?, ?)",
                (target_type, target_id, actor, content, now),
            )
            conn.commit()
            cid = int(cur.lastrowid)
            audit({"kind": "comments", "op": "add", "account": actor, "id": cid, "target_type": target_type, "target_id": target_id})
            items = _load_comments_map(conn, target_type, [target_id]).get(target_id, [])
            created = next((c for c in items if c["id"] == cid), items[-1])
            return 200, {"ok": True, "comment": created, "comments": items}
        finally:
            conn.close()
