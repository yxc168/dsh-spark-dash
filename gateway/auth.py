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

def load_groups() -> dict:
    """Group definitions and who belongs to which group.

    Seeded with one `member` group holding the capabilities every colleague has
    had since the first release, so upgrading changes nobody's panel. Admin is
    not represented: the role itself is the full set.
    """
    if not GROUPS.exists():
        _write_json(GROUPS, DEFAULT_GROUPS)
        return json.loads(json.dumps(DEFAULT_GROUPS))
    data = _read_json(GROUPS, DEFAULT_GROUPS)
    if not isinstance(data, dict):
        data = json.loads(json.dumps(DEFAULT_GROUPS))
    groups = data.get("groups") if isinstance(data.get("groups"), dict) else {}
    clean = {}
    for gid, row in groups.items():
        if not isinstance(row, dict):
            continue
        caps = [cap for cap in (row.get("caps") or []) if cap in CAPABILITIES]
        clean[str(gid)[:32]] = {"name": str(row.get("name") or gid)[:40], "caps": sorted(set(caps))}
    accounts = data.get("accounts") if isinstance(data.get("accounts"), dict) else {}
    members = {str(name)[:32]: [g for g in (gs or []) if g in clean] for name, gs in accounts.items()}
    migrations = [str(m) for m in (data.get("migrations") or []) if isinstance(m, str)]
    result = {"groups": clean, "accounts": {name: gs for name, gs in members.items() if gs}, "migrations": migrations}
    # One-time migration for REQ-015: add `tab.todos` to the existing base `member`
    # group once so colleagues see the new tab after upgrade, while respecting any
    # later manual edit by the owner.
    changed = False
    if "tab.todos" not in result["migrations"]:
        if "member" in result["groups"] and "tab.todos" not in result["groups"]["member"]["caps"]:
            result["groups"]["member"]["caps"] = sorted(set(result["groups"]["member"]["caps"]) | {"tab.todos"})
        result["migrations"].append("tab.todos")
        changed = True
    if "tab.projects" not in result["migrations"]:
        if "member" in result["groups"] and "tab.projects" not in result["groups"]["member"]["caps"]:
            result["groups"]["member"]["caps"] = sorted(set(result["groups"]["member"]["caps"]) | {"tab.projects"})
        result["migrations"].append("tab.projects")
        changed = True
    if changed:
        save_groups(result)
    return result


def save_groups(data: dict) -> None:
    _write_json(GROUPS, data)


def groups_of(name: str) -> list[str]:
    data = load_groups()
    ids = data["accounts"].get(name) or (["member"] if "member" in data["groups"] else [])
    return [gid for gid in ids if gid in data["groups"]]


def capabilities_for(name: str, user: dict | None = None) -> list[str]:
    """Admin is everything (`*`); a member gets the union of their groups' caps."""
    if (user or {}).get("role") == "admin":
        return ["*"]
    data = load_groups()
    ids = data["accounts"].get(name) or (["member"] if "member" in data["groups"] else [])
    caps = set()
    for gid in ids:
        group = data["groups"].get(gid)
        if group:
            caps.update(group["caps"])
    return sorted(caps)


def has_capability(name: str, user: dict | None, need: str | None) -> bool:
    if not need:
        return True
    caps = capabilities_for(name, user)
    return "*" in caps or need in caps


def groups_public() -> dict:
    data = load_groups()
    users = load_users()
    default = {"member"} if "member" in data["groups"] else set()
    rows = []
    for gid, group in sorted(data["groups"].items()):
        members = []
        for name in users:
            mine = set(data["accounts"].get(name) or []) or default
            if gid in mine:
                members.append(name)
        rows.append({"id": gid, "name": group["name"], "caps": group["caps"], "members": sorted(members)})
    return {"ok": True, "groups": rows, "catalog": list(CAPABILITIES)}


def group_upsert(body: dict) -> dict:
    name = str(body.get("name") or "").strip()[:40]
    if not name:
        return {"ok": False, "error": "a group needs a name"}
    data = load_groups()
    gid = str(body.get("id") or "").strip()[:32]
    if not gid:
        # A Chinese name has no ASCII slug, so match an existing group by name
        # (editing it) and otherwise mint a short id.
        gid = next((key for key, row in data["groups"].items() if row["name"] == name), "") or "g-" + secrets.token_hex(3)
    caps = [cap for cap in (body.get("caps") or []) if cap in CAPABILITIES]
    data["groups"][gid] = {"name": name, "caps": sorted(set(caps))}
    save_groups(data)
    return {"ok": True, "id": gid, **groups_public()}


def group_delete(gid: str) -> dict:
    if gid == "member":
        # Accounts with no explicit membership fall back to this group; deleting
        # it would strip every colleague at once.
        return {"ok": False, "error": "the base group cannot be deleted"}
    data = load_groups()
    data["groups"].pop(gid, None)
    for name in list(data["accounts"].keys()):
        kept = [g for g in data["accounts"][name] if g != gid]
        if kept:
            data["accounts"][name] = kept
        else:
            data["accounts"].pop(name)
    save_groups(data)
    return {"ok": True, **groups_public()}


def assign_groups(username: str, gids: list[str]) -> dict:
    data = load_groups()
    clean = [gid for gid in gids if gid in data["groups"]]
    if clean:
        data["accounts"][username] = clean
    else:
        data["accounts"].pop(username, None)
    save_groups(data)
    return {"ok": True, **groups_public()}


def load_users() -> dict:
    return _read_json(USERS, {})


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
        "groups": groups_of(name),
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
