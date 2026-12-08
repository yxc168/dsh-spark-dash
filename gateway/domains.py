"""Data domains (0.50.0): the permission is the menu, the domain is the data.

A todo belongs to exactly one domain and the domain is what a menu grants:

    menu.overview → overview   (spark machine / host / containers / bench)
    menu.aiagent  → aiagent    (token usage, writing agents)
    menu.models   → models     (large & small models)
    project:<id>  → that project's data
    org           → the general domain every signed-in account may read

待办 itself is a global function, so it is never granted; it only decides which
of these domains its rows may come from. Kept in its own module so both
`todos`-side and `attachments`-side code can use it without an import cycle.
"""
from __future__ import annotations

from config import MENUS, PROJECT_MENU_PREFIX
from auth import is_admin_user, menus_for

MENU_DOMAINS = {
    "menu.overview": "overview",
    "menu.aiagent": "aiagent",
    "menu.models": "models",
}
GLOBAL_DOMAIN = "org"


def todo_domain(row) -> str:
    """`project:12` for a project todo, otherwise the stored domain (default org)."""
    item = dict(row)
    domain = str(item.get("domain") or "").strip()
    if domain:
        return domain
    pid = item.get("project_id")
    return f"project:{int(pid)}" if pid is not None else GLOBAL_DOMAIN


def readable_domains(conn, actor: str, user: dict | None, allowed_pids: set[int] | None = None) -> set[str]:
    """Every domain this account may read: its menus + its project menus.

    The general domain (`org`) is deliberately NOT here: an unclassified todo is
    nobody's menu, so it is only readable by the people it concerns (creator,
    assignee, transfer target) and the admin. Otherwise "everyone can use 待办"
    would quietly mean "everyone can read every general task".
    """
    menus = menus_for(actor, user)
    if "*" in menus:
        return {"*"}
    domains: set[str] = set()
    for menu in menus:
        domain = MENU_DOMAINS.get(menu)
        if domain:
            domains.add(domain)
    pids = allowed_pids
    if pids is None:
        pids = {
            int(r["project_id"])
            for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()
        }
    domains.update(f"project:{int(pid)}" for pid in pids)
    return domains


def can_read_todo(conn, row, actor: str, user: dict | None, allowed_pids: set[int] | None = None) -> bool:
    """Readable if it concerns you or falls inside a domain your menus cover."""
    if is_admin_user(user):
        return True
    item = dict(row)
    if actor in (item.get("creator"), item.get("assignee"), item.get("transfer_to")):
        return True
    domains = readable_domains(conn, actor, user, allowed_pids)
    return "*" in domains or todo_domain(item) in domains


def can_manage_todo(conn, row, actor: str, user: dict | None, allowed_pids: set[int] | None = None) -> bool:
    """Who may edit content, reassign or delete it.

    Holding the menu grants the whole function inside that domain ("有该菜单就有
    该菜单下所有功能和信息权限"), but the general domain has no menu: there only the
    creator and the admin may manage it.
    """
    if is_admin_user(user):
        return True
    item = dict(row)
    if item.get("creator") == actor:
        return True
    domain = todo_domain(item)
    if domain == GLOBAL_DOMAIN:
        return False
    domains = readable_domains(conn, actor, user, allowed_pids)
    return "*" in domains or domain in domains
