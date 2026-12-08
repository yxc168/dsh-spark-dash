"""Shared constants, file paths, locks, and RBAC vocabulary for spark-dash-gateway."""
from __future__ import annotations

import os
import threading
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
MCP_SERVER_VERSION = "0.48.0"
NOTIFY_CONFIG = STATE / "notify.json"
NOTIFY_LOCK = threading.Lock()
COMMENT_MAX_CHARS = 2000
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
# Retired capability-group file: read once by the 0.49.0 migration, then archived.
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


# ── accounts ───────────────────────────────────────────────────────────────
SESSION_TTL_DAYS = int(os.environ.get("SPARK_DASH_SESSION_DAYS", "30"))
INVITE_TTL_HOURS = int(os.environ.get("SPARK_DASH_INVITE_HOURS", "24"))
LOCK_AFTER_FAILURES = 5
LOCK_MINUTES = 15

# ── menus (0.50.0: one menu = one permission) ──────────────────────────────
# A menu id is the permission. Granting `menu.models` gives everything inside the
# 模型管理 menu -- its cards, its APIs and its data -- and nothing outside it.
# Two things are deliberately not in this list:
#   * 待办 (todos) is a global function every signed-in account has, so it is
#     never granted; what it may READ is limited by the account's menus (the
#     `domain` rules in todos.py).
#   * a project menu (`project:<id>`) is materialised from `project_members`,
#     so project access keeps exactly one source of truth.
MENUS = ("menu.overview", "menu.aiagent", "menu.models")
# What a brand-new account gets. Nothing: it can use 待办 and 账号, and sees a
# machine only after the owner grants a menu.
DEFAULT_MENUS: tuple[str, ...] = ()
# One-time translation of the retired capability vocabulary (0.30.0-0.49.0).
# Anything absent here simply disappears: 待办 is global, project access is
# `project_members`, and the old per-card switches fold into their menu.
LEGACY_CAP_MENUS = {
    "tab.overview": "menu.overview",
    "view.overview.metrics": "menu.overview",
    "tab.agents": "menu.aiagent",
    "action.agents.write": "menu.aiagent",
    "tab.models": "menu.models",
    "tab.services": "menu.models",
}
# The read operations that need a menu. Everything else is either personal
# (usage = your own tokens), project-scoped (checked against `project_members`),
# or global (todos, member directory, site list).
MENU_OPS = {
    "metrics": "menu.overview",
    "dashboard": "menu.overview",
    "models": "menu.models",
}
PROJECT_MENU_PREFIX = "project:"

WEEKDAYS_ZH = ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")
WEEKDAYS_EN = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

PROJECT_ITEM_KINDS = ("requirement", "bug")
PROJECT_ITEM_STATUSES = ("pending", "accepted", "done", "rejected")
