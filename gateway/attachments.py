"""Attachment sanitization, .xlsx/text extraction, upload/download/delete for todos & project items."""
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
from storage import _todos_conn, audit
from auth import has_capability, is_admin_user
from policy import Principal, can_manage_row, can_read_row, decide, system_function
from projects import _can_access_project

def _sanitize_filename(raw_name: str) -> str:
    """Keep a readable, path-traversal-proof filename (supports CJK)."""
    base = Path(str(raw_name or "").replace("\\", "/")).name
    base = re.sub(r"[\x00-\x1f\x7f<>:\"/\\|?*]+", "_", base).strip().strip(".")
    if not base or base in (".", ".."):
        base = "attachment.bin"
    if len(base) > 120:
        stem = Path(base).stem[:90]
        ext = Path(base).suffix[:20]
        base = f"{stem}{ext}"
    return base


def _safe_attachment_path(bucket: str, owner_id: int, stored_name: str) -> Path | None:
    """Resolve an attachment path under ATTACHMENTS_DIR and refuse any traversal."""
    root = (ATTACHMENTS_DIR / bucket).resolve()
    target = (root / str(int(owner_id)) / Path(str(stored_name)).name).resolve()
    try:
        target.relative_to(root)
    except ValueError:
        return None
    return target


def _extract_xlsx_text(raw_bytes: bytes, max_chars: int = 64000) -> tuple[str, bool]:
    """Extract spreadsheet rows from .xlsx using Python stdlib zipfile + xml."""
    chunks: list[str] = []
    truncated = False
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in root.iter():
                if si.tag.endswith("}si") or si.tag == "si":
                    parts = [t.text or "" for t in si.iter() if t.tag.endswith("}t") or t.tag == "t"]
                    shared.append("".join(parts))

        # Resolve sheet titles from workbook.xml when present
        sheet_titles: list[str] = []
        if "xl/workbook.xml" in zf.namelist():
            wb = ET.fromstring(zf.read("xl/workbook.xml"))
            for el in wb.iter():
                if el.tag.endswith("}sheet") or el.tag == "sheet":
                    sheet_titles.append(el.attrib.get("name") or "")

        sheet_files = sorted(
            [n for n in zf.namelist() if re.fullmatch(r"xl/worksheets/sheet\d+\.xml", n)],
            key=lambda s: int(re.search(r"(\d+)\.xml$", s).group(1)),
        )
        total_len = 0
        for idx, sfile in enumerate(sheet_files):
            title = sheet_titles[idx] if idx < len(sheet_titles) and sheet_titles[idx] else f"Sheet{idx + 1}"
            header = f"=== {title} ===\n"
            chunks.append(header)
            total_len += len(header)
            sroot = ET.fromstring(zf.read(sfile))
            for row_el in sroot.iter():
                if not (row_el.tag.endswith("}row") or row_el.tag == "row"):
                    continue
                cells: list[str] = []
                for c in row_el:
                    if not (c.tag.endswith("}c") or c.tag == "c"):
                        continue
                    ctype = c.attrib.get("t") or ""
                    val = ""
                    if ctype == "s":
                        v_el = next((ch for ch in c if ch.tag.endswith("}v") or ch.tag == "v"), None)
                        if v_el is not None and (v_el.text or "").isdigit():
                            si = int(v_el.text)
                            val = shared[si] if 0 <= si < len(shared) else ""
                    elif ctype == "inlineStr":
                        val = "".join(t.text or "" for t in c.iter() if t.tag.endswith("}t") or t.tag == "t")
                    else:
                        v_el = next((ch for ch in c if ch.tag.endswith("}v") or ch.tag == "v"), None)
                        val = (v_el.text or "") if v_el is not None else ""
                    cells.append(val.replace("\r", " ").replace("\n", " ").strip())
                if any(cells):
                    line = "\t".join(cells) + "\n"
                    if total_len + len(line) > max_chars:
                        chunks.append(line[: max(0, max_chars - total_len)])
                        truncated = True
                        break
                    chunks.append(line)
                    total_len += len(line)
            if truncated:
                break
    return "".join(chunks).strip(), truncated


def _read_file_for_ai(path: Path, filename: str, mime: str, size: int, att_id: int, download_path: str) -> dict:
    """Return readable text for text/csv/json/xlsx attachments, or metadata for binary files."""
    ext = Path(filename).suffix.lower()
    raw = path.read_bytes()
    if ext in TEXT_ATTACHMENT_EXTS or (mime or "").startswith("text/"):
        text = None
        for enc in ("utf-8-sig", "utf-8", "gb18030", "latin-1"):
            try:
                text = raw.decode(enc)
                break
            except Exception:
                continue
        text = text or ""
        truncated = len(text) > 64000
        return {
            "ok": True,
            "id": att_id,
            "filename": filename,
            "mime": mime,
            "size": size,
            "kind": "text",
            "truncated": truncated,
            "content": text[:64000],
            "download_path": download_path,
        }
    if ext == ".xlsx":
        try:
            extracted, truncated = _extract_xlsx_text(raw)
            return {
                "ok": True,
                "id": att_id,
                "filename": filename,
                "mime": mime,
                "size": size,
                "kind": "xlsx",
                "truncated": truncated,
                "content": extracted,
                "download_path": download_path,
            }
        except Exception as exc:  # noqa: BLE001
            return {
                "ok": True,
                "id": att_id,
                "filename": filename,
                "mime": mime,
                "size": size,
                "kind": "binary",
                "content": "",
                "note": f"xlsx 解析失败（{exc}），可通过受控下载接口获取原文件",
                "download_path": download_path,
            }
    return {
        "ok": True,
        "id": att_id,
        "filename": filename,
        "mime": mime,
        "size": size,
        "kind": "image" if (mime or "").startswith("image/") else "binary",
        "content": "",
        "note": "二进制/图片附件，请通过鉴权下载接口查看原文件",
        "download_path": download_path,
    }


def _load_todo_attachments_map(conn: sqlite3.Connection, rows: list[dict]) -> dict[int, list[dict]]:
    todo_ids = sorted({int(r["id"]) for r in rows if r.get("id") is not None})
    if not todo_ids:
        return {}
    placeholders = ",".join("?" for _ in todo_ids)
    att_rows = conn.execute(
        f"SELECT id, todo_id, filename, mime, size, uploaded_by, created_at FROM todo_attachments WHERE todo_id IN ({placeholders}) ORDER BY id ASC",
        todo_ids,
    ).fetchall()
    out: dict[int, list[dict]] = {}
    for r in att_rows:
        tid = int(r["todo_id"])
        out.setdefault(tid, []).append(
            {
                "id": int(r["id"]),
                "todo_id": tid,
                "filename": r["filename"],
                "mime": r["mime"] or "application/octet-stream",
                "size": int(r["size"] or 0),
                "uploaded_by": r["uploaded_by"],
                "created_at": int(r["created_at"]),
            }
        )
    return out

def todo_attachments_dispatch(actor: str, user: dict | None, body: dict) -> tuple[int, dict]:
    """Handle POST /v1/op/todos/attachments: upload / delete / read (REQ-022)."""
    # 0.52.0: the door is the system function `todos`, decided by policy.py.
    if not decide(Principal(actor, user), "use", system_function("todos")):
        audit({"kind": "todo-att", "op": str(body.get("action") or ""), "account": actor, "result": "denied", "need": "todos"})
        return 403, {"ok": False, "error": "this account has no tab.todos"}

    action = str(body.get("action") or "").strip()
    admin = is_admin_user(user)
    # 0.52.0: visibility is a data-domain question; `policy.can_read_row` answers it.

    if action == "upload":
        try:
            todo_id = int(body.get("todo_id") or body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo_id is required"}
        raw_b64 = str(body.get("content_base64") or "").strip()
        if not raw_b64:
            return 400, {"ok": False, "error": "content_base64 is required"}
        try:
            raw_bytes = base64.b64decode(raw_b64, validate=True)
        except Exception:
            return 400, {"ok": False, "error": "invalid base64 content"}
        if len(raw_bytes) == 0:
            return 400, {"ok": False, "error": "attachment is empty"}
        if len(raw_bytes) > ATTACHMENT_MAX_BYTES:
            return 400, {"ok": False, "error": f"attachment exceeds {ATTACHMENT_MAX_BYTES // (1024 * 1024)}MB limit"}

        filename = _sanitize_filename(body.get("filename") or "attachment.bin")
        mime = str(body.get("mime") or "").strip() or mimetypes.guess_type(filename)[0] or "application/octet-stream"
        stored_name = f"{uuid.uuid4().hex}-{filename}"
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
                pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_manager = can_manage_row(Principal(actor, user, conn, allowed_pids), existing) and existing["assignee"] != actor
                if not (existing["assignee"] == actor or existing["creator"] == actor or is_manager):
                    audit({"kind": "todo-att", "op": "upload", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "not allowed to upload attachment to this todo"}

                cnt = conn.execute("SELECT COUNT(*) FROM todo_attachments WHERE todo_id = ?", (todo_id,)).fetchone()[0]
                if cnt >= ATTACHMENT_MAX_PER_TODO:
                    return 400, {"ok": False, "error": f"最多上传 {ATTACHMENT_MAX_PER_TODO} 个附件"}

                target = _safe_attachment_path("todos", todo_id, stored_name)
                if target is None:
                    return 400, {"ok": False, "error": "invalid attachment path"}
                target.parent.mkdir(parents=True, exist_ok=True)
                tmp = target.with_suffix(target.suffix + ".tmp")
                tmp.write_bytes(raw_bytes)
                os.replace(tmp, target)

                cur = conn.execute(
                    """
                    INSERT INTO todo_attachments (todo_id, filename, stored_name, mime, size, uploaded_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (todo_id, filename, stored_name, mime, len(raw_bytes), actor, now),
                )
                att_id = int(cur.lastrowid)
                conn.execute("UPDATE todos SET updated_at = ? WHERE id = ?", (now, todo_id))
                conn.commit()
            finally:
                conn.close()
        audit({"kind": "todo-att", "op": "upload", "account": actor, "todoId": todo_id, "attId": att_id, "size": len(raw_bytes), "result": "ok"})
        return 200, {
            "ok": True,
            "attachment": {
                "id": att_id,
                "todo_id": todo_id,
                "filename": filename,
                "mime": mime,
                "size": len(raw_bytes),
                "uploaded_by": actor,
                "created_at": now,
            },
        }

    if action == "delete":
        try:
            att_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid attachment id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                att = conn.execute("SELECT * FROM todo_attachments WHERE id = ?", (att_id,)).fetchone()
                if not att:
                    return 404, {"ok": False, "error": "attachment not found"}
                todo_row = conn.execute("SELECT * FROM todos WHERE id = ?", (att["todo_id"],)).fetchone()
                if not todo_row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(todo_row)
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_manager = can_manage_row(Principal(actor, user, conn, allowed_pids), existing) and existing["assignee"] != actor
                is_creator = existing["creator"] == actor
                if existing["status"] == "done" and not (is_creator or is_manager):
                    return 403, {"ok": False, "error": "任务完成后不能删除附件"}
                if att["uploaded_by"] != actor and not (is_creator or is_manager):
                    audit({"kind": "todo-att", "op": "delete", "account": actor, "attId": att_id, "result": "denied"})
                    return 403, {"ok": False, "error": "只能删除自己上传的附件"}

                target = _safe_attachment_path("todos", int(att["todo_id"]), att["stored_name"])
                conn.execute("DELETE FROM todo_attachments WHERE id = ?", (att_id,))
                conn.execute("UPDATE todos SET updated_at = ? WHERE id = ?", (int(time.time()), int(att["todo_id"])))
                conn.commit()
            finally:
                conn.close()
        if target and target.exists():
            try:
                target.unlink()
            except Exception:
                pass
        audit({"kind": "todo-att", "op": "delete", "account": actor, "attId": att_id, "result": "ok"})
        return 200, {"ok": True, "id": att_id}

    if action == "read":
        if str(body.get("kind") or "todo").strip() == "project_item":
            return project_item_attachments_dispatch(actor, user, {"action": "read", "id": body.get("id")})
        try:
            att_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid attachment id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                att = conn.execute("SELECT * FROM todo_attachments WHERE id = ?", (att_id,)).fetchone()
                if not att:
                    return 404, {"ok": False, "error": "attachment not found"}
                todo_row = conn.execute("SELECT * FROM todos WHERE id = ?", (att["todo_id"],)).fetchone()
                if not todo_row or not can_read_row(Principal(actor, user, conn), dict(todo_row)):
                    audit({"kind": "todo-att", "op": "read", "account": actor, "attId": att_id, "result": "denied"})
                    return 403, {"ok": False, "error": "not allowed to read this attachment"}
                att_d = dict(att)
            finally:
                conn.close()
        target = _safe_attachment_path("todos", int(att_d["todo_id"]), att_d["stored_name"])
        if not target or not target.is_file():
            return 404, {"ok": False, "error": "attachment file missing on disk"}
        audit({"kind": "todo-att", "op": "read", "account": actor, "attId": att_id, "result": "ok"})
        return 200, _read_file_for_ai(
            target,
            att_d["filename"],
            att_d["mime"],
            int(att_d["size"] or 0),
            att_id,
            f"/v1/op/todos/attachments/{att_id}",
        )

    return 400, {"ok": False, "error": f"unknown attachment action {action}"}


def todo_attachment_download(actor: str, user: dict | None, att_id: int) -> tuple[int, dict | None, bytes | None, str | None, str | None]:
    """Authenticated binary download for GET /v1/op/todos/attachments/<id>."""
    if not decide(Principal(actor, user), "use", system_function("todos")):
        return 403, {"ok": False, "error": "this account has no tab.todos"}, None, None, None
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            att = conn.execute("SELECT * FROM todo_attachments WHERE id = ?", (att_id,)).fetchone()
            if not att:
                return 404, {"ok": False, "error": "attachment not found"}, None, None, None
            todo_row = conn.execute("SELECT * FROM todos WHERE id = ?", (att["todo_id"],)).fetchone()
            if not todo_row or not can_read_row(Principal(actor, user, conn), dict(todo_row)):
                audit({"kind": "todo-att", "op": "download", "account": actor, "attId": att_id, "result": "denied"})
                return 403, {"ok": False, "error": "not allowed to download this attachment"}, None, None, None
            att_d = dict(att)
        finally:
            conn.close()
    target = _safe_attachment_path("todos", int(att_d["todo_id"]), att_d["stored_name"])
    if not target or not target.is_file():
        return 404, {"ok": False, "error": "attachment file missing on disk"}, None, None, None
    audit({"kind": "todo-att", "op": "download", "account": actor, "attId": att_id, "result": "ok"})
    return 200, None, target.read_bytes(), att_d["mime"] or "application/octet-stream", att_d["filename"]

def _load_project_item_attachments_map(conn: sqlite3.Connection, rows: list[dict]) -> dict[int, list[dict]]:
    ids = sorted({int(r["id"]) for r in rows if r.get("id") is not None})
    if not ids:
        return {}
    placeholders = ",".join("?" for _ in ids)
    out: dict[int, list[dict]] = {}
    for r in conn.execute(
        f"SELECT id, item_id, filename, mime, size, uploaded_by, created_at FROM project_item_attachments WHERE item_id IN ({placeholders}) ORDER BY id ASC",
        ids,
    ).fetchall():
        iid = int(r["item_id"])
        out.setdefault(iid, []).append(
            {
                "id": int(r["id"]),
                "item_id": iid,
                "filename": r["filename"],
                "mime": r["mime"] or "application/octet-stream",
                "size": int(r["size"] or 0),
                "uploaded_by": r["uploaded_by"],
                "created_at": int(r["created_at"]),
            }
        )
    return out

def project_item_attachments_dispatch(actor: str, user: dict | None, body: dict) -> tuple[int, dict]:
    """Handle POST /v1/op/projects/attachments: upload / delete / read (REQ-023)."""
    if not (has_capability(actor, user, "tab.projects") or has_capability(actor, user, "tab.todos")):
        return 403, {"ok": False, "error": "this account has no tab.projects"}

    action = str(body.get("action") or "").strip()

    if action == "upload":
        try:
            item_id = int(body.get("item_id") or body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid item_id is required"}
        raw_b64 = str(body.get("content_base64") or "").strip()
        if not raw_b64:
            return 400, {"ok": False, "error": "content_base64 is required"}
        try:
            raw_bytes = base64.b64decode(raw_b64, validate=True)
        except Exception:
            return 400, {"ok": False, "error": "invalid base64 content"}
        if len(raw_bytes) == 0:
            return 400, {"ok": False, "error": "attachment is empty"}
        if len(raw_bytes) > ATTACHMENT_MAX_BYTES:
            return 400, {"ok": False, "error": f"attachment exceeds {ATTACHMENT_MAX_BYTES // (1024 * 1024)}MB limit"}

        filename = _sanitize_filename(body.get("filename") or "attachment.bin")
        mime = str(body.get("mime") or "").strip() or mimetypes.guess_type(filename)[0] or "application/octet-stream"
        stored_name = f"{uuid.uuid4().hex}-{filename}"
        now = int(time.time())

        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                item = conn.execute("SELECT * FROM project_items WHERE id = ?", (item_id,)).fetchone()
                if not item:
                    return 404, {"ok": False, "error": "project item not found"}
                can_view, can_manage = _can_access_project(conn, int(item["project_id"]), actor, user)
                if not can_view or (item["creator"] != actor and not can_manage):
                    return 403, {"ok": False, "error": "not allowed to upload attachment to this item"}
                cnt = conn.execute("SELECT COUNT(*) FROM project_item_attachments WHERE item_id = ?", (item_id,)).fetchone()[0]
                if cnt >= ATTACHMENT_MAX_PER_TODO:
                    return 400, {"ok": False, "error": f"最多上传 {ATTACHMENT_MAX_PER_TODO} 个附件"}
                target = _safe_attachment_path("project_items", item_id, stored_name)
                if target is None:
                    return 400, {"ok": False, "error": "invalid attachment path"}
                target.parent.mkdir(parents=True, exist_ok=True)
                tmp = target.with_suffix(target.suffix + ".tmp")
                tmp.write_bytes(raw_bytes)
                os.replace(tmp, target)
                cur = conn.execute(
                    """
                    INSERT INTO project_item_attachments (item_id, filename, stored_name, mime, size, uploaded_by, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (item_id, filename, stored_name, mime, len(raw_bytes), actor, now),
                )
                att_id = int(cur.lastrowid)
                conn.execute("UPDATE project_items SET updated_at = ? WHERE id = ?", (now, item_id))
                conn.commit()
            finally:
                conn.close()
        audit({"kind": "proj-att", "op": "upload", "account": actor, "itemId": item_id, "attId": att_id, "size": len(raw_bytes), "result": "ok"})
        return 200, {
            "ok": True,
            "attachment": {
                "id": att_id,
                "item_id": item_id,
                "filename": filename,
                "mime": mime,
                "size": len(raw_bytes),
                "uploaded_by": actor,
                "created_at": now,
            },
        }

    if action == "delete":
        try:
            att_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid attachment id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                att = conn.execute("SELECT * FROM project_item_attachments WHERE id = ?", (att_id,)).fetchone()
                if not att:
                    return 404, {"ok": False, "error": "attachment not found"}
                item = conn.execute("SELECT * FROM project_items WHERE id = ?", (att["item_id"],)).fetchone()
                if not item:
                    return 404, {"ok": False, "error": "project item not found"}
                _, can_manage = _can_access_project(conn, int(item["project_id"]), actor, user)
                if att["uploaded_by"] != actor and not can_manage:
                    return 403, {"ok": False, "error": "not allowed to delete this attachment"}
                target = _safe_attachment_path("project_items", int(att["item_id"]), att["stored_name"])
                conn.execute("DELETE FROM project_item_attachments WHERE id = ?", (att_id,))
                conn.commit()
            finally:
                conn.close()
        if target and target.exists():
            try:
                target.unlink()
            except Exception:
                pass
        audit({"kind": "proj-att", "op": "delete", "account": actor, "attId": att_id, "result": "ok"})
        return 200, {"ok": True, "id": att_id}

    if action == "read":
        try:
            att_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid attachment id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                att = conn.execute("SELECT * FROM project_item_attachments WHERE id = ?", (att_id,)).fetchone()
                if not att:
                    return 404, {"ok": False, "error": "attachment not found"}
                item = conn.execute("SELECT * FROM project_items WHERE id = ?", (att["item_id"],)).fetchone()
                if not item:
                    return 404, {"ok": False, "error": "project item not found"}
                can_view, _ = _can_access_project(conn, int(item["project_id"]), actor, user)
                if not can_view:
                    audit({"kind": "proj-att", "op": "read", "account": actor, "attId": att_id, "result": "denied"})
                    return 403, {"ok": False, "error": "not authorized for this project"}
                att_d = dict(att)
            finally:
                conn.close()
        target = _safe_attachment_path("project_items", int(att_d["item_id"]), att_d["stored_name"])
        if not target or not target.is_file():
            return 404, {"ok": False, "error": "attachment file missing on disk"}
        audit({"kind": "proj-att", "op": "read", "account": actor, "attId": att_id, "result": "ok"})
        return 200, _read_file_for_ai(
            target,
            att_d["filename"],
            att_d["mime"],
            int(att_d["size"] or 0),
            att_id,
            f"/v1/op/projects/attachments/{att_id}",
        )

    return 400, {"ok": False, "error": f"unknown project attachment action {action}"}


def project_item_attachment_download(actor: str, user: dict | None, att_id: int) -> tuple[int, dict | None, bytes | None, str | None, str | None]:
    if not (has_capability(actor, user, "tab.projects") or has_capability(actor, user, "tab.todos")):
        return 403, {"ok": False, "error": "this account has no tab.projects"}, None, None, None
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            att = conn.execute("SELECT * FROM project_item_attachments WHERE id = ?", (att_id,)).fetchone()
            if not att:
                return 404, {"ok": False, "error": "attachment not found"}, None, None, None
            item = conn.execute("SELECT * FROM project_items WHERE id = ?", (att["item_id"],)).fetchone()
            if not item:
                return 404, {"ok": False, "error": "project item not found"}, None, None, None
            can_view, _ = _can_access_project(conn, int(item["project_id"]), actor, user)
            if not can_view:
                audit({"kind": "proj-att", "op": "download", "account": actor, "attId": att_id, "result": "denied"})
                return 403, {"ok": False, "error": "not authorized for this project"}, None, None, None
            att_d = dict(att)
        finally:
            conn.close()
    target = _safe_attachment_path("project_items", int(att_d["item_id"]), att_d["stored_name"])
    if not target or not target.is_file():
        return 404, {"ok": False, "error": "attachment file missing on disk"}, None, None, None
    audit({"kind": "proj-att", "op": "download", "account": actor, "attId": att_id, "result": "ok"})
    return 200, None, target.read_bytes(), att_d["mime"] or "application/octet-stream", att_d["filename"]
