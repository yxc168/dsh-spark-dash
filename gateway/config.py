"""Shared constants, file paths, locks, and RBAC vocabulary for spark-dash-gateway."""
from __future__ import annotations

import json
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
# The vocabulary lives in ONE file, `shared/menus.json`, read here at runtime and
# inlined into the client bundle at build time. Adding a menu means editing that
# file only -- the previous version kept the same mapping in three places (this
# module, domains.py, the client), which is exactly how a permission silently
# goes out of sync.
#
# Two things are deliberately not menus:
#   * 待办 (todos) is a global function every signed-in account has, so it is
#     never granted; what it may READ is limited by the account's menus.
#   * a project menu (`project:<id>`) is materialised from `project_members`,
#     so project access keeps exactly one source of truth.
def _load_menu_model() -> dict:
    """Read `shared/menus.json`: sibling copy first (deployed gateway), then repo."""
    here = Path(__file__).resolve().parent
    for candidate in (here / "menus.json", here.parent / "shared" / "menus.json"):
        if candidate.exists():
            try:
                model = json.loads(candidate.read_text("utf-8"))
            except Exception as error:  # noqa: BLE001 - a broken vocabulary is fatal
                raise RuntimeError(f"cannot read the menu vocabulary at {candidate}: {error}") from error
            if not isinstance(model.get("menus"), list) or not model["menus"]:
                raise RuntimeError(f"{candidate} must declare a non-empty menus list")
            for entry in model["menus"]:
                if not str(entry.get("id") or "").startswith("menu.") or not entry.get("domain"):
                    raise RuntimeError(f"{candidate}: every menu needs an id (menu.*) and a domain")
            return model
    raise RuntimeError(
        "shared/menus.json is missing: copy it next to gateway/config.py when deploying, "
        "or keep the repo layout (gateway/ + shared/)."
    )


MENU_MODEL = _load_menu_model()
MENUS = tuple(entry["id"] for entry in MENU_MODEL["menus"])
# System functions (0.52.0): had by every signed-in account, never granted, never
# revoked -- the opposite of a menu. They are listed in the same vocabulary file so
# `policy.py` and the client cannot disagree about what counts as one.
SYSTEM_FUNCTIONS: tuple[str, ...] = tuple(MENU_MODEL.get("systemFunctions") or ())
if not SYSTEM_FUNCTIONS:
    raise RuntimeError("shared/menus.json must declare systemFunctions (0.52.0 model)")
MENU_DOMAINS = {entry["id"]: entry["domain"] for entry in MENU_MODEL["menus"]}
MENU_LABELS = {entry["id"]: entry.get("labelKey") or entry["id"] for entry in MENU_MODEL["menus"]}
MENU_ROLES = {entry["id"]: list(entry.get("roles") or []) for entry in MENU_MODEL["menus"]}
# The read operations that need a menu. Everything else is either personal
# (usage = your own tokens), project-scoped (checked against `project_members`),
# or global (todos, member directory, site list).
MENU_OPS = {op: entry["id"] for entry in MENU_MODEL["menus"] for op in entry.get("ops") or []}
PROJECT_MENU_PREFIX = MENU_MODEL.get("projectMenuPrefix") or "project:"
DEFAULT_MENUS: tuple[str, ...] = tuple(MENU_MODEL.get("defaultMenus") or ())
# The one documented exception to `domain = permission`: the general domain has
# no menu, so it stays personal to the people a todo concerns (plus the admin).
GENERAL_DOMAIN = MENU_MODEL["generalDomain"]["id"]
GENERAL_DOMAIN_VISIBILITY = MENU_MODEL["generalDomain"].get("visibility") or "personal"
if GENERAL_DOMAIN_VISIBILITY == "shared":
    raise RuntimeError("generalDomain visibility must stay personal (0.50.0 rule)")
# One-time translation of the retired capability vocabulary (0.30.0-0.49.0).
# Historical mapping, not a menu definition: keep it here so an old machine can
# be upgraded without someone re-deriving it.
LEGACY_CAP_MENUS = {
    "tab.overview": "menu.overview",
    "view.overview.metrics": "menu.overview",
    "tab.agents": "menu.aiagent",
    "action.agents.write": "menu.aiagent",
    "tab.models": "menu.models",
    "tab.services": "menu.models",
}

WEEKDAYS_ZH = ("星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日")
WEEKDAYS_EN = ("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

PROJECT_ITEM_KINDS = ("requirement", "bug")
PROJECT_ITEM_STATUSES = ("pending", "accepted", "done", "rejected")
