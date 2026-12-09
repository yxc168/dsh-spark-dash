"""Data-domain vocabulary (0.50.0, narrowed in 0.52.0).

A todo belongs to exactly one domain and the domain is what a menu grants:

    menu.overview → overview   (spark machine / host / containers / bench)
    menu.aiagent  → aiagent    (token usage, writing agents)
    menu.models   → models     (large & small models)
    project:<id>  → that project's data
    org           → the general domain, which has NO menu (see below)

Since 0.52.0 this module only supplies the VOCABULARY (`todo_domain`, the domain
map). The decisions -- who may read or manage a row -- live in `policy.py`, the
one policy decision point. The old function names below survive one release as
aliases so external callers do not break in the same commit as the move; nothing
in the gateway calls them any more.

The menu vocabulary itself is NOT defined here: it comes from `shared/menus.json`
through config.py, so the gateway, the client and this module cannot drift apart.
"""
from __future__ import annotations

from config import GENERAL_DOMAIN, GENERAL_DOMAIN_VISIBILITY, MENU_DOMAINS, PROJECT_MENU_PREFIX  # noqa: F401

# The single documented exception to `domain = permission`: the general domain has
# no menu behind it, so only the people a todo concerns (and the admin) may read or
# manage it. `shared/menus.json` pins the visibility, and this assertion keeps a
# future edit from silently turning "everyone has 待办" into "everyone reads all".
if GENERAL_DOMAIN_VISIBILITY != "personal":
    raise RuntimeError("the general domain must stay personal (see shared/menus.json)")
GLOBAL_DOMAIN = GENERAL_DOMAIN


def todo_domain(row) -> str:
    """`project:12` for a project todo, otherwise the stored domain (default org)."""
    item = dict(row)
    domain = str(item.get("domain") or "").strip()
    if domain:
        return domain
    pid = item.get("project_id")
    return f"{PROJECT_MENU_PREFIX}{int(pid)}" if pid is not None else GLOBAL_DOMAIN


# ── compatibility aliases (0.52.0) ─────────────────────────────────────────
# Same behaviour, new names in `policy.py`. Kept for one release: a deployed
# gateway module and any local script may still import the 0.50.0 names.
def readable_domains(conn, actor: str, user: dict | None, allowed_pids: set[int] | None = None) -> set[str]:
    from policy import Principal, visible_domains

    return visible_domains(Principal(actor, user, conn, allowed_pids))


def can_read_todo(conn, row, actor: str, user: dict | None, allowed_pids: set[int] | None = None) -> bool:
    from policy import Principal, can_read_row

    return can_read_row(Principal(actor, user, conn, allowed_pids), row)


def can_manage_todo(conn, row, actor: str, user: dict | None, allowed_pids: set[int] | None = None) -> bool:
    from policy import Principal, can_manage_row

    return can_manage_row(Principal(actor, user, conn, allowed_pids), row)
