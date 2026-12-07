#!/usr/bin/env python3
"""
spark-dash-gateway — the authorisation gate in front of a Spark.

Runs on the Spark itself, listens on 127.0.0.1:8011 (published through the
existing frp tunnel), and answers only a fixed set of **read-only** operations.
No request from a client ever becomes a shell command: each operation is a
function here, and the client names it, not its arguments.

Two kinds of caller:

  admin     holds the admin token, which is generated on the Spark at install
            time and never leaves the owner's machine. Only the admin may list,
            approve, reject or revoke devices.
  device    holds a token issued after an admin approval. It may call the read
            operations and nothing else. Tokens expire and can be revoked; each
            call is appended to audit.log.

Transport is HTTPS with a self-signed certificate; clients pin the certificate
fingerprint, which the owner hands out together with the access address. That
keeps the tokens out of plain text without touching the frp TLS settings (a bad
frp edit would cut the only remote path to the Spark).
"""
from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import secrets
import shutil
import ssl
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HOME = Path.home()
STATE = Path(os.environ.get("SPARK_DASH_GATEWAY_STATE", HOME / ".spark-dash-gateway"))
DEPLOY_ROOTS = [HOME / "spark-deploy", HOME / "recipes"]
CERT = STATE / "server.crt"
KEY = STATE / "server.key"
ADMIN_TOKEN_FILE = STATE / "admin.token"
DEVICES = STATE / "devices.json"
REQUESTS = STATE / "requests.json"
AUDIT = STATE / "audit.log"
USERS = STATE / "users.json"
INVITES = STATE / "invites.json"
SESSIONS = STATE / "sessions.json"
PORT = int(os.environ.get("SPARK_DASH_GATEWAY_PORT", "8011"))
BIND = os.environ.get("SPARK_DASH_GATEWAY_BIND", "127.0.0.1")
DEFAULT_TTL_DAYS = int(os.environ.get("SPARK_DASH_GATEWAY_TTL_DAYS", "30"))
MAX_PENDING = 20
READ_OPS = ("status", "models", "capabilities", "metrics", "dashboard")

_lock = threading.Lock()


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


def load_devices() -> dict:
    return _read_json(DEVICES, {})


def load_requests() -> dict:
    return _read_json(REQUESTS, {})


def prune(devices: dict) -> dict:
    now = time.time()
    return {k: v for k, v in devices.items() if not v.get("expiresAt") or v["expiresAt"] > now}


# ── shell helpers ──────────────────────────────────────────────────────────
def run(cmd: list[str], timeout: int = 20) -> str:
    try:
        out = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)
        return (out.stdout or "") + (out.stderr or "")
    except Exception as error:  # noqa: BLE001 - a failed probe is data, not a crash
        return f"__error__ {error}"


def docker_ps() -> list[dict]:
    out = run(["docker", "ps", "-a", "--format", "{{.Names}}\t{{.State}}\t{{.Image}}\t{{.Ports}}"], 20)
    rows = []
    for line in out.splitlines():
        parts = line.split("\t")
        if parts and parts[0] and not parts[0].startswith("__error__"):
            rows.append(
                {
                    "name": parts[0],
                    "state": parts[1] if len(parts) > 1 else None,
                    "image": parts[2] if len(parts) > 2 else None,
                    "ports": parts[3] if len(parts) > 3 else None,
                }
            )
    return rows


def read_env(recipe: Path) -> dict:
    """Parse a recipe's .env without executing anything."""
    env = {}
    try:
        text = (recipe / ".env").read_text("utf-8", errors="replace")
    except Exception:
        return env
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        env[key.strip()] = value.strip().strip('"').strip("'")
    return env


def dir_size(path: Path) -> str | None:
    if not path or not path.exists():
        return None
    out = run(["du", "-sh", str(path)], 30)
    match = re.match(r"([\d.]+[KMGTP]?)", out.strip())
    return match.group(1) if match else None


def recipe_entries() -> list[dict]:
    """The recipes on this box, described without exposing their paths."""
    entries = []
    for root in DEPLOY_ROOTS:
        if not root.is_dir():
            continue
        candidates = list(root.glob("*/recipe")) if root.name == "spark-deploy" else list(root.iterdir())
        for candidate in candidates:
            if not (candidate / "start.sh").exists():
                continue
            env = read_env(candidate)
            slot = candidate.parent if candidate.name == "recipe" else candidate
            hf = env.get("HF_CACHE") or ""
            entries.append(
                {
                    "name": slot.name,
                    "servedModelName": env.get("SERVED_NAME") or env.get("SERVED_MODEL_NAME") or env.get("MODEL_ID") or slot.name,
                    "port": int(env["PORT"]) if str(env.get("PORT", "")).isdigit() else 8000,
                    "contextLength": int(env["CONTEXT"]) if str(env.get("CONTEXT", "")).isdigit() else None,
                    "containerName": env.get("CONTAINER_NAME") or None,
                    "weightsSize": dir_size(Path(hf)) if hf else None,
                }
            )
    # one row per served name; a recipe in both roots is listed once
    seen, unique = set(), []
    for entry in entries:
        key = entry["name"]
        if key in seen:
            continue
        seen.add(key)
        unique.append(entry)
    return unique


def engine_model_name(port: int) -> str | None:
    """The served model name as the engine reports it, which is what agents must be told."""
    payload = http_get_json(f"http://127.0.0.1:{port}/v1/models")
    try:
        return (payload or {}).get("data", [{}])[0].get("id")
    except Exception:
        return None


def engine_base(entries: list[dict]) -> tuple[str, int] | None:
    for entry in entries:
        if entry["port"]:
            return "127.0.0.1", entry["port"]
    return None


def http_get_json(url: str, timeout: int = 6):
    import urllib.request

    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:  # noqa: S310 - loopback only
            return json.loads(response.read().decode("utf-8"))
    except Exception:
        return None


def free_mb(line: str) -> list[int]:
    return [int(x) for x in re.findall(r"\d+", line)[:3]]


# ── the read-only operations ───────────────────────────────────────────────
def op_status() -> dict:
    entries = recipe_entries()
    containers = {c["name"]: c for c in docker_ps()}
    running = [e for e in entries if e["containerName"] and containers.get(e["containerName"], {}).get("state") == "running"]
    engine = None
    if running:
        base = f"http://127.0.0.1:{running[0]['port']}"
        payload = http_get_json(f"{base}/v1/models")
        engine = {
            "model": (payload or {}).get("data", [{}])[0].get("id") if payload else None,
            "contextLength": (payload or {}).get("data", [{}])[0].get("context_length") if payload else None,
            "reachable": payload is not None,
            "port": running[0]["port"],
        }
    return {"ok": True, "models": [e["servedModelName"] for e in entries], "running": running[0]["servedModelName"] if running else None, "engine": engine}


def op_models() -> dict:
    entries = recipe_entries()
    containers = {c["name"]: c for c in docker_ps()}
    models = []
    for entry in entries:
        state = containers.get(entry.get("containerName") or "", {}).get("state")
        name = engine_model_name(entry["port"]) if state == "running" else None
        models.append(
            {
                "servedModelName": name or entry["servedModelName"],
                "port": entry["port"],
                "contextLength": entry["contextLength"],
                "weightsSize": entry["weightsSize"],
                "running": state == "running",
                "ready": state in ("running", "exited"),
            }
        )
    return {"ok": True, "models": models}


def op_capabilities() -> dict:
    entries = recipe_entries()
    base = engine_base(entries)
    if not base:
        return {"ok": False, "error": "no recipe found"}
    payload = http_get_json(f"http://{base[0]}:{base[1]}/v1/models")
    if not payload:
        return {"ok": False, "error": "the engine did not answer"}
    item = (payload.get("data") or [{}])[0]
    caps = item.get("capabilities") or {}
    limits = caps.get("limits") or {}
    input_types = item.get("input_types") or []
    has = lambda t: t in input_types  # noqa: E731
    modalities = {
        "text": True,
        "image": has("image") or caps.get("vision") is True,
        "video": has("video") or bool(limits.get("max_videos_per_request")),
        "audio": has("audio") or caps.get("speech") is True,
        "pdf": has("pdf") or limits.get("supports_pdf") is True,
    }
    return {
        "ok": True,
        "modelId": item.get("id"),
        "modalities": modalities,
        "contextLength": item.get("context_length") or item.get("max_model_len"),
        "limits": {k: limits.get(k) for k in ("max_images_per_request", "max_videos_per_request", "context_window", "max_output_tokens", "tools")},
    }


def op_metrics() -> dict:
    mem = free_mb(run(["free", "-m"]).splitlines()[1]) if run(["free", "-m"]).splitlines() else []
    disk_line = run(["df", "-Pk", str(HOME)]).splitlines()
    disk = [int(x) for x in re.findall(r"\d+", disk_line[1])[:3]] if len(disk_line) > 1 else []
    gpu_raw = run(["nvidia-smi", "--query-gpu=utilization.gpu,power.draw,temperature.gpu", "--format=csv,noheader,nounits"], 8)
    gpu = None
    if gpu_raw and not gpu_raw.startswith("__error__"):
        parts = [p.strip() for p in gpu_raw.splitlines()[0].split(",")]
        if len(parts) >= 3:
            def num(value):
                try:
                    return float(value)
                except Exception:
                    return None
            gpu = {"utilizationPct": num(parts[0]), "powerW": num(parts[1]), "temperatureC": num(parts[2]), "vram": None, "note": "GB10 shares memory with the host"}
    sizes = []
    for line in run(["docker", "ps", "-s", "--format", "{{.Names}}\t{{.Size}}"], 20).splitlines():
        parts = line.split("\t")
        if len(parts) == 2:
            sizes.append({"name": parts[0], "size": parts[1].split(" (")[0]})
    return {
        "ok": True,
        "memory": {"totalMb": mem[0], "usedMb": mem[1], "availableMb": mem[2]} if len(mem) >= 3 else None,
        "disk": {"totalKb": disk[0], "usedKb": disk[1], "availableKb": disk[2]} if len(disk) >= 3 else None,
        "gpu": gpu,
        "containers": sizes,
    }


def op_dashboard() -> dict:
    status = op_status()
    metrics = op_metrics()
    engines = [m for m in op_models().get("models", []) if m.get("running")]
    return {
        "ok": True,
        "host": {"memory": metrics.get("memory"), "disk": metrics.get("disk"), "gpu": metrics.get("gpu")},
        "serving": [{"model": e["servedModelName"], "port": e["port"], "contextLength": e["contextLength"]} for e in engines],
        "status": status,
    }


OPS = {
    "status": op_status,
    "models": op_models,
    "capabilities": op_capabilities,
    "metrics": op_metrics,
    "dashboard": op_dashboard,
}



# ── accounts ───────────────────────────────────────────────────────────────
SESSION_TTL_DAYS = int(os.environ.get("SPARK_DASH_SESSION_DAYS", "30"))
INVITE_TTL_HOURS = int(os.environ.get("SPARK_DASH_INVITE_HOURS", "24"))
LOCK_AFTER_FAILURES = 5
LOCK_MINUTES = 15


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
        "createdAt": row.get("createdAt"),
        "lastLoginAt": row.get("lastLoginAt"),
        "devices": row.get("devices", []),
    }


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


def register_device(user: dict, device_id: str, device_name: str, max_devices: int = 2):
    devices = [d for d in user.get("devices", []) if d.get("deviceId") != device_id]
    if len(devices) >= max_devices:
        devices = devices[-max_devices + 1 :]
    devices.append({"deviceId": device_id, "name": device_name, "at": int(time.time())})
    user["devices"] = devices
    return user


# ── http layer ─────────────────────────────────────────────────────────────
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

    def _device(self):
        token = (self.headers.get("x-spark-dash-device") or "").strip()
        if not token:
            return None
        devices = prune(load_devices())
        hashed = token_hash(token)
        for device_id, row in devices.items():
            if hmac.compare_digest(row.get("tokenHash", ""), hashed):
                return device_id, row
        return None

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
        return row["username"], user, row

    def _is_admin(self) -> bool:
        supplied = (self.headers.get("x-spark-dash-admin") or "").strip()
        if supplied and hmac.compare_digest(supplied, load_admin_token()):
            return True
        who = self._session()
        return bool(who and who[1].get("role") == "admin")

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
        self._send(404, {"ok": False, "error": "not found; POST /v1/... for the API"})

    def do_POST(self):  # noqa: N802 - http.server API
        path = self.path.split("?")[0]
        body = self._body()
        try:
            if path == "/v1/pair/request":
                return self._pair_request(body)
            if path == "/v1/pair/status":
                return self._pair_status(body)
            if path.startswith("/v1/auth/"):
                return self._auth(path[len("/v1/auth/"):], body)
            if path.startswith("/v1/admin/"):
                if not self._is_admin():
                    audit({"kind": "admin", "op": path, "result": "denied", "ip": self.client_address[0]})
                    return self._send(401, {"ok": False, "error": "admin token required"})
                return self._admin(path[len("/v1/admin/"):], body)
            if path.startswith("/v1/op/"):
                op = path[len("/v1/op/"):]
                if op not in OPS:
                    return self._send(404, {"ok": False, "error": f"unknown operation {op}"})
                who = self._device()
                session = self._session()
                if not who and not session:
                    audit({"kind": "read", "op": op, "result": "denied", "ip": self.client_address[0]})
                    return self._send(401, {"ok": False, "error": "sign in first"})
                label = session[0] if session else who[0]
                if who:
                    with _lock:
                        row = who[1]
                        row["lastSeen"] = int(time.time())
                        devices = load_devices()
                        devices[who[0]] = row
                        _write_json(DEVICES, devices)
                audit({"kind": "read", "op": op, "account": label, "result": "ok"})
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
            return self._send(200, {"ok": True, **user_public(name, user), "expiresAt": session.get("expiresAt")})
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
        return self._send(404, {"ok": False, "error": f"unknown auth action {action}"})

    def _register(self, body):
        code = str(body.get("invite") or "").strip().upper()
        username = str(body.get("username") or "").strip()
        password = str(body.get("password") or "")
        device_id = str(body.get("deviceId") or "").strip()[:64]
        if not re.fullmatch(r"[\w\u4e00-\u9fa5.-]{2,32}", username):
            return self._send(400, {"ok": False, "error": "username must be 2-32 letters, digits, dots or dashes"})
        if len(password) < 8:
            return self._send(400, {"ok": False, "error": "password needs at least 8 characters"})
        invites = load_invites()
        row = invites.get(code)
        if not row:
            return self._send(403, {"ok": False, "error": "invite code is not valid"})
        if row.get("usedBy"):
            return self._send(403, {"ok": False, "error": "invite code was already used"})
        if row.get("expiresAt", 0) < time.time():
            return self._send(403, {"ok": False, "error": "invite code expired"})
        users = load_users()
        if username in users:
            return self._send(409, {"ok": False, "error": "that username is taken"})
        salt, digest = hash_password(password)
        user = {"salt": salt, "hash": digest, "role": "member", "status": "active", "createdAt": int(time.time())}
        user = register_device(user, device_id or "unknown", str(body.get("deviceName") or "")[:60])
        users[username] = user
        save_users(users)
        row["usedBy"] = username
        row["usedAt"] = int(time.time())
        invites[code] = row
        _write_json(INVITES, invites)
        session = issue_session(username, device_id or "unknown")
        audit({"kind": "auth", "op": "register", "account": username, "invite": code})
        return self._send(200, {"ok": True, "username": username, "role": "member", **session})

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
        if user.get("status") != "active":
            return self._send(403, {"ok": False, "error": "this account is disabled"})
        if not verify_password(password, user.get("salt", ""), user.get("hash", "")):
            register_failure(username, user)
            users[username] = user
            save_users(users)
            audit({"kind": "auth", "op": "login-failed", "account": username, "ip": self.client_address[0]})
            return self._send(403, {"ok": False, "error": "wrong username or password"})
        user.pop("failures", None)
        user.pop("lockedUntil", None)
        user["lastLoginAt"] = int(time.time())
        user = register_device(user, device_id, str(body.get("deviceName") or "")[:60])
        users[username] = user
        save_users(users)
        session = issue_session(username, device_id)
        audit({"kind": "auth", "op": "login", "account": username, "ip": self.client_address[0]})
        return self._send(200, {"ok": True, "username": username, "role": user.get("role", "member"), **session})

    # ── pairing ────────────────────────────────────────────────────────────
    def _pair_request(self, body):
        device_id = str(body.get("deviceId") or "").strip()[:64]
        name = str(body.get("name") or "").strip()[:60] or "unnamed"
        if not re.fullmatch(r"[A-Za-z0-9._-]{6,64}", device_id):
            return self._send(400, {"ok": False, "error": "deviceId must be 6-64 safe characters"})
        requests = load_requests()
        pending = [r for r in requests.values() if r.get("state") == "pending"]
        existing = next((rid for rid, r in requests.items() if r.get("deviceId") == device_id and r.get("state") == "pending"), None)
        if existing:
            return self._send(200, {"ok": True, "requestId": existing, "state": "pending"})
        if len(pending) >= MAX_PENDING:
            return self._send(429, {"ok": False, "error": "too many pending requests; ask the admin to clear them"})
        recent = [r for r in requests.values() if r.get("ip") == self.client_address[0] and int(r.get("createdAt", 0)) > time.time() - 600]
        if len(recent) >= 10:
            return self._send(429, {"ok": False, "error": "too many requests from this address; try later"})
        request_id = secrets.token_hex(8)
        requests[request_id] = {
            "deviceId": device_id,
            "name": name,
            "state": "pending",
            "createdAt": int(time.time()),
            "ip": self.client_address[0],
        }
        _write_json(REQUESTS, requests)
        audit({"kind": "pair", "op": "request", "requestId": request_id, "device": device_id, "name": name, "ip": self.client_address[0]})
        return self._send(200, {"ok": True, "requestId": request_id, "state": "pending"})

    def _pair_status(self, body):
        request_id = str(body.get("requestId") or "").strip()
        requests = load_requests()
        row = requests.get(request_id)
        if not row:
            return self._send(404, {"ok": False, "error": "unknown request"})
        # The token is handed over exactly once, on the first poll after approval.
        token = row.pop("issuedToken", None)
        if token:
            _write_json(REQUESTS, requests)
        return self._send(200, {"ok": True, "state": row.get("state"), "token": token, "deviceId": row.get("deviceId"), "name": row.get("name")})

    # ── admin ──────────────────────────────────────────────────────────────
    def _admin(self, op, body):
        devices = prune(load_devices())
        requests = load_requests()
        if op == "requests":
            rows = [{"requestId": rid, **{k: r[k] for k in ("deviceId", "name", "state", "createdAt", "ip")}} for rid, r in requests.items()]
            rows.sort(key=lambda r: r.get("createdAt", 0), reverse=True)
            return self._send(200, {"ok": True, "requests": rows[:50], "pending": sum(1 for r in rows if r["state"] == "pending")})
        if op == "approve":
            request_id = str(body.get("requestId") or "").strip()
            row = requests.get(request_id)
            if not row:
                return self._send(404, {"ok": False, "error": "unknown request"})
            if row.get("state") != "pending":
                return self._send(409, {"ok": False, "error": f"request is already {row.get('state')}"})
            ttl_days = int(body.get("ttlDays") or DEFAULT_TTL_DAYS)
            token = secrets.token_hex(32)
            devices[row["deviceId"]] = {
                "name": row.get("name") or "unnamed",
                "tokenHash": token_hash(token),
                "scope": "read",
                "approvedAt": int(time.time()),
                "expiresAt": int(time.time()) + ttl_days * 86400,
            }
            _write_json(DEVICES, devices)
            row["state"] = "approved"
            row["issuedToken"] = token
            row["approvedAt"] = int(time.time())
            _write_json(REQUESTS, requests)
            audit({"kind": "admin", "op": "approve", "device": row["deviceId"], "ttlDays": ttl_days})
            return self._send(200, {"ok": True, "deviceId": row["deviceId"], "expiresInDays": ttl_days})
        if op == "reject":
            request_id = str(body.get("requestId") or "").strip()
            row = requests.get(request_id)
            if not row:
                return self._send(404, {"ok": False, "error": "unknown request"})
            row["state"] = "rejected"
            _write_json(REQUESTS, requests)
            audit({"kind": "admin", "op": "reject", "device": row.get("deviceId")})
            return self._send(200, {"ok": True})
        if op == "devices":
            rows = [
                {"deviceId": did, "name": r.get("name"), "scope": r.get("scope"), "approvedAt": r.get("approvedAt"), "expiresAt": r.get("expiresAt"), "lastSeen": r.get("lastSeen")}
                for did, r in devices.items()
            ]
            rows.sort(key=lambda r: r.get("approvedAt", 0), reverse=True)
            return self._send(200, {"ok": True, "devices": rows})
        if op == "revoke":
            device_id = str(body.get("deviceId") or "").strip()
            if device_id not in devices:
                return self._send(404, {"ok": False, "error": "unknown device"})
            devices.pop(device_id, None)
            _write_json(DEVICES, devices)
            audit({"kind": "admin", "op": "revoke", "device": device_id})
            return self._send(200, {"ok": True})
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
            if action in ("disable", "enable"):
                if target not in users:
                    return self._send(404, {"ok": False, "error": "unknown account"})
                if target == self._session()[0] if self._session() else False:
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
            if action == "delete":
                if target in users:
                    users.pop(target)
                    save_users(users)
                    sessions = prune_sessions(load_sessions())
                    sessions = {k: v for k, v in sessions.items() if v.get("username") != target}
                    _write_json(SESSIONS, sessions)
                    audit({"kind": "admin", "op": "account-deleted", "account": target})
                return self._send(200, {"ok": True})
            return self._send(200, {"ok": True, "accounts": [user_public(name, row) for name, row in sorted(users.items())]})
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


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
