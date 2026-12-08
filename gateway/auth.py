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
from storage import _read_json, _write_json, audit, token_hash, user_project_ids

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


def _migrate_legacy_groups(users: dict) -> dict:
    """One-time migration: capability groups → per-account `caps`.

    Groups existed so a capability set could be shared between colleagues. The
    roster is small and every account was managed by hand, so the set now lives
    on the account itself. Each account keeps exactly the capabilities it had
    through its groups; the old file is archived, so the migration is reversible.
    """
    try:
        legacy = _read_json(GROUPS, {}) or {}
    except Exception:
        legacy = {}
    groups = legacy.get("groups") if isinstance(legacy.get("groups"), dict) else {}
    assignments = legacy.get("accounts") if isinstance(legacy.get("accounts"), dict) else {}
    default_ids = ["member"] if "member" in groups else []
    migrated = 0
    for name, row in users.items():
        if not isinstance(row, dict) or isinstance(row.get("caps"), list):
            continue
        ids = assignments.get(name) or default_ids
        caps = set()
        for gid in ids:
            group = groups.get(gid)
            if isinstance(group, dict):
                caps.update(cap for cap in (group.get("caps") or []) if cap in CAPABILITIES)
        row["caps"] = sorted(caps)
        migrated += 1
    if migrated:
        save_users(users)
    _archive_legacy_groups()
    audit({"kind": "admin", "op": "groups-migrated-to-caps", "accounts": migrated})
    return users


def capabilities_for(name: str, user: dict | None = None) -> list[str]:
    """Admin is everything (`*`); a member holds exactly the caps on their row."""
    row = user if isinstance(user, dict) and "role" in user else None
    if row is None:
        row = load_users().get(name) or {}
    if row.get("role") == "admin":
        return ["*"]
    caps = row.get("caps")
    if isinstance(caps, list):
        return sorted({cap for cap in caps if cap in CAPABILITIES})
    return sorted(DEFAULT_ACCOUNT_CAPS)


def has_capability(name: str, user: dict | None, need: str | None) -> bool:
    if not need:
        return True
    caps = capabilities_for(name, user)
    return "*" in caps or need in caps


def caps_public() -> dict:
    users = load_users()
    rows = [{"username": name, "capabilities": capabilities_for(name, row)} for name, row in sorted(users.items())]
    return {"ok": True, "accounts": rows, "catalog": list(CAPABILITIES)}


def set_account_caps(username: str, caps: list[str]) -> tuple[int, dict]:
    """Grant one account its own capability set (REQ-003 replacement, audited)."""
    target = str(username or "").strip()
    users = load_users()
    row = users.get(target)
    if not isinstance(row, dict):
        return 404, {"ok": False, "error": "unknown account"}
    if row.get("role") == "admin":
        return 200, {"ok": True, "username": target, "capabilities": ["*"], "note": "管理员始终拥有全部权限"}
    clean = sorted({cap for cap in (caps or []) if cap in CAPABILITIES})
    row["caps"] = clean
    save_users(users)
    audit({"kind": "admin", "op": "account-caps", "account": target, "caps": clean})
    return 200, {"ok": True, "username": target, "capabilities": clean}


def load_users() -> dict:
    users = _read_json(USERS, {})
    if not isinstance(users, dict):
        return {}
    # A leftover groups.json means this account file predates per-account caps;
    # convert it on the first read so every later call sees plain accounts.
    if GROUPS.exists():
        users = _migrate_legacy_groups(users)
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
        "projects": sorted(user_project_ids(name)),
        "capabilities": capabilities_for(name, row),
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
