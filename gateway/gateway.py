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
  member    an account created by asking the owner for approval. It may call
            the read operations and nothing else; each call is appended to
            audit.log. It also gets a private chat URL (`/t/<token>/v1`), and
            everything the engine serves through that URL is counted per
            account — the only way token use can be attributed to one person.

Transport is HTTPS with a self-signed certificate; clients pin the certificate
fingerprint, which the owner hands out together with the access address. That
keeps the tokens out of plain text without touching the frp TLS settings (a bad
frp edit would cut the only remote path to the Spark).
"""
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

HOME = Path.home()
STATE = Path(os.environ.get("SPARK_DASH_GATEWAY_STATE", HOME / ".spark-dash-gateway"))
DEPLOY_ROOTS = [HOME / "spark-deploy", HOME / "recipes"]
CERT = STATE / "server.crt"
KEY = STATE / "server.key"
ADMIN_TOKEN_FILE = STATE / "admin.token"
AUDIT = STATE / "audit.log"
FEEDBACK = STATE / "feedback"
USERS = STATE / "users.json"
INVITES = STATE / "invites.json"
SESSIONS = STATE / "sessions.json"
MCP_TOKENS = STATE / "mcp_tokens.json"
MCP_TOKEN_LOCK = threading.Lock()
MCP_PROTOCOL_VERSION = "2025-03-26"
MCP_SERVER_VERSION = "0.44.0"
TODO_REPLY_MAX = 8000
TODO_SUMMARY_MAX = 1000
TODO_SYNCED_REF_MAX = 120
ATTACHMENTS_DIR = STATE / "attachments"
ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024
ATTACHMENT_MAX_PER_TODO = 10
TEXT_ATTACHMENT_EXTS = {".txt", ".md", ".csv", ".tsv", ".json", ".log", ".yml", ".yaml", ".xml"}
PORT = int(os.environ.get("SPARK_DASH_GATEWAY_PORT", "8011"))
BIND = os.environ.get("SPARK_DASH_GATEWAY_BIND", "127.0.0.1")
DEFAULT_TTL_DAYS = int(os.environ.get("SPARK_DASH_GATEWAY_TTL_DAYS", "30"))
# The chat API an agent must be pointed at. This is deliberately NOT the gateway
# URL: the gateway serves /v1/op and /v1/auth, not /v1/chat/completions, so an
# agent configured with it would look written and never appear in its model list.
CHAT_BASE_URL = os.environ.get("SPARK_DASH_CHAT_BASE_URL", "http://139.196.44.160:8081/v1")
# A member's agents talk through this gateway, not the engine directly: the token
# in the path is what makes "who spent these tokens" answerable. The public base
# must be the address the agents can actually reach.
PUBLIC_CHAT_BASE = os.environ.get("SPARK_DASH_PUBLIC_CHAT_BASE", "https://ai.cangjiyuncang.cn/spark-dash-gateway")
SITES = STATE / "sites.json"
GROUPS = STATE / "groups.json"
TODOS_DB = STATE / "todos.db"
TODOS_LOCK = threading.Lock()
TODO_PRIORITIES = ("high", "normal", "low")
TODO_STATUSES = ("open", "in_progress", "done")
TODO_PRIORITY_RANK = {"high": 0, "normal": 1, "low": 2}
# The two warehouses the panel shipped with; seeded once so an upgrade changes
# nothing on screen. From then on the list is data the owner edits in the panel.
DEFAULT_SITES = [
    {"key": "hf", "name": "三只松鼠 · 合肥", "url": "https://songshu-hf.cangjiyuncang.cn"},
    {"key": "cs", "name": "三只松鼠 · 长沙", "url": "https://songshu.cangjiyuncang.cn"},
]
# Days are cut on the owner's calendar, not the server's: the Spark runs in UTC,
# so a 02:00 Beijing request would otherwise be counted on the previous day.
try:
    from zoneinfo import ZoneInfo

    DAY_TZ = ZoneInfo(os.environ.get("SPARK_DASH_TZ", "Asia/Shanghai"))
except Exception:  # no tz database (a stripped image): fall back to server-local
    DAY_TZ = None

USAGE = STATE / "usage.json"
USAGE_LOCK = threading.Lock()
PROXY_TIMEOUT = int(os.environ.get("SPARK_DASH_PROXY_TIMEOUT", "600"))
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
def op_status(chat_base: str | None = None) -> dict:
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
    return {"ok": True, "models": [e["servedModelName"] for e in entries], "running": running[0]["servedModelName"] if running else None, "engine": engine, "chatBaseURL": chat_base or CHAT_BASE_URL}


def op_models(chat_base: str | None = None) -> dict:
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
    return {"ok": True, "models": models, "chatBaseURL": chat_base or CHAT_BASE_URL}


def op_capabilities(chat_base: str | None = None) -> dict:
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
        "chatBaseURL": chat_base or CHAT_BASE_URL,
        "modalities": modalities,
        "contextLength": item.get("context_length") or item.get("max_model_len"),
        "limits": {k: limits.get(k) for k in ("max_images_per_request", "max_videos_per_request", "context_window", "max_output_tokens", "tools")},
    }


def op_metrics() -> dict:
    mem = free_mb(run(["free", "-m"]).splitlines()[1]) if run(["free", "-m"]).splitlines() else []
    # Parse fields, not digits: the device name (/dev/nvme0n1p2) contains digits and
    # a whole-line regex would report "0 1 2" as the capacity.
    disk_line = run(["df", "-Pk", str(HOME)]).splitlines()
    disk = []
    if len(disk_line) > 1:
        parts = disk_line[1].split()
        if len(parts) >= 4:
            try:
                disk = [int(parts[1]), int(parts[2]), int(parts[3])]
            except ValueError:
                disk = []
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



def op_usage(account: str) -> dict:
    """What the engine has served, plus what this account did on the panel.

    The engine talks to the agents directly, so token totals are shared by everyone;
    per-account figures are the panel's own activity, and are labelled as such.
    """
    entries = recipe_entries()
    base = engine_base(entries)
    counters = {}
    if base:
        raw = run(["curl", "-s", "-m", "6", f"http://{base[0]}:{base[1]}/metrics"], 12)
        for line in raw.splitlines():
            if line.startswith("#") or not line.strip():
                continue
            name, _, value = line.partition(" ")
            name = name.split("{")[0].strip()
            try:
                number = float(value.strip())
            except ValueError:
                continue
            if name in ("tensorfold:prompt_tokens_total", "tensorfold:prompt_tokens_cached_total", "tensorfold:generation_tokens_total",
                        "tensorfold:requests_running", "tensorfold:requests_waiting", "tensorfold:prefill_busy_seconds_total",
                        "tensorfold:decode_rounds_total", "tensorfold:mtp_drafted_total", "tensorfold:mtp_accepted_total",
                        "tensorfold:prompt_cache_bytes", "tensorfold:engine_parked", "tensorfold:lanes"):
                counters[name.split(":")[1]] = number
    prompt = counters.get("prompt_tokens_total", 0)
    cached = counters.get("prompt_tokens_cached_total", 0)
    engine = {
        "promptTokens": int(prompt),
        "cachedPromptTokens": int(cached),
        "cacheHitRate": round(cached / prompt, 4) if prompt else None,
        "generationTokens": int(counters.get("generation_tokens_total", 0)),
        "running": counters.get("requests_running"),
        "waiting": counters.get("requests_waiting"),
        "prefillBusySeconds": counters.get("prefill_busy_seconds_total"),
        "mtpDrafted": counters.get("mtp_drafted_total"),
        "mtpAccepted": counters.get("mtp_accepted_total"),
        "parked": bool(counters.get("engine_parked")),
    }
    # the panel's own log: one line per authenticated call
    reads_24h = reads_7d = logins = 0
    last_login = None
    now = time.time()
    try:
        for line in AUDIT.read_text("utf-8", errors="replace").splitlines()[-20000:]:
            try:
                entry = json.loads(line)
            except Exception:
                continue
            if entry.get("account") != account and entry.get("device") != account:
                continue
            at = entry.get("at", "")
            kind = entry.get("kind")
            if kind == "read":
                reads_7d += 1
            if kind == "auth" and entry.get("op") == "login":
                logins += 1
                last_login = at or last_login
            del at
    except Exception:
        pass
    return {
        "ok": True,
        "engine": engine,
        "chatBaseURL": CHAT_BASE_URL,
        "account": {
            "name": account,
            "panelReads": reads_7d,
            "logins": logins,
            "lastLogin": last_login,
            "usage": usage_public(load_usage().get(account)),
            "days": usage_days(load_usage().get(account)),
        },
    }

OPS = {
    "status": op_status,
    "models": op_models,
    "capabilities": op_capabilities,
    "metrics": op_metrics,
    "dashboard": op_dashboard,
    "sites": op_sites,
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


# ── capability groups (REQ-003, REQ-015) ───────────────────────────────────
# One vocabulary, shared with the panel's own permission table. A group may only
# hold ids from this tuple, so a typo in a group file cannot widen anything.
CAPABILITIES = (
    "tab.overview",
    "tab.todos",
    "tab.projects",
    "tab.agents",
    "card.sites",
    "action.agents.write",
    "view.overview.metrics",
    "todos.view_all",
)
MEMBER_CAPS = ("tab.overview", "tab.todos", "tab.projects", "tab.agents", "card.sites", "action.agents.write")
DEFAULT_GROUPS = {
    "groups": {"member": {"name": "成员", "caps": sorted(MEMBER_CAPS)}},
    "accounts": {},
    "migrations": ["tab.todos", "tab.projects"],
}
# The read/collab operations that need more than "signed in". Everything a member
# can legitimately ask for is covered by the base group; metrics/dashboard are the
# machine's internals, and todos require `tab.todos`.
OP_CAPS = {
    "metrics": "view.overview.metrics",
    "dashboard": "view.overview.metrics",
    "sites": "card.sites",
    "members": "tab.todos",
    "projects": "tab.projects",
    "projects/items": "tab.projects",
    "projects/attachments": "tab.projects",
    "todos": "tab.todos",
    "todos/parse": "tab.todos",
}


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


_UPSTREAM_LOCK = threading.Lock()
_UPSTREAM = {"at": 0.0, "base": None}


def cached_engine_base(ttl: float = 5.0):
    """The running engine, cached briefly: `docker ps` on every chat call would
    add a subprocess to the first token of every answer."""
    now = time.time()
    with _UPSTREAM_LOCK:
        if now - _UPSTREAM["at"] < ttl:
            return _UPSTREAM["base"]
    base = engine_base(recipe_entries())
    with _UPSTREAM_LOCK:
        _UPSTREAM["at"] = time.time()
        _UPSTREAM["base"] = base
    return base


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
        """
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
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_assignee_status ON todos(assignee, status)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_creator ON todos(creator)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_project ON todos(project_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todos_transfer_to ON todos(transfer_to)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_todo_attachments_todo ON todo_attachments(todo_id)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(username)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_items_proj_status ON project_items(project_id, status)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_project_item_att_item ON project_item_attachments(item_id)")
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


def is_admin_user(user: dict | None) -> bool:
    return (user or {}).get("role") == "admin"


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


def admin_projects_dispatch(body: dict) -> tuple[int, dict]:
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


def _validate_due_date(raw) -> tuple[str | None, str | None]:
    if raw is None:
        return None, None
    text = str(raw).strip()
    if not text:
        return None, None
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return None, "due_date must be YYYY-MM-DD"
    try:
        datetime.strptime(text, "%Y-%m-%d")
    except ValueError:
        return None, "due_date is not a valid calendar date"
    return text, None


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


def _can_view_todo(conn: sqlite3.Connection, todo_row: dict, actor: str, user: dict | None) -> bool:
    if is_admin_user(user):
        return True
    if todo_row["creator"] == actor or todo_row["assignee"] == actor or todo_row.get("transfer_to") == actor:
        return True
    pid = int(todo_row["project_id"]) if todo_row.get("project_id") is not None else None
    if pid is not None:
        is_member = conn.execute(
            "SELECT 1 FROM project_members WHERE project_id = ? AND username = ?",
            (pid, actor),
        ).fetchone()
        if is_member and has_capability(actor, user, "todos.view_all"):
            return True
    return False


def _todo_sort_key(row: dict, today: str):
    done = row["status"] == "done"
    if done:
        return (1, 0, "", 0, -(int(row.get("completed_at") or row.get("updated_at") or 0)), -int(row["id"]))
    due = row.get("due_date") or ""
    overdue = bool(due) and due < today
    has_due = 0 if due else 1
    due_key = due if due else "9999-99-99"
    rank = TODO_PRIORITY_RANK.get(row.get("priority") or "normal", 1)
    return (0, 0 if overdue else 1, f"{has_due}:{due_key}", rank, -int(row.get("created_at") or 0), -int(row["id"]))


def _todo_public(
    row: sqlite3.Row | dict,
    actor: str,
    can_view_all: bool,
    today: str,
    project_map: dict[int, tuple[str, str]] | None = None,
    is_admin: bool = False,
    allowed_pids: set[int] | None = None,
    attachments_map: dict[int, list[dict]] | None = None,
    include_replies: bool = True,
) -> dict:
    item = dict(row)
    tid = int(item["id"])
    due = item.get("due_date") or None
    done = item["status"] == "done"
    pid = int(item["project_id"]) if item.get("project_id") is not None else None
    pname, oname = (project_map or {}).get(pid, (None, None)) if pid is not None else (None, None)
    transfer_to = item.get("transfer_to") or None
    is_creator = item["creator"] == actor
    is_assignee = item["assignee"] == actor
    is_manager = is_admin or (can_view_all and (pid is None or (allowed_pids is not None and pid in allowed_pids)))
    return {
        "id": tid,
        "title": item["title"],
        "description": item["description"] or "",
        "creator": item["creator"],
        "assignee": item["assignee"],
        "priority": item["priority"],
        "status": item["status"],
        "due_date": due,
        "project_id": pid,
        "project_name": pname,
        "org_name": oname,
        "reply_text": (item.get("reply_text") or "") if include_replies else "",
        "reply_summary": item.get("reply_summary") or "",
        "replied_by": item.get("replied_by") or None,
        "replied_at": int(item["replied_at"]) if item.get("replied_at") is not None else None,
        "synced_ref": item.get("synced_ref") or None,
        "attachments": (attachments_map or {}).get(tid, []),
        "transfer_to": transfer_to,
        "transfer_by": item.get("transfer_by") or None,
        "transfer_note": item.get("transfer_note") or "",
        "transfer_at": int(item["transfer_at"]) if item.get("transfer_at") is not None else None,
        "transfer_reject_note": item.get("transfer_reject_note") or "",
        "transfer_rejected_by": item.get("transfer_rejected_by") or None,
        "created_at": int(item["created_at"]),
        "updated_at": int(item["updated_at"]),
        "completed_at": int(item["completed_at"]) if item.get("completed_at") is not None else None,
        "overdue": (not done) and bool(due) and due < today,
        "canStatus": bool(is_creator or is_assignee or is_manager),
        "canReply": bool(is_creator or is_assignee or is_manager),
        "canTransfer": bool((not done) and is_assignee and not transfer_to),
        "canCancelTransfer": bool((not done) and bool(transfer_to) and (is_assignee or is_creator or is_manager)),
        "canDecideTransfer": bool((not done) and transfer_to == actor),
        "canReassign": bool(is_creator or is_manager),
        "canEdit": bool(is_creator or is_manager),
        "canDelete": bool(is_creator or is_manager),
        "canReopen": bool(done and (is_creator or is_manager)),
    }


def _summarize_reply_with_llm(title: str, reply_text: str, timeout: int = 15) -> tuple[str | None, dict | None]:
    """Optional non-blocking LLM summarizer for long todo replies (REQ-021/022).
    Failure or timeout returns (None, None) and never blocks reply persistence."""
    messages = [
        {
            "role": "system",
            "content": "你是团队协作回执提炼助手。请把下面的待办回执原文提炼为 1~3 句简洁中文要点摘要（不超过 200 字），保留关键数字、结论与链接，禁止废话与 markdown 标题。",
        },
        {
            "role": "user",
            "content": f"任务标题：{title}\n回执原文：\n{reply_text[:4000]}",
        },
    ]
    res, err = _call_local_llm_parse(messages, timeout=timeout)
    if err or not res:
        return None, None
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", str(res.get("content") or ""), flags=re.I).strip()
    cleaned = cleaned[:TODO_SUMMARY_MAX].strip()
    return (cleaned or None), res.get("usage")


def _maybe_spawn_reply_summary(todo_id: int, title: str, reply_text: str, actor: str, summarizer=None) -> bool:
    """Spawn a best-effort daemon thread to populate reply_summary asynchronously.
    Strictly non-blocking: reply_text is already committed to SQLite before this runs."""
    if not reply_text or len(reply_text.strip()) < 40:
        return False
    if summarizer is None and os.environ.get("SPARK_DASH_DISABLE_ASYNC_SUMMARY") == "1":
        return False

    def _worker():
        try:
            fn = summarizer or _summarize_reply_with_llm
            out = fn(title, reply_text)
            if isinstance(out, tuple):
                summary_text, usage = out
            else:
                summary_text, usage = out, None
            if isinstance(usage, dict):
                add_usage(actor, usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0))
            summary_text = str(summary_text or "").strip()[:TODO_SUMMARY_MAX]
            if not summary_text:
                return
            with TODOS_LOCK:
                conn = _todos_conn()
                try:
                    conn.execute(
                        "UPDATE todos SET reply_summary = ?, updated_at = ? WHERE id = ? AND reply_text = ? AND (reply_summary = '' OR reply_summary IS NULL)",
                        (summary_text, int(time.time()), int(todo_id), reply_text),
                    )
                    conn.commit()
                finally:
                    conn.close()
        except Exception:
            pass

    t = threading.Thread(target=_worker, daemon=True)
    t.start()
    return True


def todo_attachments_dispatch(actor: str, user: dict | None, body: dict) -> tuple[int, dict]:
    """Handle POST /v1/op/todos/attachments: upload / delete / read (REQ-022)."""
    if not has_capability(actor, user, "tab.todos"):
        audit({"kind": "todo-att", "op": str(body.get("action") or ""), "account": actor, "result": "denied", "need": "tab.todos"})
        return 403, {"ok": False, "error": "this account has no tab.todos"}

    action = str(body.get("action") or "").strip()
    admin = is_admin_user(user)
    can_view_all = has_capability(actor, user, "todos.view_all")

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
                is_manager = admin or (can_view_all and (pid is None or (allowed_pids is not None and pid in allowed_pids)))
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
                is_manager = admin or (can_view_all and (pid is None or (allowed_pids is not None and pid in allowed_pids)))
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
                if not todo_row or not _can_view_todo(conn, dict(todo_row), actor, user):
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
    if not has_capability(actor, user, "tab.todos"):
        return 403, {"ok": False, "error": "this account has no tab.todos"}, None, None, None
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            att = conn.execute("SELECT * FROM todo_attachments WHERE id = ?", (att_id,)).fetchone()
            if not att:
                return 404, {"ok": False, "error": "attachment not found"}, None, None, None
            todo_row = conn.execute("SELECT * FROM todos WHERE id = ?", (att["todo_id"],)).fetchone()
            if not todo_row or not _can_view_todo(conn, dict(todo_row), actor, user):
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


# ── project inbox: requirements, bugs & linked todo review (REQ-023) ───────
PROJECT_ITEM_KINDS = ("requirement", "bug")
PROJECT_ITEM_STATUSES = ("pending", "accepted", "done", "rejected")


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


def _project_item_public(row: dict, project_map: dict[int, tuple[str, str]], att_map: dict[int, list[dict]], actor: str, can_manage: bool) -> dict:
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
            finally:
                conn.close()

        items_out = [
            _project_item_public(r, project_map, item_att_map, actor, admin or int(r["project_id"]) in owner_pids)
            for r in item_rows
        ]
        todos_out = []
        for r in linked_todo_rows:
            pub = _todo_public(r, actor, can_view_all, today, project_map, admin, allowed_pids, todo_att_map, True)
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
        return 200, {"ok": True, "item": _project_item_public(fresh, project_map, {}, actor, can_manage)}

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


def todo_summary(actor: str, user: dict | None) -> dict:
    can_view_all = has_capability(actor, user, "todos.view_all")
    admin = is_admin_user(user)
    today = day_stamp()
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            open_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM todos WHERE assignee = ? AND status != 'done'",
                    (actor,),
                ).fetchall()
            ]
            open_rows.sort(key=lambda r: _todo_sort_key(r, today))
            project_map = _project_lookup_map(conn)
            my_open = len(open_rows)
            my_overdue = sum(1 for r in open_rows if r.get("due_date") and r["due_date"] < today)
            my_open_ids = [int(r["id"]) for r in open_rows]
            top_open = []
            for r in open_rows[:2]:
                pid = int(r["project_id"]) if r.get("project_id") is not None else None
                pname = project_map.get(pid, (None, None))[0] if pid is not None else None
                top_open.append(
                    {
                        "id": int(r["id"]),
                        "title": r["title"],
                        "due_date": r.get("due_date") or None,
                        "priority": r.get("priority") or "normal",
                        "project_name": pname,
                        "creator": r["creator"],
                        "overdue": bool(r.get("due_date")) and r["due_date"] < today,
                    }
                )
            # Pending incoming transfers awaiting actor's acceptance (REQ-022)
            transfer_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM todos WHERE transfer_to = ? AND status != 'done' ORDER BY transfer_at DESC, id DESC",
                    (actor,),
                ).fetchall()
            ]
            incoming_transfer_ids = [int(r["id"]) for r in transfer_rows]
            incoming_transfers = []
            for r in transfer_rows[:5]:
                pid = int(r["project_id"]) if r.get("project_id") is not None else None
                pname = project_map.get(pid, (None, None))[0] if pid is not None else None
                incoming_transfers.append(
                    {
                        "id": int(r["id"]),
                        "title": r["title"],
                        "transfer_by": r.get("transfer_by") or r["assignee"],
                        "transfer_note": r.get("transfer_note") or "",
                        "project_name": pname,
                    }
                )
            # Completed todos created by actor & finished by someone else -> creator notification delta
            done_created_rows = [
                dict(r)
                for r in conn.execute(
                    "SELECT id, title, assignee, reply_summary, reply_text, completed_at FROM todos WHERE creator = ? AND assignee != ? AND status = 'done' ORDER BY completed_at DESC, id DESC LIMIT 50",
                    (actor, actor),
                ).fetchall()
            ]
            my_created_done_ids = [int(r["id"]) for r in done_created_rows]
            my_created_done_top = [
                {
                    "id": int(r["id"]),
                    "title": r["title"],
                    "assignee": r["assignee"],
                    "reply_summary": r.get("reply_summary") or "",
                    "reply_text_preview": str(r.get("reply_text") or "")[:120],
                    "completed_at": int(r["completed_at"]) if r.get("completed_at") is not None else None,
                }
                for r in done_created_rows[:5]
            ]
            created_open = conn.execute(
                "SELECT COUNT(*) FROM todos WHERE creator = ? AND status != 'done'",
                (actor,),
            ).fetchone()[0]
            if not can_view_all:
                total_open = None
            elif admin or not _has_any_projects(conn):
                total_open = conn.execute("SELECT COUNT(*) FROM todos WHERE status != 'done'").fetchone()[0]
            else:
                pids = [int(r["project_id"]) for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()]
                if pids:
                    placeholders = ",".join("?" for _ in pids)
                    total_open = conn.execute(
                        f"SELECT COUNT(*) FROM todos WHERE status != 'done' AND (project_id IN ({placeholders}) OR (project_id IS NULL AND (creator = ? OR assignee = ?)))",
                        [*pids, actor, actor],
                    ).fetchone()[0]
                else:
                    total_open = conn.execute(
                        "SELECT COUNT(*) FROM todos WHERE status != 'done' AND project_id IS NULL AND (creator = ? OR assignee = ?)",
                        (actor, actor),
                    ).fetchone()[0]
            if admin:
                pend_items = conn.execute("SELECT COUNT(*) FROM project_items WHERE status = 'pending'").fetchone()[0]
                ready_todos = conn.execute("SELECT COUNT(*) FROM todos WHERE project_id IS NOT NULL AND status = 'done' AND (synced_ref IS NULL OR synced_ref = '')").fetchone()[0]
                admin_pending_inbox = int(pend_items) + int(ready_todos)
            else:
                admin_pending_inbox = 0
        finally:
            conn.close()
    return {
        "ok": True,
        "username": actor,
        "canViewAll": can_view_all,
        "myOpenCount": int(my_open),
        "myOverdueCount": int(my_overdue),
        "incomingTransferCount": len(incoming_transfer_ids),
        "myBadgeCount": int(my_open) + len(incoming_transfer_ids),
        "adminPendingInboxCount": admin_pending_inbox,
        "myOpenIds": my_open_ids,
        "incomingTransferIds": incoming_transfer_ids,
        "incomingTransfers": incoming_transfers,
        "myCreatedDoneIds": my_created_done_ids,
        "myCreatedDoneTop": my_created_done_top,
        "topOpen": top_open,
        "createdOpenCount": int(created_open),
        "totalOpenCount": int(total_open) if total_open is not None else None,
    }


def _check_project_assignment(conn: sqlite3.Connection, actor: str, user: dict | None, project_row: dict | None, assignee: str) -> tuple[int | None, str | None]:
    """Enforce project membership isolation on create/update/reassign (REQ-017)."""
    admin = is_admin_user(user)
    if project_row is not None:
        pid = int(project_row["id"])
        members = {
            r["username"]
            for r in conn.execute("SELECT username FROM project_members WHERE project_id = ?", (pid,)).fetchall()
        }
        if not admin and actor not in members:
            return 403, f"you are not a member of project '{project_row['name']}'"
        if assignee not in members:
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
        if assignee not in peers:
            return 403, f"assignee '{assignee}' is outside your authorized projects"
    return None, None


def todo_dispatch(actor: str, user: dict | None, body: dict) -> tuple[int, dict]:
    """Handle /v1/op/todos with strict server-side permission, project isolation and audit checks."""
    if not has_capability(actor, user, "tab.todos"):
        audit({"kind": "todo", "op": str(body.get("action") or "list"), "account": actor, "result": "denied", "need": "tab.todos"})
        return 403, {"ok": False, "error": "this account has no tab.todos"}

    action = str(body.get("action") or "list").strip()
    admin = is_admin_user(user)
    can_view_all = has_capability(actor, user, "todos.view_all")
    today = day_stamp()

    if action == "summary":
        return 200, todo_summary(actor, user)

    if action == "list":
        scope = str(body.get("scope") or "mine").strip()
        if scope not in ("mine", "created", "all"):
            return 400, {"ok": False, "error": "scope must be mine, created or all"}
        if scope == "all" and not can_view_all:
            audit({"kind": "todo", "op": "list", "scope": "all", "account": actor, "result": "denied", "need": "todos.view_all"})
            return 403, {"ok": False, "error": "this account has no todos.view_all"}
        status_filter = str(body.get("status") or "open").strip()
        if status_filter not in ("open", "done", "all"):
            return 400, {"ok": False, "error": "status must be open, done or all"}

        raw_proj = body.get("project_id") if body.get("project_id") not in (None, "") else body.get("project")
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                proj_ref, p_code, p_err = _resolve_project_ref(conn, raw_proj, actor, user, require_active=False)
                if p_err:
                    if p_code == 403:
                        audit({"kind": "todo", "op": "list", "account": actor, "project": str(raw_proj), "result": "denied"})
                    return p_code or 400, {"ok": False, "error": p_err}

                clauses = []
                params = []
                if scope == "mine":
                    clauses.append("assignee = ?")
                    params.append(actor)
                elif scope == "created":
                    clauses.append("creator = ?")
                    params.append(actor)
                elif scope == "all" and not admin and _has_any_projects(conn):
                    if allowed_pids:
                        placeholders = ",".join("?" for _ in allowed_pids)
                        clauses.append(f"(project_id IN ({placeholders}) OR (project_id IS NULL AND (creator = ? OR assignee = ?)))")
                        params.extend(sorted(allowed_pids))
                        params.extend([actor, actor])
                    else:
                        clauses.append("(project_id IS NULL AND (creator = ? OR assignee = ?))")
                        params.extend([actor, actor])

                if proj_ref == "NONE":
                    clauses.append("project_id IS NULL")
                elif isinstance(proj_ref, dict):
                    clauses.append("project_id = ?")
                    params.append(int(proj_ref["id"]))

                if status_filter == "open":
                    clauses.append("status != 'done'")
                elif status_filter == "done":
                    clauses.append("status = 'done'")
                assignee_filter = str(body.get("assignee") or "").strip()
                if assignee_filter:
                    clauses.append("assignee = ?")
                    params.append(assignee_filter)
                if body.get("unsynced_only") is True:
                    clauses.append("(synced_ref IS NULL OR synced_ref = '')")
                where = ("WHERE " + " AND ".join(clauses)) if clauses else ""
                rows = [dict(r) for r in conn.execute(f"SELECT * FROM todos {where}", params).fetchall()]
                incoming_rows = []
                if scope == "mine" and status_filter != "done":
                    inc_clauses = ["transfer_to = ?", "status != 'done'"]
                    inc_params: list = [actor]
                    if proj_ref == "NONE":
                        inc_clauses.append("project_id IS NULL")
                    elif isinstance(proj_ref, dict):
                        inc_clauses.append("project_id = ?")
                        inc_params.append(int(proj_ref["id"]))
                    incoming_rows = [
                        dict(r)
                        for r in conn.execute(
                            f"SELECT * FROM todos WHERE {' AND '.join(inc_clauses)} ORDER BY transfer_at DESC, id DESC",
                            inc_params,
                        ).fetchall()
                    ]
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, rows + incoming_rows)
            finally:
                conn.close()
        keyword = str(body.get("keyword") or "").strip().lower()
        if keyword:
            rows = [
                r for r in rows
                if keyword in str(r.get("title") or "").lower() or keyword in str(r.get("description") or "").lower()
            ]
        include_replies = body.get("include_replies", True) is not False
        rows.sort(key=lambda r: _todo_sort_key(r, today))
        items = [
            _todo_public(r, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, include_replies)
            for r in rows
        ]
        incoming_public = [
            _todo_public(r, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, include_replies)
            for r in incoming_rows
        ]
        summary = todo_summary(actor, user)
        return 200, {
            "ok": True,
            "todos": items,
            "incomingTransfers": incoming_public,
            "summary": summary,
            "scope": scope,
            "status": status_filter,
        }

    if action == "create":
        title = str(body.get("title") or "").strip()
        if not title:
            return 400, {"ok": False, "error": "title is required"}
        if len(title) > 120:
            return 400, {"ok": False, "error": "title must be at most 120 characters"}
        description = str(body.get("description") or "").strip()
        if len(description) > 2000:
            return 400, {"ok": False, "error": "description must be at most 2000 characters"}
        assignee = str(body.get("assignee") or "").strip()
        if not assignee:
            return 400, {"ok": False, "error": "assignee is required"}
        if assignee not in active_members():
            return 400, {"ok": False, "error": f"assignee '{assignee}' is not an active account"}
        priority = str(body.get("priority") or "normal").strip()
        if priority not in TODO_PRIORITIES:
            return 400, {"ok": False, "error": "priority must be high, normal or low"}
        due_date, due_err = _validate_due_date(body.get("due_date"))
        if due_err:
            return 400, {"ok": False, "error": due_err}

        raw_proj = body.get("project_id") if body.get("project_id") not in (None, "") else body.get("project")
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                proj_ref, p_code, p_err = _resolve_project_ref(conn, raw_proj, actor, user, require_active=True)
                if p_err:
                    if p_code == 403:
                        audit({"kind": "todo", "op": "create", "account": actor, "project": str(raw_proj), "result": "denied"})
                    return p_code or 400, {"ok": False, "error": p_err}
                project_row = proj_ref if isinstance(proj_ref, dict) else None
                a_code, a_err = _check_project_assignment(conn, actor, user, project_row, assignee)
                if a_err:
                    audit({"kind": "todo", "op": "create", "account": actor, "assignee": assignee, "projectId": project_row["id"] if project_row else None, "result": "denied"})
                    return a_code or 400, {"ok": False, "error": a_err}

                pid = int(project_row["id"]) if project_row else None

                if body.get("dryRun") is True:
                    return 200, {
                        "ok": True,
                        "dryRun": True,
                        "preview": {
                            "title": title,
                            "description": description,
                            "creator": actor,
                            "assignee": assignee,
                            "priority": priority,
                            "due_date": due_date,
                            "project_id": pid,
                            "project_name": project_row["name"] if project_row else None,
                            "org_name": project_row["org_name"] if project_row else None,
                        },
                    }
                cur = conn.execute(
                    """
                    INSERT INTO todos (title, description, creator, assignee, priority, status, due_date, project_id, created_at, updated_at, completed_at)
                    VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, NULL)
                    """,
                    (title, description, actor, assignee, priority, due_date, pid, now, now),
                )
                todo_id = cur.lastrowid
                conn.commit()
                row = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [row])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "create", "account": actor, "todoId": int(todo_id), "assignee": assignee, "projectId": pid, "priority": priority, "result": "ok"})
        return 200, {"ok": True, "todo": _todo_public(row, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True), "summary": todo_summary(actor, user)}

    if action == "update":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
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
                existing_pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_creator = existing["creator"] == actor
                is_assignee = existing["assignee"] == actor
                is_manager = admin or (can_view_all and (existing_pid is None or (allowed_pids is not None and existing_pid in allowed_pids)))

                if not (is_creator or is_assignee or is_manager):
                    audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "not allowed to update this todo"}

                content_keys = [k for k in ("title", "description", "priority", "due_date", "project_id", "project") if k in body]
                if content_keys and not (is_creator or is_manager):
                    audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "fields": content_keys, "result": "denied"})
                    return 403, {"ok": False, "error": "only the creator or an admin can edit this todo"}

                if "assignee" in body and not (is_creator or is_manager):
                    audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "fields": ["assignee"], "result": "denied"})
                    return 403, {"ok": False, "error": "员工不能直接改派，请使用转交并等待对方确认"}

                updates = {}
                if "title" in body:
                    title = str(body.get("title") or "").strip()
                    if not title:
                        return 400, {"ok": False, "error": "title is required"}
                    if len(title) > 120:
                        return 400, {"ok": False, "error": "title must be at most 120 characters"}
                    updates["title"] = title
                if "description" in body:
                    desc = str(body.get("description") or "").strip()
                    if len(desc) > 2000:
                        return 400, {"ok": False, "error": "description must be at most 2000 characters"}
                    updates["description"] = desc
                if "priority" in body:
                    priority = str(body.get("priority") or "").strip()
                    if priority not in TODO_PRIORITIES:
                        return 400, {"ok": False, "error": "priority must be high, normal or low"}
                    updates["priority"] = priority
                if "due_date" in body:
                    due_date, due_err = _validate_due_date(body.get("due_date"))
                    if due_err:
                        return 400, {"ok": False, "error": due_err}
                    updates["due_date"] = due_date

                target_project_row = None
                project_changed = False
                if "project_id" in body or "project" in body:
                    raw_proj = body.get("project_id") if "project_id" in body else body.get("project")
                    if raw_proj is None or str(raw_proj).strip() == "" or str(raw_proj).strip().lower() in ("none", "unassigned", "null", "未归类"):
                        updates["project_id"] = None
                        target_project_row = None
                        project_changed = True
                    else:
                        proj_ref, p_code, p_err = _resolve_project_ref(conn, raw_proj, actor, user, require_active=True)
                        if p_err:
                            if p_code == 403:
                                audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "project": str(raw_proj), "result": "denied"})
                            return p_code or 400, {"ok": False, "error": p_err}
                        target_project_row = proj_ref if isinstance(proj_ref, dict) else None
                        updates["project_id"] = int(target_project_row["id"]) if target_project_row else None
                        project_changed = True
                elif existing_pid is not None:
                    prow = conn.execute(
                        "SELECT p.id, p.org_id, o.name AS org_name, p.name, p.status FROM projects p JOIN orgs o ON o.id = p.org_id WHERE p.id = ?",
                        (existing_pid,),
                    ).fetchone()
                    target_project_row = dict(prow) if prow else None

                if "assignee" in body:
                    assignee = str(body.get("assignee") or "").strip()
                    if not assignee or assignee not in active_members():
                        return 400, {"ok": False, "error": f"assignee '{assignee}' is not an active account"}
                    updates["assignee"] = assignee
                    # Direct manager/creator reassignment clears any pending transfer request.
                    updates["transfer_to"] = None
                    updates["transfer_by"] = None
                    updates["transfer_note"] = ""
                    updates["transfer_at"] = None
                    updates["transfer_reject_note"] = ""
                    updates["transfer_rejected_by"] = None

                if project_changed or "assignee" in body:
                    effective_assignee = updates.get("assignee", existing["assignee"])
                    a_code, a_err = _check_project_assignment(conn, actor, user, target_project_row, effective_assignee)
                    if a_err:
                        audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "assignee": effective_assignee, "result": "denied"})
                        return a_code or 400, {"ok": False, "error": a_err}

                spawn_summary_payload = None
                if "reply_text" in body:
                    rtext = str(body.get("reply_text") or "")
                    if len(rtext) > TODO_REPLY_MAX:
                        return 400, {"ok": False, "error": f"reply_text must be at most {TODO_REPLY_MAX} characters"}
                    updates["reply_text"] = rtext
                    updates["replied_by"] = actor if rtext.strip() else None
                    updates["replied_at"] = int(time.time()) if rtext.strip() else None
                    if "reply_summary" not in body:
                        updates["reply_summary"] = ""
                        if rtext.strip():
                            spawn_summary_payload = (todo_id, updates.get("title", existing["title"]), rtext, actor)
                if "reply_summary" in body:
                    rsum = str(body.get("reply_summary") or "").strip()
                    if len(rsum) > TODO_SUMMARY_MAX:
                        return 400, {"ok": False, "error": f"reply_summary must be at most {TODO_SUMMARY_MAX} characters"}
                    updates["reply_summary"] = rsum
                if "synced_ref" in body:
                    sref = str(body.get("synced_ref") or "").strip()
                    if len(sref) > TODO_SYNCED_REF_MAX:
                        return 400, {"ok": False, "error": f"synced_ref must be at most {TODO_SYNCED_REF_MAX} characters"}
                    updates["synced_ref"] = sref or None

                if "status" in body:
                    status = str(body.get("status") or "").strip()
                    if status not in TODO_STATUSES:
                        return 400, {"ok": False, "error": "status must be open, in_progress or done"}
                    if existing["status"] == "done" and status != "done" and not (is_creator or is_manager):
                        audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "result": "denied"})
                        return 403, {"ok": False, "error": "only the creator or an admin can reopen a completed todo"}
                    if status == "done" and existing["status"] != "done":
                        eff_reply = updates["reply_text"] if "reply_text" in updates else (existing.get("reply_text") or "")
                        att_cnt = conn.execute("SELECT COUNT(*) FROM todo_attachments WHERE todo_id = ?", (todo_id,)).fetchone()[0]
                        if not str(eff_reply).strip() and att_cnt == 0:
                            return 400, {"ok": False, "error": "完成任务前必须填写回执文字或至少上传 1 个附件"}
                        updates["completed_at"] = int(time.time())
                        updates["transfer_to"] = None
                        updates["transfer_by"] = None
                        updates["transfer_note"] = ""
                        updates["transfer_at"] = None
                    elif status != "done" and existing["status"] == "done":
                        updates["completed_at"] = None
                    updates["status"] = status

                project_map = _project_lookup_map(conn)
                if not updates:
                    attachments_map = _load_todo_attachments_map(conn, [existing])
                    return 200, {"ok": True, "todo": _todo_public(existing, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True), "summary": todo_summary(actor, user)}

                updates["updated_at"] = int(time.time())
                cols = ", ".join(f"{col} = ?" for col in updates)
                vals = list(updates.values()) + [todo_id]
                conn.execute(f"UPDATE todos SET {cols} WHERE id = ?", vals)
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        if spawn_summary_payload and body.get("summarize", True) is not False:
            _maybe_spawn_reply_summary(*spawn_summary_payload, summarizer=body.get("_summarizer"))
        audit({"kind": "todo", "op": "update", "account": actor, "todoId": todo_id, "fields": sorted(k for k in updates if k != "updated_at"), "result": "ok"})
        return 200, {
            "ok": True,
            "todo": _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True),
            "summary": todo_summary(actor, user),
        }

    if action == "reply":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        reply_text = str(body.get("reply_text") if body.get("reply_text") is not None else body.get("reply") or "")
        if len(reply_text) > TODO_REPLY_MAX:
            return 400, {"ok": False, "error": f"reply_text must be at most {TODO_REPLY_MAX} characters"}
        manual_summary = str(body.get("reply_summary") or "").strip()
        if len(manual_summary) > TODO_SUMMARY_MAX:
            return 400, {"ok": False, "error": f"reply_summary must be at most {TODO_SUMMARY_MAX} characters"}
        mode = str(body.get("mode") or "").strip().lower()
        if mode in ("continue", "draft", "save"):
            mark_done = False
        elif mode in ("complete", "done"):
            mark_done = True
        else:
            mark_done = body.get("mark_done", True) is not False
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
                existing_pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_creator = existing["creator"] == actor
                is_assignee = existing["assignee"] == actor
                is_manager = admin or (can_view_all and (existing_pid is None or (allowed_pids is not None and existing_pid in allowed_pids)))
                if not (is_creator or is_assignee or is_manager):
                    audit({"kind": "todo", "op": "reply", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "not allowed to reply to this todo"}

                att_cnt = conn.execute("SELECT COUNT(*) FROM todo_attachments WHERE todo_id = ?", (todo_id,)).fetchone()[0]
                if mark_done and not reply_text.strip() and att_cnt == 0:
                    return 400, {"ok": False, "error": "完成任务前必须填写回执文字或至少上传 1 个附件"}

                updates = {
                    "reply_text": reply_text,
                    "reply_summary": manual_summary,
                    "replied_by": actor if (reply_text.strip() or att_cnt > 0) else existing.get("replied_by"),
                    "replied_at": now if (reply_text.strip() or att_cnt > 0) else existing.get("replied_at"),
                    "updated_at": now,
                }
                if mark_done:
                    if existing["status"] != "done":
                        updates["status"] = "done"
                        updates["completed_at"] = now
                    updates["transfer_to"] = None
                    updates["transfer_by"] = None
                    updates["transfer_note"] = ""
                    updates["transfer_at"] = None
                elif existing["status"] == "open":
                    # "稍后继续" moves open task into in_progress so it stays tracked.
                    updates["status"] = "in_progress"
                cols = ", ".join(f"{col} = ?" for col in updates)
                conn.execute(f"UPDATE todos SET {cols} WHERE id = ?", list(updates.values()) + [todo_id])
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        if not manual_summary and reply_text.strip() and body.get("summarize", True) is not False:
            _maybe_spawn_reply_summary(todo_id, fresh["title"], reply_text, actor, summarizer=body.get("_summarizer"))
        audit({"kind": "todo", "op": "reply", "account": actor, "todoId": todo_id, "markDone": bool(mark_done), "attachments": int(att_cnt), "result": "ok"})
        return 200, {
            "ok": True,
            "todo": _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True),
            "summary": todo_summary(actor, user),
        }

    if action == "transfer":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        target_user = str(body.get("to") or body.get("transfer_to") or "").strip()
        if not target_user:
            return 400, {"ok": False, "error": "transfer target user is required"}
        if target_user == actor:
            return 400, {"ok": False, "error": "cannot transfer a todo to yourself"}
        if target_user not in active_members():
            return 400, {"ok": False, "error": f"target '{target_user}' is not an active account"}
        note = str(body.get("note") or body.get("transfer_note") or "").strip()[:500]
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                if existing["status"] == "done":
                    return 400, {"ok": False, "error": "cannot transfer a completed todo"}
                if existing["assignee"] != actor:
                    audit({"kind": "todo", "op": "transfer", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "only the current assignee can initiate a transfer"}
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                existing_pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_creator = existing["creator"] == actor
                is_manager = admin or (can_view_all and (existing_pid is None or (allowed_pids is not None and existing_pid in allowed_pids)))
                if not (is_creator or is_manager) and target_user == existing["creator"]:
                    audit({"kind": "todo", "op": "transfer", "account": actor, "todoId": todo_id, "to": target_user, "result": "denied"})
                    return 403, {"ok": False, "error": "不能把任务转交或退回给发起人"}
                target_project_row = None
                if existing_pid is not None:
                    prow = conn.execute(
                        "SELECT p.id, p.org_id, o.name AS org_name, p.name, p.status FROM projects p JOIN orgs o ON o.id = p.org_id WHERE p.id = ?",
                        (existing_pid,),
                    ).fetchone()
                    target_project_row = dict(prow) if prow else None
                a_code, a_err = _check_project_assignment(conn, actor, user, target_project_row, target_user)
                if a_err:
                    audit({"kind": "todo", "op": "transfer", "account": actor, "todoId": todo_id, "to": target_user, "result": "denied"})
                    return 403, {"ok": False, "error": a_err}
                conn.execute(
                    """
                    UPDATE todos
                    SET transfer_to = ?, transfer_by = ?, transfer_note = ?, transfer_at = ?,
                        transfer_reject_note = '', transfer_rejected_by = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (target_user, actor, note, now, now, todo_id),
                )
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "transfer", "account": actor, "todoId": todo_id, "to": target_user, "result": "ok"})
        return 200, {
            "ok": True,
            "todo": _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True),
            "summary": todo_summary(actor, user),
        }

    if action == "cancel_transfer":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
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
                existing_pid = int(existing["project_id"]) if existing.get("project_id") is not None else None
                is_manager = admin or (can_view_all and (existing_pid is None or (allowed_pids is not None and existing_pid in allowed_pids)))
                if existing["assignee"] != actor and existing["creator"] != actor and not is_manager:
                    return 403, {"ok": False, "error": "not allowed to cancel this transfer"}
                if not existing.get("transfer_to"):
                    return 400, {"ok": False, "error": "no pending transfer to cancel"}
                conn.execute(
                    "UPDATE todos SET transfer_to = NULL, transfer_by = NULL, transfer_note = '', transfer_at = NULL, updated_at = ? WHERE id = ?",
                    (now, todo_id),
                )
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "cancel_transfer", "account": actor, "todoId": todo_id, "result": "ok"})
        return 200, {
            "ok": True,
            "todo": _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True),
            "summary": todo_summary(actor, user),
        }

    if action == "accept_transfer":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                if existing.get("transfer_to") != actor:
                    audit({"kind": "todo", "op": "accept_transfer", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "only the target colleague can accept this transfer"}
                if existing["status"] == "done":
                    return 400, {"ok": False, "error": "todo is already completed"}
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                conn.execute(
                    """
                    UPDATE todos
                    SET assignee = ?, transfer_to = NULL, transfer_by = NULL, transfer_note = '', transfer_at = NULL,
                        transfer_reject_note = '', transfer_rejected_by = NULL, updated_at = ?
                    WHERE id = ?
                    """,
                    (actor, now, todo_id),
                )
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "accept_transfer", "account": actor, "todoId": todo_id, "from": existing["assignee"], "result": "ok"})
        return 200, {
            "ok": True,
            "todo": _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True),
            "summary": todo_summary(actor, user),
        }

    if action == "reject_transfer":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        note = str(body.get("note") or body.get("reject_note") or "").strip()[:500]
        now = int(time.time())
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                existing = dict(row)
                if existing.get("transfer_to") != actor:
                    audit({"kind": "todo", "op": "reject_transfer", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "only the target colleague can reject this transfer"}
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                conn.execute(
                    """
                    UPDATE todos
                    SET transfer_to = NULL, transfer_by = NULL, transfer_note = '', transfer_at = NULL,
                        transfer_reject_note = ?, transfer_rejected_by = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (note, actor, now, todo_id),
                )
                conn.commit()
                fresh = dict(conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone())
                project_map = _project_lookup_map(conn)
                attachments_map = _load_todo_attachments_map(conn, [fresh])
            finally:
                conn.close()
        audit({"kind": "todo", "op": "reject_transfer", "account": actor, "todoId": todo_id, "returnedTo": existing["assignee"], "result": "ok"})
        return 200, {
            "ok": True,
            "todo": _todo_public(fresh, actor, can_view_all, today, project_map, admin, allowed_pids, attachments_map, True),
            "summary": todo_summary(actor, user),
        }

    if action == "delete":
        try:
            todo_id = int(body.get("id"))
        except (TypeError, ValueError):
            return 400, {"ok": False, "error": "valid todo id is required"}
        with TODOS_LOCK:
            conn = _todos_conn()
            try:
                row = conn.execute("SELECT * FROM todos WHERE id = ?", (todo_id,)).fetchone()
                if not row:
                    return 404, {"ok": False, "error": "todo not found"}
                allowed_pids = None if admin else {
                    int(r["project_id"])
                    for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
                }
                existing_pid = int(row["project_id"]) if row["project_id"] is not None else None
                is_manager = admin or (can_view_all and (existing_pid is None or (allowed_pids is not None and existing_pid in allowed_pids)))
                if row["creator"] != actor and not is_manager:
                    audit({"kind": "todo", "op": "delete", "account": actor, "todoId": todo_id, "result": "denied"})
                    return 403, {"ok": False, "error": "only the creator or an admin can delete this todo"}
                conn.execute("DELETE FROM todo_attachments WHERE todo_id = ?", (todo_id,))
                conn.execute("DELETE FROM todos WHERE id = ?", (todo_id,))
                conn.commit()
            finally:
                conn.close()
        # Clean up disk attachments for this todo (REQ-022)
        att_dir = (ATTACHMENTS_DIR / "todos" / str(todo_id)).resolve()
        try:
            att_dir.relative_to((ATTACHMENTS_DIR / "todos").resolve())
            if att_dir.exists():
                shutil.rmtree(att_dir, ignore_errors=True)
        except Exception:
            pass
        audit({"kind": "todo", "op": "delete", "account": actor, "todoId": todo_id, "result": "ok"})
        return 200, {"ok": True, "id": todo_id, "summary": todo_summary(actor, user)}

    return 400, {"ok": False, "error": f"unknown todo action {action}"}


# ── natural-language todo parsing (REQ-019) ────────────────────────────────
def extract_json_payload(raw_text: str):
    """Tolerantly extract a JSON object/array from an LLM reply that may include
    <think>...</think> tags, markdown code fences, or surrounding prose."""
    cleaned = re.sub(r"<think>[\s\S]*?</think>", "", str(raw_text or ""), flags=re.I).strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.I)
    if fence:
        cleaned = fence.group(1).strip()
    for candidate in (cleaned,):
        try:
            return json.loads(candidate)
        except Exception:
            pass
    # Fallback: locate the first balanced JSON object or array
    for open_ch, close_ch in (("{", "}"), ("[", "]")):
        start = cleaned.find(open_ch)
        end = cleaned.rfind(close_ch)
        if start != -1 and end > start:
            try:
                return json.loads(cleaned[start : end + 1])
            except Exception:
                continue
    return None


def _call_local_llm_parse(messages: list[dict], timeout: int = 35) -> tuple[dict | None, str | None]:
    """Call the local inference engine on Spark for structured JSON parsing.
    Disables long thinking when supported and falls back cleanly on 400."""
    upstream = cached_engine_base()
    if not upstream:
        return None, "no engine is running on this Spark"
    host, port = upstream[0], upstream[1]
    model_id = engine_model_name(port)
    if not model_id:
        return None, "the local model engine did not report a served model"

    base_payload = {
        "model": model_id,
        "messages": messages,
        "temperature": 0.1,
        "max_tokens": 1024,
        "stream": False,
    }
    attempts = [
        {**base_payload, "chat_template_kwargs": {"enable_thinking": False}},
        base_payload,
    ]
    last_err = "model request failed"
    for idx, payload in enumerate(attempts):
        conn = http.client.HTTPConnection(host, port, timeout=timeout)
        try:
            conn.request(
                "POST",
                "/v1/chat/completions",
                body=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )
            resp = conn.getresponse()
            raw = resp.read().decode("utf-8", errors="replace")
            if resp.status == 400 and idx == 0:
                last_err = f"engine rejected thinking flag (400): {raw[:160]}"
                continue
            if resp.status < 200 or resp.status >= 300:
                return None, f"engine returned HTTP {resp.status}: {raw[:160]}"
            data = json.loads(raw)
            choice = (data.get("choices") or [{}])[0]
            content = ((choice.get("message") or {}).get("content") or "").strip()
            return {"content": content, "usage": data.get("usage"), "model": model_id}, None
        except Exception as exc:  # noqa: BLE001
            last_err = str(exc)
            if idx == 0 and "timed out" not in last_err.lower():
                continue
            return None, last_err
        finally:
            conn.close()
    return None, last_err


def build_todo_parse_messages(actor: str, user: dict | None, text: str, default_project_id: int | None = None) -> tuple[list[dict], list[dict], list[dict]]:
    """Build strictly isolated prompt messages containing ONLY the caller's
    authorized active projects and visible peers (never leaking unauthorized
    projects or out-of-org accounts)."""
    projects = [p for p in visible_projects_for(actor, user) if p.get("status") != "archived"]
    directory = active_member_directory(actor, user)
    info = today_info()

    proj_lines = []
    for p in projects:
        alias = f"（别名：{p['aliases']}）" if p.get("aliases") else ""
        mems = "、".join(
            f"{m['username']}({m['note']})" if m.get("note") else m["username"]
            for m in (p.get("members") or [])
        ) or "无成员"
        proj_lines.append(f"- id={p['id']} 名称={p['name']}{alias} 组织={p['org_name']} 成员=[{mems}]")
    mem_lines = [
        f"- {m['username']}" + (f"（{m['note']}）" if m.get("note") else "")
        for m in directory
    ]
    default_proj = next((p for p in projects if int(p["id"]) == default_project_id), None) if default_project_id else None
    default_hint = f"\n当前界面默认选中的项目：id={default_proj['id']} 名称={default_proj['name']}（若用户输入未提及其他项目，可归入此项目）。" if default_proj else ""

    system_prompt = (
        "你是团队待办解析器。把用户的一段自然语言拆成 1 到多条结构化待办草稿，只输出纯 JSON，禁止输出 markdown 围栏或多余解释。\n"
        f"当前日期（{info['timezone']}）：{info['today']} {info['weekday']}。\n"
        f"当前发起人账号：{actor}。\n"
        "可见项目列表：\n"
        + ("\n".join(proj_lines) if proj_lines else "（无项目）")
        + "\n可见成员列表（username 与岗位别名）：\n"
        + ("\n".join(mem_lines) if mem_lines else "（无成员）")
        + default_hint
        + "\n输出 JSON 格式："
        '{"items":[{"title":"简明任务标题(<=120字)","assignee":"必须为上述成员的精确username，不确定留空串","project":"匹配上述项目的精确id或名称，无匹配留空串","priority":"high或normal或low","due_date":"YYYY-MM-DD或空串","description":"补充说明或空串"}]}'
        "\n规则：\n"
        "1. 一句话涉及多人或多件事时拆成多条 items。\n"
        "2. 称呼/岗位别名必须映射到对应精确 username；不要编造不在列表中的人或项目。\n"
        "3. 相对时间（明天/后天/本周五/下周一/月底等）按东八区当前日期换算成 YYYY-MM-DD。\n"
        "4. 提到紧急/加急/高优/马上则 priority=high，不急/低优则 low，否则 normal。"
    )
    return [{"role": "system", "content": system_prompt}, {"role": "user", "content": text}], projects, directory


def _match_visible_member(raw: str, directory: list[dict]) -> str:
    candidate = str(raw or "").strip()
    if not candidate:
        return ""
    for m in directory:
        if m["username"] == candidate:
            return m["username"]
    low = candidate.lower()
    for m in directory:
        if m["username"].lower() == low:
            return m["username"]
    # Match unique alias/note token
    matches = [
        m["username"]
        for m in directory
        if low in str(m.get("note") or "").lower() or low in m["username"].lower()
    ]
    return matches[0] if len(matches) == 1 else ""


def todo_parse_dispatch(actor: str, user: dict | None, body: dict, llm_caller=None) -> tuple[int, dict]:
    """POST /v1/op/todos/parse (REQ-019): parse natural language into validated
    preview drafts without writing to SQLite."""
    if not has_capability(actor, user, "tab.todos"):
        audit({"kind": "todo", "op": "parse", "account": actor, "result": "denied", "need": "tab.todos"})
        return 403, {"ok": False, "error": "this account has no tab.todos"}

    raw_text = str(body.get("text") or "").strip()
    if not raw_text:
        return 400, {"ok": False, "error": "text is required"}
    if len(raw_text) > 2000:
        return 400, {"ok": False, "error": "text must be at most 2000 characters"}

    default_pid = None
    if body.get("default_project_id") not in (None, "", "none"):
        try:
            default_pid = int(body.get("default_project_id"))
        except (TypeError, ValueError):
            default_pid = None

    messages, projects, directory = build_todo_parse_messages(actor, user, raw_text, default_pid)
    caller = llm_caller or _call_local_llm_parse
    result, err = caller(messages)
    if err or not result:
        audit({"kind": "todo", "op": "parse", "account": actor, "result": "error", "error": str(err or "engine error")[:160]})
        return 503, {"ok": False, "error": f"AI 解析暂不可用：{err or '本地模型未响应'}，可切换手动填写"}

    usage = result.get("usage")
    if isinstance(usage, dict):
        add_usage(actor, usage.get("prompt_tokens", 0), usage.get("completion_tokens", 0))

    parsed = extract_json_payload(result.get("content", ""))
    raw_items = parsed.get("items") if isinstance(parsed, dict) else parsed if isinstance(parsed, list) else None
    if not isinstance(raw_items, list) or len(raw_items) == 0:
        audit({"kind": "todo", "op": "parse", "account": actor, "result": "error", "error": "invalid_json"})
        return 422, {"ok": False, "error": "模型未返回有效的待办结构，请重试或切换手动填写"}

    proj_by_id = {int(p["id"]): p for p in projects}
    drafts = []
    with TODOS_LOCK:
        conn = _todos_conn()
        try:
            for item in raw_items[:20]:
                if not isinstance(item, dict):
                    continue
                issues = []
                title = str(item.get("title") or "").strip()[:120]
                if not title:
                    issues.append("缺少标题")
                description = str(item.get("description") or "").strip()[:2000]
                priority = str(item.get("priority") or "normal").strip().lower()
                if priority not in TODO_PRIORITIES:
                    priority = "normal"

                due_raw = str(item.get("due_date") or "").strip()
                due_date, due_err = _validate_due_date(due_raw)
                if due_err:
                    due_date = None
                    issues.append(f"截止日期「{due_raw}」格式无效，请手动选择")

                proj_raw = item.get("project") if item.get("project") not in (None, "") else item.get("project_id")
                project_id = None
                project_name = None
                if proj_raw not in (None, ""):
                    p_ref, p_code, p_err = _resolve_project_ref(conn, proj_raw, actor, user, require_active=True)
                    if isinstance(p_ref, dict) and int(p_ref["id"]) in proj_by_id:
                        project_id = int(p_ref["id"])
                        project_name = p_ref["name"]
                    elif p_ref != "NONE" and p_err:
                        issues.append(f"项目「{proj_raw}」未匹配或无权限，请手动选择")

                assignee_raw = str(item.get("assignee") or "").strip()
                assignee = _match_visible_member(assignee_raw, directory)
                if not assignee:
                    if assignee_raw:
                        issues.append(f"未在可见成员中找到「{assignee_raw}」，请手动选择负责人")
                    else:
                        issues.append("未识别负责人，请手动选择")
                elif project_id is not None:
                    proj_members = {m["username"] for m in (proj_by_id[project_id].get("members") or [])}
                    if assignee not in proj_members:
                        issues.append(f"「{assignee}」不在项目「{project_name}」授权成员中，请调整项目或负责人")

                drafts.append(
                    {
                        "title": title,
                        "description": description,
                        "assignee": assignee,
                        "project_id": project_id,
                        "project_name": project_name,
                        "priority": priority,
                        "due_date": due_date or "",
                        "issues": issues,
                    }
                )
        finally:
            conn.close()

    if not drafts:
        return 422, {"ok": False, "error": "未解析出可用待办条目，请换一种说法或切换手动填写"}

    audit({"kind": "todo", "op": "parse", "account": actor, "count": len(drafts), "result": "ok"})
    return 200, {"ok": True, "items": drafts, "model": result.get("model") or ""}


# ── remote MCP server & personal MCP tokens (REQ-018) ──────────────────────
def _load_mcp_tokens() -> dict:
    data = _read_json(MCP_TOKENS, {})
    return data if isinstance(data, dict) else {}


def _save_mcp_tokens(data: dict) -> None:
    STATE.mkdir(parents=True, exist_ok=True)
    _write_json(MCP_TOKENS, data)
    try:
        os.chmod(MCP_TOKENS, 0o600)
    except Exception:
        pass


def mcp_endpoint_url() -> str:
    return f"{PUBLIC_CHAT_BASE.rstrip('/')}/mcp"


def mcp_token_status(username: str) -> dict:
    with MCP_TOKEN_LOCK:
        row = _load_mcp_tokens().get(username)
    if not isinstance(row, dict) or not row.get("hash"):
        return {"ok": True, "active": False, "url": mcp_endpoint_url()}
    return {
        "ok": True,
        "active": True,
        "prefix": row.get("prefix") or "",
        "createdAt": row.get("createdAt"),
        "lastUsedAt": row.get("lastUsedAt"),
        "url": mcp_endpoint_url(),
    }


def mcp_token_rotate(username: str) -> dict:
    """Issue or rotate the caller's personal MCP token. Only SHA-256 is stored."""
    plaintext = "sdmcp_" + secrets.token_urlsafe(32)
    now = int(time.time())
    prefix = plaintext[:12] + "…"
    with MCP_TOKEN_LOCK:
        tokens = _load_mcp_tokens()
        tokens[username] = {
            "hash": token_hash(plaintext),
            "prefix": prefix,
            "createdAt": now,
            "lastUsedAt": None,
        }
        _save_mcp_tokens(tokens)
    audit({"kind": "mcp", "op": "token-rotate", "account": username, "result": "ok"})
    return {
        "ok": True,
        "active": True,
        "token": plaintext,
        "prefix": prefix,
        "createdAt": now,
        "lastUsedAt": None,
        "url": mcp_endpoint_url(),
    }


def mcp_token_revoke(username: str) -> dict:
    with MCP_TOKEN_LOCK:
        tokens = _load_mcp_tokens()
        existed = username in tokens
        if existed:
            tokens.pop(username, None)
            _save_mcp_tokens(tokens)
    audit({"kind": "mcp", "op": "token-revoke", "account": username, "existed": existed, "result": "ok"})
    return {"ok": True, "active": False, "url": mcp_endpoint_url()}


def resolve_mcp_bearer(auth_header: str) -> tuple[str, dict] | None:
    """Authenticate `Authorization: Bearer <token>` against stored SHA-256 hashes."""
    header = str(auth_header or "").strip()
    if not header.lower().startswith("bearer "):
        return None
    supplied = header[7:].strip()
    if not supplied:
        return None
    supplied_hash = token_hash(supplied)
    matched_user = None
    with MCP_TOKEN_LOCK:
        tokens = _load_mcp_tokens()
        for uname, row in tokens.items():
            if isinstance(row, dict) and row.get("hash") and hmac.compare_digest(str(row["hash"]), supplied_hash):
                matched_user = uname
                row["lastUsedAt"] = int(time.time())
                tokens[uname] = row
                _save_mcp_tokens(tokens)
                break
    if not matched_user:
        return None
    users = load_users()
    user = users.get(matched_user)
    if not isinstance(user, dict) or user.get("status") != "active":
        return None
    return matched_user, user


MCP_TOOLS = [
    {
        "name": "team_projects",
        "description": "获取当前账号有权限参与的组织与项目列表（含项目 ID、名称、所属组织、别名 aliases、状态及项目成员 username/note）与东八区当前日期星期。",
        "inputSchema": {"type": "object", "additionalProperties": False, "properties": {}},
    },
    {
        "name": "team_members",
        "description": "获取当前账号可见的已激活团队成员列表（含账号名 username 与岗位/称呼别名 note；普通成员仅见同项目协作成员）以及东八区当前日期与星期。",
        "inputSchema": {"type": "object", "additionalProperties": False, "properties": {}},
    },
    {
        "name": "team_todo_list",
        "description": "查询团队待办事项。可按视角（mine/created/all）、状态（open/done/all）、项目（ID/名称/别名/none）、关键词、负责人筛选；默认附带回执文字与附件清单（id/filename/size）及待我确认接收的转交任务，支持 unsynced_only=true 仅拉未同步条目。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "scope": {"type": "string", "enum": ["mine", "created", "all"]},
                "status": {"type": "string", "enum": ["open", "done", "all"]},
                "project": {"type": "string"},
                "keyword": {"type": "string"},
                "assignee": {"type": "string"},
                "include_replies": {"type": "boolean"},
                "unsynced_only": {"type": "boolean"},
            },
        },
    },
    {
        "name": "team_todo_create",
        "description": "创建并指派团队待办（支持单条或 items 批量）。【强制安全与项目归属规则】1) 每次派活前必须询问用户是否关联某个具体项目（提供可用项目清单）或传 project='none' 作为普通办公任务；2) 未获得用户明确确认前禁止传 confirmed=true，默认仅干跑校验并返回预览与可用项目清单不写库。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "title": {"type": "string"},
                "assignee": {"type": "string"},
                "project": {"type": "string"},
                "description": {"type": "string"},
                "priority": {"type": "string", "enum": ["high", "normal", "low"]},
                "due_date": {"type": "string"},
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "additionalProperties": False,
                        "required": ["title", "assignee"],
                        "properties": {
                            "title": {"type": "string"},
                            "assignee": {"type": "string"},
                            "project": {"type": "string"},
                            "description": {"type": "string"},
                            "priority": {"type": "string", "enum": ["high", "normal", "low"]},
                            "due_date": {"type": "string"},
                        },
                    },
                },
                "confirmed": {"type": "boolean"},
            },
        },
    },
    {
        "name": "team_todo_update",
        "description": "更新或删除已有团队待办：提交/补充回执（reply_text/reply_summary，完成任务必须有非空回执文字或至少1个附件）、发起/接收/退回/撤回转交（transfer_to / transfer_action）、回写 synced_ref 去重编号；创建人或管理员可改派/编辑/重开/删除（delete=true 须配合 confirmed=true）。普通员工禁止编辑/删除或绕过确认直接改派。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["id"],
            "properties": {
                "id": {"type": "integer"},
                "status": {"type": "string", "enum": ["open", "in_progress", "done"]},
                "assignee": {"type": "string"},
                "project": {"type": "string"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "priority": {"type": "string", "enum": ["high", "normal", "low"]},
                "due_date": {"type": "string"},
                "reply_text": {"type": "string"},
                "reply_summary": {"type": "string"},
                "synced_ref": {"type": "string"},
                "transfer_to": {"type": "string"},
                "transfer_note": {"type": "string"},
                "transfer_action": {"type": "string", "enum": ["transfer", "accept", "reject", "cancel"]},
                "delete": {"type": "boolean"},
                "confirmed": {"type": "boolean"},
            },
        },
    },
    {
        "name": "team_attachment_read",
        "description": "读取指定待办或项目需求/Bug 附件的内容（严格校验当前账号的项目与任务可见权限）：.txt/.md/.csv/.json/.log 返回纯文本，.xlsx 自动提取各工作表内容，图片/二进制返回元信息与受控下载路径。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["id"],
            "properties": {
                "id": {"type": "integer"},
                "kind": {"type": "string", "enum": ["todo", "project_item"]},
            },
        },
    },
    {
        "name": "team_project_inbox",
        "description": "拉取指定项目（或全部已授权项目）的「待审核需求 / Bug / 关联待办与回执」收件箱。默认 ready_only=true 仅拉取就绪项（待审核需求/Bug 及已完成带回执的关联待办）；传 unsynced_only=true 可过滤已同步到代码仓需求池的条目。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "project": {"type": "string"},
                "kind": {"type": "string", "enum": ["all", "requirement", "bug", "todo"]},
                "status": {"type": "string", "enum": ["all", "pending", "accepted", "done", "rejected"]},
                "ready_only": {"type": "boolean"},
                "unsynced_only": {"type": "boolean"},
            },
        },
    },
    {
        "name": "team_project_item_update",
        "description": "更新项目需求或 Bug 条目的处理状态与回写结果（仅管理员或项目负责人）：入池时置 accepted 并写 synced_ref，上线修复后置 done 并写 resolution_note，或驳回置 rejected。",
        "inputSchema": {
            "type": "object",
            "additionalProperties": False,
            "required": ["id"],
            "properties": {
                "id": {"type": "integer"},
                "status": {"type": "string", "enum": ["pending", "accepted", "done", "rejected"]},
                "resolution_note": {"type": "string"},
                "synced_ref": {"type": "string"},
            },
        },
    },
]


def _mcp_tool_result(data: dict, *, is_error: bool = False, text_summary: str | None = None) -> dict:
    txt = text_summary if text_summary is not None else json.dumps(data, ensure_ascii=False, indent=2)
    return {
        "content": [{"type": "text", "text": txt}],
        "structuredContent": data,
        "isError": is_error,
    }


def _mcp_execute_tool(actor: str, user: dict | None, name: str, args: dict) -> dict:
    args = args if isinstance(args, dict) else {}

    if not has_capability(actor, user, "tab.todos"):
        audit({"kind": "mcp", "op": name, "account": actor, "result": "denied", "status": 403, "need": "tab.todos"})
        return _mcp_tool_result({"ok": False, "status": 403, "error": "this account has no tab.todos"}, is_error=True, text_summary="[403] this account has no tab.todos")

    if name == "team_projects":
        res = op_projects(actor, user)
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok"})
        return _mcp_tool_result(res)

    if name == "team_members":
        res = op_members(actor, user)
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok"})
        return _mcp_tool_result(res)

    if name == "team_todo_list":
        payload = {
            "action": "list",
            "scope": args.get("scope") or "mine",
            "status": args.get("status") or "open",
            "include_replies": args.get("include_replies", True) is not False,
        }
        if args.get("unsynced_only") is True:
            payload["unsynced_only"] = True
        for k in ("project", "keyword", "assignee"):
            if args.get(k):
                payload[k] = args[k]
        code, res = todo_dispatch(actor, user, payload)
        if code >= 400:
            audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
            return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "error")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'error')}")
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok", "count": len(res.get("todos") or [])})
        return _mcp_tool_result(res)

    if name == "team_todo_create":
        top_proj = str(args.get("project") or "").strip()
        if isinstance(args.get("items"), list) and len(args["items"]) > 0:
            drafts = [
                {
                    "title": str((e or {}).get("title") or "").strip(),
                    "assignee": str((e or {}).get("assignee") or "").strip(),
                    "description": str((e or {}).get("description") or "").strip(),
                    "priority": str((e or {}).get("priority") or "normal").strip() or "normal",
                    "due_date": "" if (e or {}).get("due_date") is None else str((e or {}).get("due_date")).strip(),
                    "project": top_proj if (e or {}).get("project") is None else str((e or {}).get("project")).strip(),
                }
                for e in args["items"]
            ]
        elif args.get("title") is not None or args.get("assignee") is not None:
            drafts = [
                {
                    "title": str(args.get("title") or "").strip(),
                    "assignee": str(args.get("assignee") or "").strip(),
                    "description": str(args.get("description") or "").strip(),
                    "priority": str(args.get("priority") or "normal").strip() or "normal",
                    "due_date": "" if args.get("due_date") is None else str(args.get("due_date")).strip(),
                    "project": top_proj,
                }
            ]
        else:
            return _mcp_tool_result({"ok": False, "status": 400, "error": "title+assignee or items required"}, is_error=True)

        confirmed = args.get("confirmed") is True
        previews = []
        for idx, draft in enumerate(drafts, start=1):
            code, chk = todo_dispatch(actor, user, {"action": "create", "dryRun": True, **draft})
            if code >= 400:
                audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
                return _mcp_tool_result({"ok": False, "status": code, "error": f"item {idx}: {chk.get('error', 'invalid')}"}, is_error=True, text_summary=f"[{code}] {chk.get('error', 'invalid')}")
            previews.append(chk.get("preview"))
        if not confirmed:
            vis_projs = [
                {"id": p["id"], "name": p["name"], "org_name": p["org_name"], "aliases": p["aliases"]}
                for p in visible_projects_for(actor, user)
                if p.get("status") != "archived"
            ]
            undecided = bool(vis_projs) and any(
                not str(d.get("project") or "").strip() for d in drafts
            )
            hint_lines = ["待确认预览（尚未写入，确认后请传 confirmed=true）：", json.dumps(previews, ensure_ascii=False, indent=2)]
            if undecided:
                proj_names = "、".join(f"#{p['id']} {p['name']}" for p in vis_projs)
                hint_lines.append(f"【必问项目归属】以上条目尚未指定是否关联项目。请向用户确认关联哪一个项目（可选：{proj_names}），或明确传 project='none' 作为普通办公任务。")
            return _mcp_tool_result(
                {
                    "ok": True,
                    "dryRun": True,
                    "needsConfirmation": True,
                    "project_decision_required": undecided,
                    "available_projects": vis_projs,
                    "preview": previews,
                    "created": [],
                },
                text_summary="\n".join(hint_lines),
            )
        created = []
        for draft in drafts:
            code, res = todo_dispatch(actor, user, {"action": "create", **draft})
            if code >= 400:
                return _mcp_tool_result({"ok": False, "status": code, "created": created, "error": res.get("error", "create failed")}, is_error=True)
            created.append(res.get("todo"))
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok", "created": len(created)})
        return _mcp_tool_result({"ok": True, "dryRun": False, "needsConfirmation": False, "created": created})

    if name == "team_todo_update":
        if args.get("delete") is True:
            todo_id = args.get("id")
            if args.get("confirmed") is not True:
                return _mcp_tool_result(
                    {"ok": True, "action": "delete", "id": todo_id, "dryRun": True, "needsConfirmation": True, "message": f"待确认删除 #{todo_id}，请先征得用户同意后再传 delete=true, confirmed=true"},
                )
            code, res = todo_dispatch(actor, user, {"action": "delete", "id": todo_id})
            if code >= 400:
                audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
                return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "delete failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'delete failed')}")
            audit({"kind": "mcp", "op": name, "account": actor, "action": "delete", "result": "ok"})
            return _mcp_tool_result(res)
        t_act = str(args.get("transfer_action") or "").strip().lower()
        if t_act in ("transfer", "accept", "reject", "cancel") or args.get("transfer_to"):
            op_map = {
                "transfer": "transfer",
                "accept": "accept_transfer",
                "reject": "reject_transfer",
                "cancel": "cancel_transfer",
                "": "transfer",
            }
            t_payload = {"action": op_map[t_act], "id": args.get("id")}
            if args.get("transfer_to"):
                t_payload["to"] = args["transfer_to"]
            if args.get("transfer_note"):
                t_payload["note"] = args["transfer_note"]
            code, res = todo_dispatch(actor, user, t_payload)
            if code >= 400:
                audit({"kind": "mcp", "op": name, "account": actor, "action": t_payload["action"], "result": "denied" if code == 403 else "error", "status": code})
                return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "transfer failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'transfer failed')}")
            audit({"kind": "mcp", "op": name, "account": actor, "action": t_payload["action"], "result": "ok"})
            return _mcp_tool_result(res)
        payload = {"action": "update", "id": args.get("id")}
        for field in ("status", "assignee", "project", "title", "description", "priority", "due_date", "reply_text", "reply_summary", "synced_ref"):
            if field in args and args[field] is not None:
                payload[field] = args[field]
        code, res = todo_dispatch(actor, user, payload)
        if code >= 400:
            audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
            return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "update failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'update failed')}")
        audit({"kind": "mcp", "op": name, "account": actor, "action": "update", "result": "ok"})
        return _mcp_tool_result(res)

    if name == "team_attachment_read":
        code, res = todo_attachments_dispatch(actor, user, {"action": "read", "id": args.get("id"), "kind": args.get("kind") or "todo"})
        if code >= 400:
            audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
            return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "read failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'read failed')}")
        audit({"kind": "mcp", "op": name, "account": actor, "attId": args.get("id"), "result": "ok"})
        return _mcp_tool_result(res)

    if name == "team_project_inbox":
        payload = {
            "action": "inbox",
            "kind": args.get("kind") or "all",
            "status": args.get("status") or "all",
            "ready_only": args.get("ready_only", True) is not False,
            "unsynced_only": args.get("unsynced_only") is True,
        }
        if args.get("project"):
            payload["project"] = args["project"]
        code, res = project_items_dispatch(actor, user, payload)
        if code >= 400:
            audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
            return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "inbox failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'inbox failed')}")
        audit({"kind": "mcp", "op": name, "account": actor, "result": "ok", "items": len(res.get("items") or []), "todos": len(res.get("linkedTodos") or [])})
        return _mcp_tool_result(res)

    if name == "team_project_item_update":
        payload = {"action": "update", "id": args.get("id")}
        for field in ("status", "resolution_note", "synced_ref"):
            if field in args and args[field] is not None:
                payload[field] = args[field]
        code, res = project_items_dispatch(actor, user, payload)
        if code >= 400:
            audit({"kind": "mcp", "op": name, "account": actor, "result": "denied" if code == 403 else "error", "status": code})
            return _mcp_tool_result({"ok": False, "status": code, "error": res.get("error", "update failed")}, is_error=True, text_summary=f"[{code}] {res.get('error', 'update failed')}")
        audit({"kind": "mcp", "op": name, "account": actor, "itemId": args.get("id"), "result": "ok"})
        return _mcp_tool_result(res)

    return _mcp_tool_result({"ok": False, "status": 404, "error": f"unknown tool {name}"}, is_error=True)


def mcp_handle_rpc(actor: str, user: dict | None, body) -> tuple[int, dict | None]:
    """Handle one MCP JSON-RPC 2.0 request over Streamable HTTP."""
    if not isinstance(body, dict) or body.get("jsonrpc") != "2.0" or not isinstance(body.get("method"), str):
        return 400, {"jsonrpc": "2.0", "id": body.get("id") if isinstance(body, dict) else None, "error": {"code": -32600, "message": "Invalid JSON-RPC 2.0 request"}}
    method = body["method"]
    req_id = body.get("id")
    params = body.get("params") if isinstance(body.get("params"), dict) else {}

    if method.startswith("notifications/") or ("id" not in body):
        return 202, None

    if method == "initialize":
        client_ver = str(params.get("protocolVersion") or MCP_PROTOCOL_VERSION)
        proto = client_ver if client_ver in ("2025-03-26", "2024-11-05") else MCP_PROTOCOL_VERSION
        audit({"kind": "mcp", "op": "initialize", "account": actor, "result": "ok"})
        return 200, {
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": proto,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "spark-dash-gateway", "version": MCP_SERVER_VERSION},
            },
        }
    if method == "ping":
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": {}}
    if method == "tools/list":
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": {"tools": MCP_TOOLS}}
    if method == "tools/call":
        tool_name = str(params.get("name") or "").strip()
        tool_args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
        if not tool_name:
            return 200, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32602, "message": "missing tool name"}}
        result = _mcp_execute_tool(actor, user, tool_name, tool_args)
        return 200, {"jsonrpc": "2.0", "id": req_id, "result": result}

    return 200, {"jsonrpc": "2.0", "id": req_id, "error": {"code": -32601, "message": f"method not found: {method}"}}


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
                # The panel hides what a group may not see; the gateway refuses it
                # anyway, because a client can be edited and a token cannot.
                need = OP_CAPS.get(op)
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
                "capabilities": capabilities_for(username, user),
                "groups": groups_of(username),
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
                    users.pop(target)
                    save_users(users)
                    sessions = prune_sessions(load_sessions())
                    sessions = {k: v for k, v in sessions.items() if v.get("username") != target}
                    _write_json(SESSIONS, sessions)
                    audit({"kind": "admin", "op": "account-deleted", "account": target})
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
            code, payload = admin_projects_dispatch(body)
            return self._send(code, payload)
        if op == "groups":
            action = str(body.get("action") or "list")
            if action == "save":
                out = group_upsert(body)
                audit({"kind": "admin", "op": "group-save", "group": out.get("id"), "result": "ok" if out.get("ok") else "error"})
                return self._send(200 if out.get("ok") else 400, out)
            if action == "delete":
                out = group_delete(str(body.get("id") or ""))
                audit({"kind": "admin", "op": "group-deleted", "group": str(body.get("id") or ""), "result": "ok"})
                return self._send(200, out)
            if action == "assign":
                target = str(body.get("username") or "").strip()
                if target not in load_users():
                    return self._send(404, {"ok": False, "error": "unknown account"})
                out = assign_groups(target, body.get("groups") or [])
                audit({"kind": "admin", "op": "group-assign", "account": target, "groups": out.get("groups") and [g["id"] for g in out["groups"] if target in g["members"]], "result": "ok"})
                return self._send(200, out)
            return self._send(200, groups_public())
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


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        sys.exit(0)
