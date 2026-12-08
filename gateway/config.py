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

# ── capabilities (REQ-003, REQ-015; per account since 0.49.0) ──────────────
# One vocabulary, shared with the panel's own permission table. An account may
# only hold ids from this tuple, so a typo in users.json cannot widen anything.
# There are no capability groups any more: the roster is small and every account
# is granted its own set, stored on the account row (`users.json`).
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
# What a member gets when nobody has granted anything explicitly. It is the set
# the old base `member` group held, so an account upgraded from groups keeps the
# panel it always had.
DEFAULT_ACCOUNT_CAPS = ("tab.overview", "tab.todos", "tab.projects", "tab.agents", "card.sites", "action.agents.write")
# The read/collab operations that need more than "signed in". Everything a member
# can legitimately ask for is in the default set; metrics/dashboard are the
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
    "comments": "tab.todos",
}

WEEKDAYS_ZH = ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")
WEEKDAYS_EN = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

PROJECT_ITEM_KINDS = ("requirement", "bug")
PROJECT_ITEM_STATUSES = ("pending", "accepted", "done", "rejected")
