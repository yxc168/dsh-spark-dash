"""JSON persistence, audit log, usage tracking, feedback sanitization, and SQLite schema."""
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

# ── storage ────────────────────────────────────────────────────────────────
def _read_json(path: Path, default):
    try:
        return json.loads(path.read_text("utf-8"))
    except Exception:
        return default


def _write_json(path: Path, value) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2), "utf-8")
    os.replace(tmp, path)


def load_sites() -> list[dict]:
    """The company sites the panel shows as cards (REQ-005).

    Seeded with the two warehouses on first read so the upgrade is invisible;
    after that the file is the truth, including an intentionally empty list.
    """
    if not SITES.exists():
        save_sites(DEFAULT_SITES)
        return [dict(row) for row in DEFAULT_SITES]
    data = _read_json(SITES, {"sites": []})
    rows = data.get("sites") if isinstance(data, dict) else data
    clean = []
    for row in rows or []:
        if not isinstance(row, dict):
            continue
        name = str(row.get("name") or "").strip()[:40]
        url = str(row.get("url") or "").strip()[:300]
        key = str(row.get("key") or "").strip()[:32]
        if name and url and key:
            clean.append({"key": key, "name": name, "url": url})
    return clean[:24]


def save_sites(rows: list[dict]) -> None:
    _write_json(SITES, {"sites": rows[:24]})


def site_key(name: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:24]
    return slug or secrets.token_hex(3)


def site_upsert(body: dict) -> dict:
    """Create or update one card. The URL must be http(s): a stored `javascript:`
    would be a script the panel opens with one click."""
    name = str(body.get("name") or "").strip()[:40]
    url = str(body.get("url") or "").strip()[:300]
    if not name or not url:
        return {"ok": False, "error": "name and URL are required"}
    if not re.match(r"^https?://[^\s/$.?#][^\s]*$", url):
        return {"ok": False, "error": "URL must start with http:// or https://"}
    site = {"key": str(body.get("key") or "").strip()[:32] or site_key(name), "name": name, "url": url}
    rows = load_sites()
    index = next((i for i, row in enumerate(rows) if row["key"] == site["key"]), None)
    if index is None:
        rows.append(site)
    else:
        rows[index] = site
    save_sites(rows)
    return {"ok": True, "site": site, "sites": rows}


def site_delete(key: str) -> dict:
    rows = [row for row in load_sites() if row["key"] != key]
    save_sites(rows)
    return {"ok": True, "sites": rows}


def op_sites() -> dict:
    return {"ok": True, "sites": load_sites()}


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def audit(entry: dict) -> None:
    entry["at"] = time.strftime("%Y-%m-%dT%H:%M:%S%z")
    try:
        with AUDIT.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(entry, ensure_ascii=False) + "\n")
    except Exception:
        pass


def load_admin_token() -> str:
    if not ADMIN_TOKEN_FILE.exists():
        ADMIN_TOKEN_FILE.write_text(secrets.token_hex(32), "utf-8")
        os.chmod(ADMIN_TOKEN_FILE, 0o600)
    return ADMIN_TOKEN_FILE.read_text("utf-8").strip()

def usage_days(row: dict | None, days: int = 7) -> list[dict]:
    """The last `days` days of one account, oldest first, quiet days as zero.

    The panel draws these as the 7-day trend on the token card (REQ-009). A sparse
    map would make a silent day look like a gap in the list rather than a zero.
    """
    buckets = (row or {}).get("days") or {}
    now = time.time()
    out = []
    for offset in range(days - 1, -1, -1):
        day = day_stamp(now - offset * 86400)
        bucket = buckets.get(day) or {}
        out.append(
            {
                "day": day,
                "prompt": int(bucket.get("prompt", 0)),
                "completion": int(bucket.get("completion", 0)),
                "requests": int(bucket.get("requests", 0)),
            }
        )
    return out

def sanitize(value, depth=0):
    """Drop anything that looks like a credential before it leaves the client.

    A diagnostic must never become a credential leak: long hex strings, bearer
    tokens, passwords and keys are replaced instead of collected.
    """
    if depth > 6:
        return "…"
    if isinstance(value, dict):
        return {str(k): sanitize(v, depth + 1) for k, v in list(value.items())[:60] if not re.search(r"token|password|secret|apikey|api_key", str(k), re.I)}
    if isinstance(value, list):
        return [sanitize(v, depth + 1) for v in value[:40]]
    if isinstance(value, str):
        text = re.sub(r"[0-9a-fA-F]{32,}", "<redacted-hex>", value)
        text = re.sub(r"(?i)bearer\s+\S+", "Bearer <redacted>", text)
        text = re.sub(r"sk-[A-Za-z0-9]{8,}", "sk-<redacted>", text)
        text = re.sub(r"sdmcp_[A-Za-z0-9_-]{8,}", "sdmcp_<redacted>", text)
        return text[:4000]
    return value


def store_feedback(payload: dict, account: str | None, ip: str) -> str:
    FEEDBACK.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    entry_id = f"{stamp}-{secrets.token_hex(3)}"
    record = {
        "id": entry_id,
        "at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
        "account": account,
        "ip": ip,
        "payload": sanitize(payload),
    }
    (FEEDBACK / f"{entry_id}.json").write_text(json.dumps(record, ensure_ascii=False, indent=2), "utf-8")
    audit({"kind": "feedback", "op": "submitted", "account": account, "id": entry_id})
    return entry_id


def register_device(user: dict, device_id: str, device_name: str, max_devices: int = 2):
    devices = [d for d in user.get("devices", []) if d.get("deviceId") != device_id]
    if len(devices) >= max_devices:
        devices = devices[-max_devices + 1 :]
    devices.append({"deviceId": device_id, "name": device_name, "at": int(time.time())})
    user["devices"] = devices
    return user


# ── per-account token accounting ───────────────────────────────────────────
def load_usage() -> dict:
    return _read_json(USAGE, {})


def day_stamp(ts: float | None = None) -> str:
    """The calendar day a request belongs to, in the owner's timezone."""
    moment = time.time() if ts is None else ts
    if DAY_TZ is not None:
        return datetime.fromtimestamp(moment, DAY_TZ).strftime("%Y-%m-%d")
    return time.strftime("%Y-%m-%d", time.localtime(moment))


def add_usage(username: str, prompt_tokens: int, completion_tokens: int) -> None:
    """Fold one served request into the account's totals, plus a per-day split.

    The engine's own counters are global; this file is the only place that can
    say *which account* spent them, so it is written for every proxied call and
    left alone when the engine answers through another path.
    """
    prompt_tokens = max(0, int(prompt_tokens or 0))
    completion_tokens = max(0, int(completion_tokens or 0))
    if prompt_tokens == 0 and completion_tokens == 0:
        return
    with USAGE_LOCK:
        usage = load_usage()
        row = usage.setdefault(username, {"prompt": 0, "completion": 0, "requests": 0, "lastAt": 0, "days": {}})
        row["prompt"] += prompt_tokens
        row["completion"] += completion_tokens
        row["requests"] += 1
        row["lastAt"] = int(time.time())
        day = day_stamp()
        bucket = row.setdefault("days", {}).setdefault(day, {"prompt": 0, "completion": 0, "requests": 0})
        bucket["prompt"] += prompt_tokens
        bucket["completion"] += completion_tokens
        bucket["requests"] += 1
        usage[username] = row
        _write_json(USAGE, usage)

def usage_public(row: dict | None) -> dict:
    row = row or {}
    return {
        "prompt": int(row.get("prompt", 0)),
        "completion": int(row.get("completion", 0)),
        "requests": int(row.get("requests", 0)),
        "lastAt": row.get("lastAt") or None,
    }


# ── team todos & org/project isolation (REQ-015, REQ-017) ──────────────────
def _todos_conn() -> sqlite3.Connection:
    STATE.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(TODOS_DB), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=5000")
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS orgs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            created_at INTEGER NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            org_id INTEGER NOT NULL,
            name TEXT NOT NULL,
            aliases TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            url TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'active',
            created_at INTEGER NOT NULL,
            FOREIGN KEY(org_id) REFERENCES orgs(id)
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS project_members (
            project_id INTEGER NOT NULL,
            username TEXT NOT NULL,
            role TEXT NOT NULL DEFAULT 'member',
            created_at INTEGER NOT NULL,
            PRIMARY KEY (project_id, username),
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        )
        """
    )
    conn.execute(
        f"""
        CREATE TABLE IF NOT EXISTS todos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            creator TEXT NOT NULL,
            assignee TEXT NOT NULL,
            priority TEXT NOT NULL DEFAULT 'normal',
            status TEXT NOT NULL DEFAULT 'open',
            due_date TEXT,
            project_id INTEGER,
            domain TEXT NOT NULL DEFAULT '{GENERAL_DOMAIN}',
            depends_on INTEGER,
            reply_text TEXT NOT NULL DEFAULT '',
            reply_summary TEXT NOT NULL DEFAULT '',
            replied_by TEXT,
            replied_at INTEGER,
            synced_ref TEXT,
            transfer_to TEXT,
            transfer_by TEXT,
            transfer_note TEXT NOT NULL DEFAULT '',
            transfer_at INTEGER,
            transfer_reject_note TEXT NOT NULL DEFAULT '',
            transfer_rejected_by TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            completed_at INTEGER
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS todo_attachments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            todo_id INTEGER NOT NULL,
            filename TEXT NOT NULL,
            stored_name TEXT NOT NULL,
            mime TEXT NOT NULL DEFAULT 'application/octet-stream',
            size INTEGER NOT NULL DEFAULT 0,
            uploaded_by TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY(todo_id) REFERENCES todos(id) ON DELETE CASCADE
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS project_items (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            kind TEXT NOT NULL DEFAULT 'requirement',
            title TEXT NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending',
            resolution_note TEXT NOT NULL DEFAULT '',
            creator TEXT NOT NULL,
            synced_ref TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE
        )
        """
    )
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS project_item_attachments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id INTEGER NOT NULL,
            filename TEXT NOT NULL,
            stored_name TEXT NOT NULL,
            mime TEXT NOT NULL DEFAULT 'application/octet-stream',
            size INTEGER NOT NULL DEFAULT 0,
            uploaded_by TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            FOREIGN KEY(item_id) REFERENCES project_items(id) ON DELETE CASCADE
        )
        """
    )
    # Idempotent migrations for pre-REQ-017 / pre-REQ-021 / pre-REQ-022 / pre-REQ-023 todos.db
    proj_cols = {row["name"] for row in conn.execute("PRAGMA table_info(projects)").fetchall()}
    if "url" not in proj_cols:
        conn.execute("ALTER TABLE projects ADD COLUMN url TEXT NOT NULL DEFAULT ''")
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(todos)").fetchall()}
    if "project_id" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN project_id INTEGER")
    if "depends_on" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN depends_on INTEGER")
    if "reply_text" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN reply_text TEXT NOT NULL DEFAULT ''")
    if "reply_summary" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN reply_summary TEXT NOT NULL DEFAULT ''")
    if "replied_by" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN replied_by TEXT")
    if "replied_at" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN replied_at INTEGER")
    if "synced_ref" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN synced_ref TEXT")
    if "transfer_to" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN transfer_to TEXT")
    if "transfer_by" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN transfer_by TEXT")
    if "transfer_note" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN transfer_note TEXT NOT NULL DEFAULT ''")
    if "transfer_at" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN transfer_at INTEGER")
    if "transfer_reject_note" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN transfer_reject_note TEXT NOT NULL DEFAULT ''")
    if "transfer_rejected_by" not in cols:
        conn.execute("ALTER TABLE todos ADD COLUMN transfer_rejected_by TEXT")
    # 0.50.0: a todo belongs to a data domain and the domain is the permission.
    if "domain" not in cols:
        conn.execute(f"ALTER TABLE todos ADD COLUMN domain TEXT NOT NULL DEFAULT '{GENERAL_DOMAIN}'")
    # Backfill the project rows only; the general domain is the column default.
    conn.execute(
        "UPDATE todos SET domain = 'project:' || project_id WHERE project_id IS NOT NULL AND (domain IS NULL OR domain = '' OR domain = ?)",
        (GENERAL_DOMAIN,),
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_assignee_status ON todos(assignee, status)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_creator ON todos(creator)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_project ON todos(project_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_transfer_to ON todos(transfer_to)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_domain ON todos(domain)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todo_attachments_todo ON todo_attachments(todo_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(username)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_items_proj_status ON project_items(project_id, status)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_item_att_item ON project_item_attachments(item_id)")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS collab_comments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            target_type TEXT NOT NULL,
            target_id INTEGER NOT NULL,
            author TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at INTEGER NOT NULL
        )
        """
    )
    conn.execute("CREATE INDEX IF NOT EXISTS idx_collab_comments_target ON collab_comments(target_type, target_id, created_at, id)")
    # Seed default org once when empty
    if conn.execute("SELECT COUNT(*) FROM orgs").fetchone()[0] == 0:
        conn.execute("INSERT INTO orgs (name, created_at) VALUES (?, ?)", ("默认组织", int(time.time())))
        conn.commit()
    # One-time migration (REQ-023): fold existing sites.json entries into projects.url.
    # sites.json on disk is {"sites": [...]} (or legacy bare list); v2 marker ensures
    # existing deployments that skipped the dict wrapper migrate cleanly and idempotently.
    if SITES.exists() and not conn.execute("SELECT 1 FROM meta WHERE key = 'sites_migrated_v2'").fetchone():
        default_org = conn.execute("SELECT id FROM orgs ORDER BY id ASC LIMIT 1").fetchone()
        if default_org:
            oid = int(default_org["id"])
            now_mig = int(time.time())
            raw_sites = _read_json(SITES, {})
            site_list = raw_sites.get("sites") if isinstance(raw_sites, dict) else raw_sites
            if isinstance(site_list, list):
                existing_projs = [dict(r) for r in conn.execute("SELECT id, name, url FROM projects").fetchall()]
                for s in site_list:
                    if not isinstance(s, dict):
                        continue
                    sname = str(s.get("name") or "").strip()[:60]
                    surl = str(s.get("url") or "").strip()[:300]
                    if not sname or (surl and not re.match(r"^https?://", surl, flags=re.I)):
                        continue
                    match_p = next(
                        (p for p in existing_projs if p["name"].strip().lower() == sname.lower() or (surl and p["url"] == surl)),
                        None,
                    )
                    if match_p:
                        if surl and not match_p["url"]:
                            conn.execute("UPDATE projects SET url = ? WHERE id = ?", (surl, int(match_p["id"])))
                            match_p["url"] = surl
                    else:
                        cur = conn.execute(
                            "INSERT INTO projects (org_id, name, aliases, description, url, status, created_at) VALUES (?, ?, '', '', ?, 'active', ?)",
                            (oid, sname, surl, now_mig),
                        )
                        existing_projs.append({"id": int(cur.lastrowid), "name": sname, "url": surl})
        conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('sites_migrated_v2', '1')")
        conn.commit()
    return conn

def user_project_ids(username: str) -> set[int]:
    if not username:
        return set()
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            rows = conn.execute("SELECT project_id FROM project_members WHERE username = ?", (username,)).fetchall()
            return {int(r["project_id"]) for r in rows}
        finally:
            conn.close()
