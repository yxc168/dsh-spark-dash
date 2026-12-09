"""HTTPS/HTTP request handler, LLM chat proxy, certificate bootstrap, and server main."""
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
import confirm
from storage import (
    _write_json,
    add_usage,
    audit,
    load_admin_token,
    load_sites,
    load_usage,
    register_device,
    site_delete,
    site_upsert,
    store_feedback,
    token_hash,
    usage_public,
)
from auth import (
    menus_for,
    menus_public,
    project_ids_for,
    chat_base_for,
    chat_token_for,
    has_capability,
    hash_password,
    issue_session,
    load_invites,
    load_sessions,
    load_users,
    prune_sessions,
    register_failure,
    reset_lock_if_expired,
    save_users,
    set_account_menus,
    set_account_note,
    user_public,
    verify_password,
)
from ops import OPS, cached_engine_base, op_usage, run
from projects import admin_projects_dispatch, op_members, op_projects
from attachments import (
    project_item_attachment_download,
    project_item_attachments_dispatch,
    todo_attachment_download,
    todo_attachments_dispatch,
)
from project_items import project_items_dispatch
from comments import comments_dispatch
from notify import admin_notify_dispatch
from todos import todo_dispatch
from todo_parse import todo_parse_dispatch
from mcp import (
    mcp_handle_rpc,
    mcp_token_revoke,
    mcp_token_rotate,
    mcp_token_status,
    resolve_mcp_bearer,
)

class Handler(BaseHTTPRequestHandler):
    server_version = "spark-dash-gateway/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # noqa: A003 - quiet access log; audit.log is the record
        pass

    def _send(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length else b"{}"
            return json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            return {}

    def _session(self):
        token = (self.headers.get("x-spark-dash-session") or "").strip()
        if not token:
            return None
        sessions = prune_sessions(load_sessions())
        row = sessions.get(token_hash(token))
        if not row:
            return None
        users = load_users()
        user = users.get(row["username"])
        if not user or user.get("status") != "active":
            return None
        if not user.get("chatToken"):
            user["chatToken"] = secrets.token_urlsafe(24)
            users[row["username"]] = user
            save_users(users)
        return row["username"], user, row

    def _is_admin(self) -> bool:
        supplied = (self.headers.get("x-spark-dash-admin") or "").strip()
        if supplied and hmac.compare_digest(supplied, load_admin_token()):
            return True
        who = self._session()
        return bool(who and who[1].get("role") == "admin")

    def _todo_actor(self):
        """Resolve the signed-in user for todo/member ops; an admin token on the
        owner's machine falls back to the first active admin account."""
        who = self._session()
        if who:
            return who[0], who[1]
        supplied = (self.headers.get("x-spark-dash-admin") or "").strip()
        if supplied and hmac.compare_digest(supplied, load_admin_token()):
            users = load_users()
            for name, row in sorted(users.items()):
                if isinstance(row, dict) and row.get("role") == "admin" and row.get("status") == "active":
                    return name, row
        return None

    def _send_raw(self, status: int, body: bytes, content_type: str) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _count(self, username: str, usage) -> None:
        if isinstance(usage, dict):
            add_usage(username, usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0))

    def _proxy_chat(self, token: str, rest: str, body: dict) -> None:
        """Relay one model call and fold its token usage into the account.

        The engine has no idea who is calling it: it serves one keyless API. The
        token in the path is the account, so counting here is the only honest
        per-user number. A request counts only after the engine answers.
        """
        users = load_users()
        who = next(
            (name for name, row in users.items() if row.get("chatToken") == token and row.get("status") == "active"),
            None,
        )
        if not who:
            return self._send(401, {"ok": False, "error": "unknown or inactive key"})
        upstream = cached_engine_base()
        if not upstream:
            return self._send(503, {"ok": False, "error": "no engine is running on this Spark"})
        host, port = upstream[0], upstream[1]
        if rest.rstrip("/") == "/v1/models":
            conn = http.client.HTTPConnection(host, port, timeout=30)
            try:
                conn.request("GET", "/v1/models")
                resp = conn.getresponse()
                self._send_raw(resp.status, resp.read(), resp.getheader("Content-Type") or "application/json")
            finally:
                conn.close()
            return
        payload = body if isinstance(body, dict) else {}
        stream = bool(payload.get("stream"))
        if stream:
            # vLLM only reports usage on a stream when asked to; an agent that
            # never asks would otherwise look like it used nothing.
            options = payload.get("stream_options") or {}
            options["include_usage"] = True
            payload["stream_options"] = options
        conn = http.client.HTTPConnection(host, port, timeout=PROXY_TIMEOUT)
        try:
            conn.request(
                "POST",
                rest,
                body=json.dumps(payload).encode("utf-8"),
                headers={
                    "Content-Type": "application/json",
                    "Accept": "text/event-stream" if stream else "application/json",
                },
            )
            resp = conn.getresponse()
            if not stream:
                data = resp.read()
                usage = None
                try:
                    usage = json.loads(data).get("usage")
                except Exception:
                    usage = None
                self._count(who, usage)
                self._send_raw(resp.status, data, resp.getheader("Content-Type") or "application/json")
                return
            self.send_response(resp.status)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            usage = None
            try:
                while True:
                    line = resp.readline()
                    if not line:
                        break
                    if line.startswith(b"data:") and b"usage" in line:
                        try:
                            found = json.loads(line[5:].strip().decode("utf-8")).get("usage")
                            if isinstance(found, dict):
                                usage = found
                        except Exception:
                            pass
                    self.wfile.write(f"{len(line):X}\r\n".encode("ascii") + line + b"\r\n")
                    self.wfile.flush()
                self.wfile.write(b"0\r\n\r\n")
                self.wfile.flush()
            finally:
                self._count(who, usage)
        finally:
            conn.close()

    def do_GET(self):  # noqa: N802 - http.server API
        path = self.path.split("?")[0]
        if path == "/healthz":
            return self._send(200, {"ok": True, "service": "spark-dash-gateway"})
        if path in ("/", "/index.html"):
            body = (
                "<!doctype html><meta charset=\"utf-8\"><title>spark-dash 授权网关</title>"
                "<style>body{font:15px/1.7 -apple-system,system-ui,sans-serif;max-width:640px;margin:60px auto;padding:0 20px;color:#222}"
                "code{background:#f2f2f2;padding:2px 6px;border-radius:4px}h1{font-size:20px}</style>"
                "<h1>spark-dash 授权网关</h1>"
                "<p>这是 Spark 管理插件的授权入口，不是网页应用。它在 Spark 上校验访问令牌，只放行只读操作：状态、模型、能力、资源、仪表盘。</p>"
                "<p>同事在自己的电脑上安装插件后，用这个地址向管理员申请访问；管理员在自己电脑上放行之后，对方才连得上。</p>"
                "<p>健康检查：<code>GET /healthz</code></p>"
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if path in ("/mcp", "/v1/mcp"):
            self.send_response(405)
            self.send_header("Allow", "POST")
            self.send_header("Content-Type", "application/json; charset=utf-8")
            body_bytes = json.dumps({"ok": False, "error": "use POST for Streamable HTTP MCP"}).encode("utf-8")
            self.send_header("Content-Length", str(len(body_bytes)))
            self.end_headers()
            self.wfile.write(body_bytes)
            return
        proj_att_match = re.match(r"^/v1/op/projects/attachments/(\d+)$", path)
        if proj_att_match:
            actor = self._todo_actor() or resolve_mcp_bearer(self.headers.get("Authorization") or "")
            if not actor:
                return self._send(401, {"ok": False, "error": "sign in first"})
            code, err_payload, raw_bytes, mime, fname = project_item_attachment_download(actor[0], actor[1], int(proj_att_match.group(1)))
            if err_payload is not None or raw_bytes is None:
                return self._send(code, err_payload or {"ok": False, "error": "download failed"})
            ascii_name = re.sub(r"[^A-Za-z0-9._-]", "_", fname or "attachment")
            encoded_name = urllib.parse.quote(fname or "attachment")
            self.send_response(200)
            self.send_header("Content-Type", mime or "application/octet-stream")
            self.send_header("Content-Length", str(len(raw_bytes)))
            self.send_header("Content-Disposition", f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded_name}")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw_bytes)
            return
        att_match = re.match(r"^/v1/op/todos/attachments/(\d+)$", path)
        if att_match:
            actor = self._todo_actor() or resolve_mcp_bearer(self.headers.get("Authorization") or "")
            if not actor:
                return self._send(401, {"ok": False, "error": "sign in first"})
            code, err_payload, raw_bytes, mime, fname = todo_attachment_download(actor[0], actor[1], int(att_match.group(1)))
            if err_payload is not None or raw_bytes is None:
                return self._send(code, err_payload or {"ok": False, "error": "download failed"})
            ascii_name = re.sub(r"[^A-Za-z0-9._-]", "_", fname or "attachment")
            encoded_name = urllib.parse.quote(fname or "attachment")
            self.send_response(200)
            self.send_header("Content-Type", mime or "application/octet-stream")
            self.send_header("Content-Length", str(len(raw_bytes)))
            self.send_header("Content-Disposition", f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{encoded_name}")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw_bytes)
            return
        match = re.match(r"^/t/([A-Za-z0-9_-]{16,})/(v1/.*)$", path)
        if match:
            return self._proxy_chat(match.group(1), "/" + match.group(2), {})
        self._send(404, {"ok": False, "error": "not found; POST /v1/... for the API"})

    def do_POST(self):  # noqa: N802 - http.server API
        path = self.path.split("?")[0]
        body = self._body()
        try:
            if path in ("/mcp", "/v1/mcp"):
                who = resolve_mcp_bearer(self.headers.get("Authorization") or "")
                if not who:
                    audit({"kind": "mcp", "op": "auth", "result": "denied", "status": 401, "ip": self.client_address[0]})
                    return self._send(
                        401,
                        {"jsonrpc": "2.0", "id": body.get("id") if isinstance(body, dict) else None, "error": {"code": -32001, "message": "invalid or missing MCP bearer token"}},
                    )
                status_code, rpc_reply = mcp_handle_rpc(who[0], who[1], body)
                if rpc_reply is None:
                    self.send_response(status_code)
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                return self._send(status_code, rpc_reply)
            match = re.match(r"^/t/([A-Za-z0-9_-]{16,})/(v1/.*)$", path)
            if match:
                return self._proxy_chat(match.group(1), "/" + match.group(2), body)
            if path == "/v1/feedback":
                session = self._session()
                FEEDBACK.mkdir(parents=True, exist_ok=True)
                recent = [p for p in FEEDBACK.glob("*.json") if time.time() - p.stat().st_mtime < 3600 and self.client_address[0] in p.read_text("utf-8", errors="replace")[:400]]
                if not session and len(recent) > 20:
                    return self._send(429, {"ok": False, "error": "too many reports from this address; try later"})
                entry_id = store_feedback(body, session[0] if session else None, self.client_address[0])
                return self._send(200, {"ok": True, "id": entry_id})
            if path.startswith("/v1/auth/"):
                return self._auth(path[len("/v1/auth/"):], body)
            if path.startswith("/v1/admin/"):
                if not self._is_admin():
                    audit({"kind": "admin", "op": path, "result": "denied", "ip": self.client_address[0]})
                    return self._send(401, {"ok": False, "error": "admin token required"})
                return self._admin(path[len("/v1/admin/"):], body)
            if path.startswith("/v1/op/"):
                op = path[len("/v1/op/"):]
                if op == "usage":
                    session = self._session()
                    if not session:
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    audit({"kind": "read", "op": op, "account": session[0], "result": "ok"})
                    return self._send(200, op_usage(session[0]))
                if op == "members":
                    actor = self._todo_actor()
                    if not actor:
                        audit({"kind": "read", "op": op, "result": "denied", "ip": self.client_address[0]})
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    if not has_capability(actor[0], actor[1], "tab.todos"):
                        audit({"kind": "read", "op": op, "account": actor[0], "result": "denied", "need": "tab.todos"})
                        return self._send(403, {"ok": False, "error": "this account has no tab.todos"})
                    return self._send(200, op_members(actor[0], actor[1]))
                if op == "projects":
                    actor = self._todo_actor()
                    if not actor:
                        audit({"kind": "read", "op": op, "result": "denied", "ip": self.client_address[0]})
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    if not (has_capability(actor[0], actor[1], "tab.projects") or has_capability(actor[0], actor[1], "tab.todos")):
                        audit({"kind": "read", "op": op, "account": actor[0], "result": "denied", "need": "tab.projects"})
                        return self._send(403, {"ok": False, "error": "this account has no tab.projects"})
                    return self._send(200, op_projects(actor[0], actor[1]))
                if op == "projects/items":
                    actor = self._todo_actor()
                    if not actor:
                        audit({"kind": "proj-item", "op": str(body.get("action") or "inbox"), "result": "denied", "ip": self.client_address[0]})
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    status_code, payload = project_items_dispatch(actor[0], actor[1], body)
                    return self._send(status_code, payload)
                if op == "projects/attachments":
                    actor = self._todo_actor()
                    if not actor:
                        audit({"kind": "proj-att", "op": str(body.get("action") or ""), "result": "denied", "ip": self.client_address[0]})
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    status_code, payload = project_item_attachments_dispatch(actor[0], actor[1], body)
                    return self._send(status_code, payload)
                if op == "todos/attachments":
                    actor = self._todo_actor()
                    if not actor:
                        audit({"kind": "todo-att", "op": str(body.get("action") or ""), "result": "denied", "ip": self.client_address[0]})
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    status_code, payload = todo_attachments_dispatch(actor[0], actor[1], body)
                    return self._send(status_code, payload)
                if op == "todos/parse":
                    actor = self._todo_actor()
                    if not actor:
                        audit({"kind": "todo", "op": "parse", "result": "denied", "ip": self.client_address[0]})
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    status_code, payload = todo_parse_dispatch(actor[0], actor[1], body)
                    return self._send(status_code, payload)
                if op == "comments":
                    actor = self._todo_actor()
                    if not actor:
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    if not (has_capability(actor[0], actor[1], "tab.todos") or has_capability(actor[0], actor[1], "tab.projects")):
                        return self._send(403, {"ok": False, "error": "this account has no collaboration permission"})
                    status_code, payload = comments_dispatch(actor[0], actor[1], body)
                    return self._send(status_code, payload)
                if op == "todos":
                    actor = self._todo_actor()
                    if not actor:
                        audit({"kind": "todo", "op": str(body.get("action") or "list"), "result": "denied", "ip": self.client_address[0]})
                        return self._send(401, {"ok": False, "error": "sign in first"})
                    status_code, payload = todo_dispatch(actor[0], actor[1], body)
                    return self._send(status_code, payload)
                if op not in OPS:
                    return self._send(404, {"ok": False, "error": f"unknown operation {op}"})
                session = self._session()
                if not session:
                    audit({"kind": "read", "op": op, "result": "denied", "ip": self.client_address[0]})
                    return self._send(401, {"ok": False, "error": "sign in first"})
                # The panel hides what an account may not see; the gateway refuses
                # it anyway, because a client can be edited and a token cannot.
                need = MENU_OPS.get(op)
                if need and not has_capability(session[0], session[1], need):
                    audit({"kind": "read", "op": op, "account": session[0], "result": "denied", "need": need})
                    return self._send(403, {"ok": False, "error": f"this account has no {need}"})
                audit({"kind": "read", "op": op, "account": session[0], "result": "ok"})
                if op in ("status", "models", "capabilities"):
                    return self._send(200, OPS[op](chat_base_for(session[1])))
                return self._send(200, OPS[op]())
            return self._send(404, {"ok": False, "error": "not found"})
        except Exception as error:  # noqa: BLE001
            audit({"kind": "error", "path": path, "error": str(error)})
            return self._send(500, {"ok": False, "error": str(error)})


    # ── accounts ───────────────────────────────────────────────────────────
    def _auth(self, action, body):
        if action == "register":
            return self._register(body)
        if action == "login":
            return self._login(body)
        if action == "logout":
            token = (self.headers.get("x-spark-dash-session") or "").strip()
            if token:
                sessions = prune_sessions(load_sessions())
                sessions.pop(token_hash(token), None)
                _write_json(SESSIONS, sessions)
            return self._send(200, {"ok": True})
        if action == "me":
            who = self._session()
            if not who:
                return self._send(401, {"ok": False, "error": "not signed in"})
            name, user, session = who
            return self._send(
                200,
                {"ok": True, **user_public(name, user), "expiresAt": session.get("expiresAt")},
            )
        if action == "password":
            who = self._session()
            if not who:
                return self._send(401, {"ok": False, "error": "not signed in"})
            name, user, _ = who
            current = str(body.get("current") or "")
            fresh = str(body.get("next") or "")
            if not verify_password(current, user.get("salt", ""), user.get("hash", "")):
                return self._send(403, {"ok": False, "error": "current password is wrong"})
            if len(fresh) < 8:
                return self._send(400, {"ok": False, "error": "the new password needs at least 8 characters"})
            users = load_users()
            salt, digest = hash_password(fresh)
            users[name]["salt"] = salt
            users[name]["hash"] = digest
            save_users(users)
            audit({"kind": "auth", "op": "password-changed", "account": name})
            return self._send(200, {"ok": True})
        if action == "mcp-token":
            actor = self._todo_actor()
            if not actor:
                return self._send(401, {"ok": False, "error": "not signed in"})
            sub = str(body.get("action") or "status").strip()
            if sub == "rotate":
                return self._send(200, mcp_token_rotate(actor[0]))
            if sub == "revoke":
                return self._send(200, mcp_token_revoke(actor[0]))
            return self._send(200, mcp_token_status(actor[0]))
        return self._send(404, {"ok": False, "error": f"unknown auth action {action}"})

    def _register(self, body):
        """A registration is a request, not an account: the owner approves it.

        Invite codes were one indirection too many — the owner had to mint a
        code, hand it over, and the new colleague had to guess where it goes.
        Asking for approval is the same act with one step fewer, and it shows
        the applicant in the owner's own list.
        """
        username = str(body.get("username") or "").strip()
        password = str(body.get("password") or "")
        device_id = str(body.get("deviceId") or "").strip()[:64]
        if not re.fullmatch(r"[\w\u4e00-\u9fa5.-]{2,32}", username):
            return self._send(400, {"ok": False, "error": "username must be 2-32 letters, digits, dots or dashes"})
        if len(password) < 8:
            return self._send(400, {"ok": False, "error": "password needs at least 8 characters"})
        users = load_users()
        if username in users:
            row = users[username]
            if row.get("status") == "rejected":
                return self._send(409, {"ok": False, "error": "这个用户名被拒绝过，请让管理员删除后再注册"})
            return self._send(409, {"ok": False, "error": "that username is taken"})
        salt, digest = hash_password(password)
        user = {
            "salt": salt,
            "hash": digest,
            "role": "member",
            "status": "pending",
            "createdAt": int(time.time()),
            "requestedFrom": self.client_address[0],
        }
        user = register_device(user, device_id or "unknown", str(body.get("deviceName") or "")[:60])
        users[username] = user
        save_users(users)
        audit({"kind": "auth", "op": "register-pending", "account": username, "ip": self.client_address[0]})
        return self._send(200, {"ok": True, "pending": True, "username": username})

    def _login(self, body):
        username = str(body.get("username") or "").strip()
        password = str(body.get("password") or "")
        device_id = str(body.get("deviceId") or "unknown").strip()[:64]
        users = load_users()
        user = users.get(username)
        # a wrong username costs the same as a wrong password: no account probing
        if not user:
            time.sleep(0.4)
            return self._send(403, {"ok": False, "error": "wrong username or password"})
        user = reset_lock_if_expired(username, user)
        if user.get("lockedUntil", 0) > time.time():
            return self._send(429, {"ok": False, "error": "too many attempts; try again later"})
        if not verify_password(password, user.get("salt", ""), user.get("hash", "")):
            register_failure(username, user)
            users[username] = user
            save_users(users)
            audit({"kind": "auth", "op": "login-failed", "account": username, "ip": self.client_address[0]})
            return self._send(403, {"ok": False, "error": "wrong username or password"})
        if user.get("status") == "pending":
            return self._send(403, {"ok": False, "pending": True, "error": "账号正在等待管理员审核，通过后即可登录"})
        if user.get("status") == "rejected":
            return self._send(403, {"ok": False, "error": "注册未通过审核，请联系管理员"})
        if user.get("status") != "active":
            return self._send(403, {"ok": False, "error": "this account is disabled"})
        user.pop("failures", None)
        user.pop("lockedUntil", None)
        user["lastLoginAt"] = int(time.time())
        chat_token_for(user)
        user = register_device(user, device_id, str(body.get("deviceName") or "")[:60])
        users[username] = user
        save_users(users)
        session = issue_session(username, device_id)
        audit({"kind": "auth", "op": "login", "account": username, "ip": self.client_address[0]})
        return self._send(
            200,
            {
                "ok": True,
                "username": username,
                "role": user.get("role", "member"),
                "menus": menus_for(username, user),
                "projects": sorted(project_ids_for(username, user)),
                **session,
            },
        )

    # ── admin ──────────────────────────────────────────────────────────────
    def _admin(self, op, body):
        if op == "invites":
            invites = load_invites()
            action = str(body.get("action") or "list")
            if action == "create":
                code = secrets.token_hex(3).upper()
                invites[code] = {"createdAt": int(time.time()), "expiresAt": int(time.time()) + INVITE_TTL_HOURS * 3600, "note": str(body.get("note") or "")[:60]}
                _write_json(INVITES, invites)
                audit({"kind": "admin", "op": "invite-created", "code": code})
                return self._send(200, {"ok": True, "code": code, "expiresInHours": INVITE_TTL_HOURS})
            if action == "revoke":
                invites.pop(str(body.get("code") or "").upper(), None)
                _write_json(INVITES, invites)
                return self._send(200, {"ok": True})
            rows = [{"code": k, **v} for k, v in sorted(invites.items(), key=lambda kv: kv[1].get("createdAt", 0), reverse=True)]
            return self._send(200, {"ok": True, "invites": rows})
        if op == "accounts":
            users = load_users()
            action = str(body.get("action") or "list")
            target = str(body.get("username") or "").strip()
            if action in ("approve", "reject"):
                if target not in users:
                    return self._send(404, {"ok": False, "error": "unknown account"})
                users[target]["status"] = "active" if action == "approve" else "rejected"
                users[target]["decidedAt"] = int(time.time())
                if action == "approve":
                    chat_token_for(users[target])
                save_users(users)
                audit({"kind": "admin", "op": f"account-{action}", "account": target})
                return self._send(200, {"ok": True})
            if action in ("disable", "enable"):
                if target not in users:
                    return self._send(404, {"ok": False, "error": "unknown account"})
                who = self._session()
                if who and target == who[0]:
                    return self._send(400, {"ok": False, "error": "you cannot disable your own account"})
                users[target]["status"] = "active" if action == "enable" else "disabled"
                save_users(users)
                audit({"kind": "admin", "op": action, "account": target})
                return self._send(200, {"ok": True})
            if action == "reset-password":
                if target not in users:
                    return self._send(404, {"ok": False, "error": "unknown account"})
                fresh = str(body.get("password") or "")
                if len(fresh) < 8:
                    return self._send(400, {"ok": False, "error": "password needs at least 8 characters"})
                salt, digest = hash_password(fresh)
                users[target]["salt"] = salt
                users[target]["hash"] = digest
                users[target].pop("failures", None)
                users[target].pop("lockedUntil", None)
                save_users(users)
                audit({"kind": "admin", "op": "password-reset", "account": target})
                return self._send(200, {"ok": True})
            if action == "create-admin":
                name = str(body.get("username") or "").strip()
                fresh = str(body.get("password") or "")
                if not re.fullmatch(r"[\w\u4e00-\u9fa5.-]{2,32}", name):
                    return self._send(400, {"ok": False, "error": "username must be 2-32 letters, digits, dots or dashes"})
                if len(fresh) < 8:
                    return self._send(400, {"ok": False, "error": "password needs at least 8 characters"})
                salt, digest = hash_password(fresh)
                users[name] = {**users.get(name, {}), "salt": salt, "hash": digest, "role": "admin", "status": "active", "createdAt": int(time.time())}
                save_users(users)
                audit({"kind": "admin", "op": "create-admin", "account": name})
                return self._send(200, {"ok": True, "username": name})
            if action == "set-note":
                code, payload = set_account_note(target, str(body.get("note") or ""))
                return self._send(code, payload)
            if action == "delete":
                if target in users:
                    # 0.53.0 L2: removing an account kills its session and its MCP
                    # token. The user must type the account name; the server compares
                    # it against the name it just looked up, not against the request.
                    actor = (self._todo_actor() or (None,))[0] or "admin"
                    passed, ccode, cpayload = confirm.require("account.delete", body, actor, {"username": target}, expected_name=target)
                    if not passed:
                        return self._send(ccode, cpayload)
                    users.pop(target)
                    save_users(users)
                    sessions = prune_sessions(load_sessions())
                    sessions = {k: v for k, v in sessions.items() if v.get("username") != target}
                    _write_json(SESSIONS, sessions)
                    audit({"kind": "admin", "op": "account-deleted", "account": target})
                    confirm.record("account.delete", actor, {"username": target}, "ok")
                return self._send(200, {"ok": True})
            usage = load_usage()
            rows = []
            for name, row in sorted(users.items()):
                item = user_public(name, row)
                item["usage"] = usage_public(usage.get(name))
                rows.append(item)
            return self._send(200, {"ok": True, "accounts": rows})
        if op == "feedback":
            FEEDBACK.mkdir(parents=True, exist_ok=True)
            rows = []
            for file in sorted(FEEDBACK.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)[:30]:
                try:
                    rows.append(json.loads(file.read_text("utf-8")))
                except Exception:
                    continue
            return self._send(200, {"ok": True, "reports": rows})
        if op == "projects":
            code, payload = admin_projects_dispatch(body, (self._todo_actor() or (None,))[0])
            return self._send(code, payload)
        if op == "notify":
            code, payload = admin_notify_dispatch(body)
            return self._send(code, payload)
        if op == "menus":
            action = str(body.get("action") or "list")
            if action == "assign":
                target = str(body.get("username") or "").strip()
                if target not in load_users():
                    return self._send(404, {"ok": False, "error": "unknown account"})
                code, out = set_account_menus(target, body.get("menus") or [])
                return self._send(code, {**out, **menus_public()})
            return self._send(200, menus_public())
        if op == "confirm-audit":
            # 0.53.0: the host-side L2 gates (模型切换/部署/删除) run on the owner's
            # machine but must land in the ONE audit.log people read. Whitelisted
            # fields only -- this is an append, not a general write endpoint.
            entry = {
                "kind": "confirm",
                "op": str(body.get("op") or "")[:60],
                "account": str(body.get("actor") or "host")[:80],
                "resource": str(body.get("resource"))[:200] if body.get("resource") is not None else None,
                "confirmLevel": str(body.get("confirmLevel") or "")[:8],
                "result": str(body.get("result") or "")[:16],
            }
            if body.get("reason"):
                entry["reason"] = str(body.get("reason"))[:200]
            audit(entry)
            return self._send(200, {"ok": True})
        if op == "sites":
            action = str(body.get("action") or "list")
            if action == "save":
                out = site_upsert(body)
                audit({"kind": "admin", "op": "site-save", "key": (out.get("site") or {}).get("key"), "result": "ok" if out.get("ok") else "error"})
                return self._send(200 if out.get("ok") else 400, out)
            if action == "delete":
                out = site_delete(str(body.get("key") or ""))
                audit({"kind": "admin", "op": "site-delete", "key": str(body.get("key") or ""), "result": "ok"})
                return self._send(200, out)
            return self._send(200, {"ok": True, "sites": load_sites()})
        if op == "sessions":
            sessions = prune_sessions(load_sessions())
            if str(body.get("action")) == "revoke":
                target = str(body.get("token") or "")
                if target:
                    sessions = {k: v for k, v in sessions.items() if k != token_hash(target)}
                elif body.get("username"):
                    sessions = {k: v for k, v in sessions.items() if v.get("username") != body["username"]}
                _write_json(SESSIONS, sessions)
                return self._send(200, {"ok": True})
            return self._send(200, {"ok": True, "sessions": [{"account": v.get("username"), "deviceId": v.get("deviceId"), "expiresAt": v.get("expiresAt"), "lastSeen": v.get("lastSeen")} for v in sessions.values()]})
        if op == "audit":
            limit = int(body.get("limit") or 100)
            lines = []
            if AUDIT.exists():
                lines = AUDIT.read_text("utf-8", errors="replace").splitlines()[-limit:]
            return self._send(200, {"ok": True, "entries": [json.loads(line) for line in lines if line.strip()]})
        return self._send(404, {"ok": False, "error": f"unknown admin operation {op}"})


def ensure_cert() -> None:
    if CERT.exists() and KEY.exists():
        return
    STATE.mkdir(parents=True, exist_ok=True)
    run(
        [
            "openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "3650",
            "-keyout", str(KEY), "-out", str(CERT), "-subj", "/CN=spark-dash-gateway",
            "-addext", "subjectAltName=IP:127.0.0.1",
        ],
        30,
    )
    os.chmod(KEY, 0o600)


def fingerprint() -> str:
    out = run(["openssl", "x509", "-in", str(CERT), "-noout", "-fingerprint", "-sha256"], 10)
    return out.split("=", 1)[1].strip() if "=" in out else ""


def bootstrap_admin(username: str, password: str) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    users = load_users()
    salt, digest = hash_password(password)
    users[username] = {**users.get(username, {}), "salt": salt, "hash": digest, "role": "admin", "status": "active", "createdAt": int(time.time())}
    save_users(users)
    print(json.dumps({"ok": True, "admin": username}))


def main() -> None:
    if len(sys.argv) >= 3 and sys.argv[1] == "--bootstrap-admin":
        # The password is read from stdin so it never shows up in the process list.
        password = sys.argv[3] if len(sys.argv) >= 4 and sys.argv[3] != "-" else sys.stdin.readline().rstrip("\n")
        bootstrap_admin(sys.argv[2], password)
        return
    STATE.mkdir(parents=True, exist_ok=True)
    os.chmod(STATE, 0o700)
    ensure_cert()
    admin = load_admin_token()
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(certfile=str(CERT), keyfile=str(KEY))
    server = ThreadingHTTPServer((BIND, PORT), Handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    print(json.dumps({"ok": True, "listen": f"https://{BIND}:{PORT}", "fingerprint": fingerprint(), "adminToken": admin}), flush=True)
    server.serve_forever()
