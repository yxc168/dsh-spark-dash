"""Read-only Spark host, recipe, engine, dashboard metrics, and usage operations."""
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
from storage import load_usage, op_sites, usage_days, usage_public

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
