"""Async Feishu custom-bot Webhook notifications with strict secret masking (REQ-025).

Security guarantees:
- Stored in `~/.spark-dash-gateway/notify.json` with `0600` file permissions.
- Full Webhook URLs and signing secrets are NEVER returned to clients and NEVER
  written to audit.log or stdout/stderr; only masked URLs + configured flags.
- Notifications run asynchronously on daemon threads with <= 5s timeout so
  network errors or timeouts NEVER block or fail primary business operations.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from config import NOTIFY_CONFIG, NOTIFY_LOCK
from storage import _read_json, _write_json, audit

NOTIFY_TIMEOUT_SECONDS = 5


def mask_webhook(url: str) -> str:
    """Return a non-sensitive masked preview of a webhook URL (never the full token)."""
    raw = str(url or "").strip()
    if not raw:
        return ""
    try:
        parsed = urllib.parse.urlparse(raw)
        host = parsed.netloc or ""
        tail = raw[-4:] if len(raw) >= 8 else "****"
        return f"{parsed.scheme}://{host}/.../****{tail}"
    except Exception:
        return "****"


def _validate_webhook_url(url: str) -> tuple[str | None, str | None]:
    raw = str(url or "").strip()
    if not raw:
        return "", None
    if not re.match(r"^https?://[^\s]{8,400}$", raw, flags=re.I):
        return None, "webhook must be a valid http(s):// URL"
    return raw, None


def load_notify_config() -> dict:
    with NOTIFY_LOCK:
        raw = _read_json(NOTIFY_CONFIG, {})
    if not isinstance(raw, dict):
        raw = {}
    glob = raw.get("global") if isinstance(raw.get("global"), dict) else {}
    projs = raw.get("projects") if isinstance(raw.get("projects"), dict) else {}
    return {
        "global": {
            "webhook": str(glob.get("webhook") or ""),
            "secret": str(glob.get("secret") or ""),
            "enabled": bool(glob.get("enabled", False)),
        },
        "projects": {
            str(k): {
                "webhook": str(v.get("webhook") or ""),
                "secret": str(v.get("secret") or ""),
                "enabled": bool(v.get("enabled", True)),
            }
            for k, v in projs.items()
            if isinstance(v, dict)
        },
    }


def save_notify_config(cfg: dict) -> None:
    with NOTIFY_LOCK:
        _write_json(NOTIFY_CONFIG, cfg)
        try:
            os.chmod(NOTIFY_CONFIG, 0o600)
        except OSError:
            pass


def _entry_public(entry: dict | None) -> dict:
    e = entry if isinstance(entry, dict) else {}
    wh = str(e.get("webhook") or "")
    sec = str(e.get("secret") or "")
    return {
        "enabled": bool(e.get("enabled", False)),
        "configured": bool(wh),
        "maskedUrl": mask_webhook(wh),
        "hasSecret": bool(sec),
    }


def notify_public(cfg: dict | None = None) -> dict:
    data = cfg if isinstance(cfg, dict) else load_notify_config()
    return {
        "global": _entry_public(data.get("global")),
        "projects": {str(pid): _entry_public(entry) for pid, entry in (data.get("projects") or {}).items()},
    }


def feishu_sign(timestamp: int, secret: str) -> str:
    """Standard Feishu custom-bot HMAC-SHA256 signature."""
    string_to_sign = f"{int(timestamp)}\n{secret}"
    digest = hmac.new(string_to_sign.encode("utf-8"), digestmod=hashlib.sha256).digest()
    return base64.b64encode(digest).decode("utf-8")


def resolve_notify_target(project_id: int | str | None = None, cfg: dict | None = None) -> dict | None:
    """Project-specific enabled webhook wins; otherwise fall back to enabled global webhook."""
    data = cfg if isinstance(cfg, dict) else load_notify_config()
    if project_id is not None and str(project_id).strip():
        proj_entry = (data.get("projects") or {}).get(str(project_id))
        if isinstance(proj_entry, dict) and proj_entry.get("enabled") and proj_entry.get("webhook"):
            return {"scope": f"project:{project_id}", **proj_entry}
    glob = data.get("global") or {}
    if glob.get("enabled") and glob.get("webhook"):
        return {"scope": "global", **glob}
    return None


def build_feishu_payload(event: str, data: dict, *, secret: str = "", now_ts: int | None = None) -> dict:
    """Build a clean Feishu text payload without ever leaking attachment bodies or secrets."""
    project = str(data.get("project_name") or "").strip()
    proj_prefix = f"[{project}] " if project else ""
    title = str(data.get("title") or "").strip()[:120]
    actor = str(data.get("actor") or "").strip()
    assignee = str(data.get("assignee") or "").strip()
    due = str(data.get("due_date") or "").strip()

    lines: list[str] = []
    if event == "todo_created":
        lines.append(f"📋 新建待办：{proj_prefix}{title}")
        if assignee:
            lines.append(f"负责人：{assignee}" + (f" · 发起人：{actor}" if actor else ""))
        if due:
            lines.append(f"截止日期：{due}")
    elif event == "todo_transfer":
        stage = str(data.get("stage") or "transfer")
        stage_label = {"transfer": "发起转交", "accept": "已接收转交", "reject": "已退回转交"}.get(stage, "转交动态")
        lines.append(f"🔁 待办{stage_label}：{proj_prefix}{title}")
        to_user = str(data.get("to") or assignee or "")
        lines.append(f"操作人：{actor}" + (f" → {to_user}" if to_user else ""))
    elif event == "todo_completed":
        lines.append(f"✅ 待办已完成并提交回执：{proj_prefix}{title}")
        lines.append(f"完成人：{actor or assignee}" + (f" · 发起人：{data.get('creator')}" if data.get("creator") else ""))
    elif event == "project_item_created":
        kind_zh = "Bug 反馈" if data.get("kind") == "bug" else "待审核需求"
        lines.append(f"📌 新增{kind_zh}：{proj_prefix}{title}")
        if actor:
            lines.append(f"提报人：{actor}")
    elif event == "test":
        lines.append(f"🔔 Spark 协作平台飞书通知测试成功{f'（{project}）' if project else ''}")
    else:
        lines.append(f"🔔 协作动态：{proj_prefix}{title}")

    payload: dict = {"msg_type": "text", "content": {"text": "\n".join(lines)}}
    if secret:
        ts = int(now_ts if now_ts is not None else time.time())
        payload["timestamp"] = str(ts)
        payload["sign"] = feishu_sign(ts, secret)
    return payload


def send_feishu_webhook(
    webhook_url: str,
    payload: dict,
    *,
    timeout: float = NOTIFY_TIMEOUT_SECONDS,
    sender=None,
) -> tuple[bool, str]:
    """Send JSON POST with <= 5s timeout. Never returns or logs raw webhook URL."""
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    if sender is not None:
        return sender(webhook_url, body, timeout)
    req = urllib.request.Request(
        webhook_url,
        data=body,
        headers={"Content-Type": "application/json; charset=utf-8"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=min(float(timeout), 5.0)) as resp:
            raw = resp.read(2048).decode("utf-8", errors="replace")
            if 200 <= resp.status < 300:
                try:
                    parsed = json.loads(raw)
                    if isinstance(parsed, dict) and parsed.get("code") not in (None, 0):
                        return False, f"feishu code {parsed.get('code')}: {str(parsed.get('msg') or '')[:120]}"
                except Exception:
                    pass
                return True, "ok"
            return False, f"HTTP {resp.status}"
    except urllib.error.HTTPError as exc:
        return False, f"HTTP {exc.code}"
    except Exception as exc:
        return False, str(exc)[:160]


def notify_event_async(event: str, data: dict, project_id: int | str | None = None, *, sender=None) -> bool:
    """Spawn a daemon thread to deliver a Feishu notification without blocking caller."""
    target = resolve_notify_target(project_id)
    if not target:
        return False
    payload = build_feishu_payload(event, data, secret=target.get("secret") or "")
    webhook_url = target["webhook"]
    scope = target["scope"]

    def _worker():
        ok, detail = send_feishu_webhook(webhook_url, payload, timeout=NOTIFY_TIMEOUT_SECONDS, sender=sender)
        audit({"kind": "notify", "event": event, "scope": scope, "ok": ok, "detail": detail[:120]})

    thread = threading.Thread(target=_worker, name=f"notify-{event}", daemon=True)
    thread.start()
    return True


def admin_notify_dispatch(body: dict, *, sender=None) -> tuple[int, dict]:
    action = str((body or {}).get("action") or "get").strip()
    if action not in ("get", "save", "delete", "test"):
        return 400, {"ok": False, "error": f"unknown notify action '{action}'"}

    cfg = load_notify_config()
    if action == "get":
        return 200, {"ok": True, "notify": notify_public(cfg)}

    pid_raw = body.get("project_id")
    pid = str(pid_raw).strip() if pid_raw is not None and str(pid_raw).strip() else ""

    if action == "delete":
        if pid:
            cfg["projects"].pop(pid, None)
        else:
            cfg["global"] = {"webhook": "", "secret": "", "enabled": False}
        save_notify_config(cfg)
        audit({"kind": "admin", "op": "notify-delete", "scope": f"project:{pid}" if pid else "global"})
        return 200, {"ok": True, "notify": notify_public(cfg)}

    if action == "save":
        existing = cfg["projects"].get(pid, {}) if pid else cfg["global"]
        raw_url = body.get("webhook")
        if raw_url is not None and str(raw_url).strip() != "":
            clean_url, err = _validate_webhook_url(str(raw_url))
            if err:
                return 400, {"ok": False, "error": err}
            next_url = clean_url
        else:
            next_url = str(existing.get("webhook") or "")

        if body.get("clear_secret") is True:
            next_secret = ""
        elif body.get("secret") is not None and str(body.get("secret")).strip() != "":
            next_secret = str(body.get("secret")).strip()[:200]
        else:
            next_secret = str(existing.get("secret") or "")

        enabled = bool(body.get("enabled", True if next_url else False))
        entry = {"webhook": next_url, "secret": next_secret, "enabled": enabled}
        if pid:
            cfg["projects"][pid] = entry
        else:
            cfg["global"] = entry
        save_notify_config(cfg)
        audit({"kind": "admin", "op": "notify-save", "scope": f"project:{pid}" if pid else "global", "enabled": enabled, "configured": bool(next_url)})
        return 200, {"ok": True, "notify": notify_public(cfg)}

    # action == "test"
    target = resolve_notify_target(pid if pid else None, cfg=cfg)
    if pid and pid in cfg["projects"] and cfg["projects"][pid].get("webhook"):
        target = {"scope": f"project:{pid}", **cfg["projects"][pid]}
    elif not pid and cfg["global"].get("webhook"):
        target = {"scope": "global", **cfg["global"]}
    if not target or not target.get("webhook"):
        return 400, {"ok": False, "error": "no webhook configured for this target"}

    payload = build_feishu_payload("test", {"project_name": str(body.get("project_name") or "")}, secret=target.get("secret") or "")
    ok, detail = send_feishu_webhook(target["webhook"], payload, timeout=NOTIFY_TIMEOUT_SECONDS, sender=sender)
    audit({"kind": "admin", "op": "notify-test", "scope": target["scope"], "ok": ok, "detail": detail[:120]})
    return (200 if ok else 502), {"ok": ok, "detail": detail, "scope": target["scope"]}
