"""Single policy decision point (PDP) for the gateway (REQ-032, 0.52.0).

Three layers, each with exactly one job:

    function layer   SYSTEM_FUNCTIONS (`todos`, `account`) are not granted: a
                     signed-in account has them. MENUS (`menu.*`, `project:<id>`)
                     are granted and revocable.
    principal layer  `role=admin` is a global bypass, applied in `decide()` and
                     nowhere else.
    data layer       a row carries a `domain`; what a principal may see is the
                     union of its menus' domains and the rows that concern it
                     (creator / assignee / transfer target).

Every other module is an enforcement point (PEP): it asks `decide()` and obeys
the answer. Before 0.52.0 the same rule was spelled three ways (todos.py,
attachments.py, comments.py each had their own copy), so adding a row kind meant
adding a fourth copy. Now `policy.py` answers, and the copies are gone.

The vocabulary is NOT defined here: `shared/menus.json` stays the single source
(gateway reads it through `config.py`, the client inlines it at build time), so a
menu added in that file is understood by both sides without touching this module.
"""
from __future__ import annotations

from config import GENERAL_DOMAIN, MENU_DOMAINS, PROJECT_MENU_PREFIX, SYSTEM_FUNCTIONS
from auth import is_admin_user, menus_for
from domains import todo_domain

# Legacy capability names that are really "use this system function". They stay
# accepted (old agents, old tests) but no longer carry their own meaning: 待办 is
# never granted, so `tab.todos` and friends are simply the door to `todos`.
CAPABILITY_FUNCTIONS = {
    "tab.todos": "todos",
    "todos.view_all": "todos",
    "comments": "todos",
    "members": "todos",
    "tab.account": "account",
}

ROW_KINDS = ("todo",)  # adding a row kind is a requirement change, not a patch


class Principal:
    """Who is asking. Caches its domain/project sets for the life of one request.

    `conn` is optional: the panel's own `has_capability()` gate asks about menus
    without holding a todos connection. `allowed_pids` lets a caller that already
    loaded the project list pass it in instead of paying for a second query.
    """

    __slots__ = ("actor", "user", "conn", "allowed_pids", "_domains", "_projects")

    def __init__(self, actor: str, user: dict | None = None, conn=None, allowed_pids: set[int] | None = None):
        self.actor = str(actor or "")
        self.user = user
        self.conn = conn
        self.allowed_pids = allowed_pids
        self._domains: set[str] | None = None
        self._projects: set[int] | None = None

    @property
    def is_admin(self) -> bool:
        return is_admin_user(self.user)

    def project_ids(self) -> set[int]:
        if self._projects is not None:
            return self._projects
        if self.allowed_pids is not None:
            self._projects = {int(pid) for pid in self.allowed_pids}
        elif self.conn is not None:
            self._projects = {
                int(r["project_id"])
                for r in self.conn.execute(
                    "SELECT project_id FROM project_members WHERE username = ?", (self.actor,)
                ).fetchall()
            }
        else:
            # Imported lazily: storage opens the todos DB, which policy.py must not
            # require just to answer a menu question.
            from storage import user_project_ids

            self._projects = {int(pid) for pid in user_project_ids(self.actor)}
        return self._projects

    def clear_cache(self) -> None:
        self._domains = None
        self._projects = None


# ── function layer ─────────────────────────────────────────────────────────
def is_system_function(name: str) -> bool:
    """System functions are had, not granted: `todos`, `account`."""
    return str(name or "") in SYSTEM_FUNCTIONS


def system_function(n: str) -> dict:
    return {"kind": "system-function", "name": str(n or "")}


def menu(menu_id: str) -> dict:
    return {"kind": "menu", "id": str(menu_id or "")}


def row_resource(row, kind: str = "todo") -> dict:
    return {"kind": "row", "type": kind, "row": dict(row)}


def function_for_capability(need: str) -> str | None:
    """Map a legacy capability name to the system function it really means."""
    return CAPABILITY_FUNCTIONS.get(str(need or ""))


# ── data layer ─────────────────────────────────────────────────────────────
def visible_domains(principal: Principal) -> set[str]:
    """Every domain this principal may read: its menus + its project menus.

    The general domain (`org`) is deliberately NOT here: an unclassified todo has
    no menu behind it, so only the people it concerns (and the admin) see it.
    Otherwise "everyone has 待办" would quietly mean "everyone reads every
    unclassified task". Cached on the principal: the list path asks per request,
    not per row.
    """
    if principal._domains is not None:
        return principal._domains
    menus = menus_for(principal.actor, principal.user)
    if "*" in menus:
        domains = {"*"}
    else:
        domains = {MENU_DOMAINS[m] for m in menus if m in MENU_DOMAINS}
        domains.update(f"{PROJECT_MENU_PREFIX}{int(pid)}" for pid in principal.project_ids())
    principal._domains = domains
    return domains


def _row_readable(principal: Principal, item: dict) -> bool:
    """Readable if it concerns you or falls inside a domain your menus cover."""
    if principal.actor in (item.get("creator"), item.get("assignee"), item.get("transfer_to")):
        return True
    domains = visible_domains(principal)
    return "*" in domains or todo_domain(item) in domains


def _row_manageable(principal: Principal, item: dict) -> bool:
    """Who may edit content, reassign or delete it.

    Holding the menu grants the whole function inside that domain ("有该菜单就有
    该菜单下所有功能和信息权限"), but the general domain has no menu: there only the
    creator and the admin may manage it.
    """
    if item.get("creator") == principal.actor:
        return True
    domain = todo_domain(item)
    if domain == GENERAL_DOMAIN:
        return False
    domains = visible_domains(principal)
    return "*" in domains or domain in domains


def _menu_held(principal: Principal, menu_id: str) -> bool:
    if not menu_id:
        return False
    if menu_id.startswith(PROJECT_MENU_PREFIX):
        try:
            pid = int(menu_id[len(PROJECT_MENU_PREFIX):])
        except ValueError:
            return False
        return pid in principal.project_ids()
    return menu_id in menus_for(principal.actor, principal.user)


# ── the single exit ────────────────────────────────────────────────────────
def decide(principal: Principal, action: str, resource: dict) -> bool:
    """Answer one question: may this principal do `action` on `resource`?

    `resource["kind"]` is one of exactly three things -- `system-function`, `menu`
    or `row`. A fourth kind is a design change: extend the model first, do not
    grow this function into an if-chain.
    """
    if principal.is_admin:
        return True
    res = resource if isinstance(resource, dict) else {}
    kind = res.get("kind")
    if kind == "system-function":
        return is_system_function(res.get("name"))
    if kind == "menu":
        return _menu_held(principal, str(res.get("id") or ""))
    if kind == "row":
        row_kind = str(res.get("type") or "todo")
        if row_kind not in ROW_KINDS:
            raise ValueError(f"unknown row kind '{row_kind}' (see policy.ROW_KINDS)")
        item = dict(res.get("row") or {})
        if action == "read":
            return _row_readable(principal, item)
        if action == "manage":
            return _row_manageable(principal, item)
        raise ValueError(f"unknown row action '{action}' (read|manage)")
    raise ValueError(f"unknown resource kind '{kind}' (system-function|menu|row)")


# ── the four public questions (thin names over decide) ─────────────────────
def can_read_row(principal: Principal, row) -> bool:
    return decide(principal, "read", row_resource(row))


def can_manage_row(principal: Principal, row) -> bool:
    return decide(principal, "manage", row_resource(row))
