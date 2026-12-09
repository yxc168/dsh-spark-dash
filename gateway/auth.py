"""Password hashing, capability groups, user accounts, sessions, and chat tokens."""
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
from storage import _read_json, _write_json, _todos_conn, audit, token_hash, user_project_ids

def hash_password(password: str, salt: bytes | None = None) -> tuple[str, str]:
    """scrypt with a per-user salt. The plaintext is never written anywhere."""
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return salt.hex(), digest.hex()


def verify_password(password: str, salt_hex: str, hash_hex: str) -> bool:
    try:
        _, expected = hash_password(password, bytes.fromhex(salt_hex))
    except Exception:
        return False
    return hmac.compare_digest(expected, hash_hex)

def _archive_legacy_groups() -> None:
    """Keep the retired groups file next to the state, never delete it."""
    if not GROUPS.exists():
        return
    stamp = time.strftime("%Y%m%d-%H%M%S")
    try:
        GROUPS.replace(GROUPS.with_name(f"groups.json.migrated-{stamp}"))
    except OSError:
        pass


def _migrate_accounts(users: dict) -> dict:
    """One-time translation of every retired permission vocabulary into `menus`.

    Chain: capability groups (0.30.0-0.48.x) → per-account `caps` (0.49.0) →
    per-account `menus` (0.50.0). Only the last form is used now; every earlier
    form is read once, translated, and the old file archived (never deleted), so
    a machine can jump several versions and land with the same access it had.
    """
    translated = 0

    # Step 1: a groups.json still on disk means this account file predates 0.49.0.
    if GROUPS.exists():
        try:
            legacy = _read_json(GROUPS, {}) or {}
        except Exception:
            legacy = {}
        groups = legacy.get("groups") if isinstance(legacy.get("groups"), dict) else {}
        assignments = legacy.get("accounts") if isinstance(legacy.get("accounts"), dict) else {}
        default_ids = ["member"] if "member" in groups else []
        for name, row in users.items():
            if not isinstance(row, dict) or isinstance(row.get("caps"), list) or isinstance(row.get("menus"), list):
                continue
            caps = set()
            for gid in assignments.get(name) or default_ids:
                group = groups.get(gid)
                if isinstance(group, dict):
                    caps.update(cap for cap in (group.get("caps") or []))
            row["caps"] = sorted(caps)

    # Step 2: caps → menus. An unknown capability simply disappears (待办 is
    # global now, project access lives in project_members).
    for row in users.values():
        if not isinstance(row, dict):
            continue
        caps = row.pop("caps", None)
        if not isinstance(caps, list) or isinstance(row.get("menus"), list):
            continue
        menus = {LEGACY_CAP_MENUS[cap] for cap in caps if cap in LEGACY_CAP_MENUS}
        row["menus"] = sorted(menus & set(MENUS))
        translated += 1

    if translated:
        save_users(users)
        audit({"kind": "admin", "op": "caps-migrated-to-menus", "accounts": translated})
    _archive_legacy_groups()
    return users


def menus_for(name: str, user: dict | None = None) -> list[str]:
    """Admin is everything (`*`); an account holds exactly the menus on its row.

    Project menus are NOT in this list: they come from `project_members`, so a
    project has one source of truth (see `project_ids_for`).
    """
    row = user if isinstance(user, dict) and "role" in user else None
    if row is None:
        row = load_users().get(name) or {}
    if row.get("role") == "admin":
        return ["*"]
    menus = row.get("menus")
    if isinstance(menus, list):
        return sorted({menu for menu in menus if menu in MENUS})
    return sorted(DEFAULT_MENUS)


def project_ids_for(name: str, user: dict | None = None) -> set[int]:
    """The projects whose menu this account may open (admin: every project)."""
    row = user if isinstance(user, dict) and "role" in user else (load_users().get(name) or {})
    if row.get("role") == "admin":
        # The admin's session carries every project so the client can render one
        # rail entry per project (0.54.5); the empty set made project menus vanish
        # for the owner while members saw theirs.
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                return {int(r["id"]) for r in conn.execute("SELECT id FROM projects").fetchall()}
            finally:
                conn.close()
    return {int(pid) for pid in user_project_ids(name)}


def has_capability(name: str, user: dict | None, need: str | None) -> bool:
    """The menu/system-function door. The answer comes from `policy.decide()`.

    Since 0.52.0 this function no longer decides anything: it translates a legacy
    capability name into a `policy` question (`system-function`, `menu`, or a
    project id) and returns the verdict. That keeps ONE decision point in the
    gateway instead of two that can drift.
    """
    if not need:
        return True
    # Imported here, not at module scope: policy.py imports this module for
    # `menus_for` / `is_admin_user`, so a top-level import would close the cycle.
    from policy import Principal, decide, function_for_capability, menu, system_function

    principal = Principal(name, user)
    fn = function_for_capability(need)
    if fn:
        # 待办 is a system function: everyone signed in may open it. What it can
        # READ is limited by `domain` rules, not by this gate.
        return decide(principal, "use", system_function(fn))
    if need == "tab.projects":
        return principal.is_admin or bool(principal.project_ids())
    translated = LEGACY_CAP_MENUS.get(need, need)
    return decide(principal, "read", menu(translated))


def menus_public() -> dict:
    users = load_users()
    rows = [
        {"username": name, "menus": menus_for(name, row), "projects": sorted(project_ids_for(name, row))}
        for name, row in sorted(users.items())
    ]
    return {"ok": True, "accounts": rows, "catalog": list(MENUS)}


def set_account_menus(username: str, menus: list[str]) -> tuple[int, dict]:
    """Grant one account its menus (0.50.0: a menu is the permission, audited)."""
    target = str(username or "").strip()
    users = load_users()
    row = users.get(target)
    if not isinstance(row, dict):
        return 404, {"ok": False, "error": "unknown account"}
    if row.get("role") == "admin":
        return 200, {"ok": True, "username": target, "menus": ["*"], "note": "管理员始终拥有全部权限"}
    clean = sorted({menu for menu in (menus or []) if menu in MENUS})
    row["menus"] = clean
    save_users(users)
    audit({"kind": "admin", "op": "account-menus", "account": target, "menus": clean})
    return 200, {"ok": True, "username": target, "menus": clean}


def load_users() -> dict:
    users = _read_json(USERS, {})
    if not isinstance(users, dict):
        return {}
    # A leftover groups.json or a `caps` row means this account file predates the
    # menu model; translate it on the first read so later calls see plain accounts.
    if GROUPS.exists() or any(isinstance(row, dict) and "caps" in row for row in users.values()):
        users = _migrate_accounts(users)
    return users


def save_users(users: dict) -> None:
    _write_json(USERS, users)


def load_invites() -> dict:
    return _read_json(INVITES, {})


def load_sessions() -> dict:
    return _read_json(SESSIONS, {})


def prune_sessions(sessions: dict) -> dict:
    now = time.time()
    return {k: v for k, v in sessions.items() if v.get("expiresAt", 0) > now}


def user_public(name: str, row: dict) -> dict:
    return {
        "username": name,
        "role": row.get("role", "member"),
        "status": row.get("status", "active"),
        "note": str(row.get("note") or ""),
        "createdAt": row.get("createdAt"),
        "lastLoginAt": row.get("lastLoginAt"),
        "devices": row.get("devices", []),
        "projects": sorted(project_ids_for(name, row)),
        "menus": menus_for(name, row),
    }


def set_account_note(username: str, note: str) -> tuple[int, dict]:
    """Set or clear an account's role/alias note (REQ-016), audited."""
    target = str(username or "").strip()
    users = load_users()
    if target not in users:
        return 404, {"ok": False, "error": "unknown account"}
    clean = str(note or "").strip()[:80]
    users[target]["note"] = clean
    save_users(users)
    audit({"kind": "admin", "op": "account-note", "account": target, "note": clean})
    return 200, {"ok": True, "username": target, "note": clean}


def issue_session(username: str, device_id: str) -> dict:
    token = secrets.token_hex(32)
    sessions = prune_sessions(load_sessions())
    sessions[token_hash(token)] = {
        "username": username,
        "deviceId": device_id,
        "createdAt": int(time.time()),
        "expiresAt": int(time.time()) + SESSION_TTL_DAYS * 86400,
    }
    _write_json(SESSIONS, sessions)
    return {"token": token, "expiresAt": sessions[token_hash(token)]["expiresAt"]}


def reset_lock_if_expired(name: str, user: dict) -> dict:
    locked_until = user.get("lockedUntil")
    if locked_until and locked_until <= time.time():
        user.pop("lockedUntil", None)
        user["failures"] = 0
    return user


def register_failure(name: str, user: dict) -> None:
    user["failures"] = int(user.get("failures", 0)) + 1
    if user["failures"] >= LOCK_AFTER_FAILURES:
        user["lockedUntil"] = int(time.time()) + LOCK_MINUTES * 60
        user["failures"] = 0

def chat_token_for(user: dict) -> str:
    """A stable secret that names the account, used as the chat path segment."""
    token = user.get("chatToken")
    if not token:
        token = secrets.token_urlsafe(24)
        user["chatToken"] = token
    return token


def chat_base_for(user: dict | None) -> str:
    if not user:
        return CHAT_BASE_URL
    return f"{PUBLIC_CHAT_BASE}/t/{chat_token_for(user)}/v1"

def is_admin_user(user: dict | None) -> bool:
    return (user or {}).get("role") == "admin"
