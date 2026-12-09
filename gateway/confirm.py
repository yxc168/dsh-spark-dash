"""Destructive-action confirmation layer (REQ-033, 0.53.0).

Permission answers "may you"; this module answers "did you mean to". It adds no
permission bit: an action `policy.decide()` already allowed still has to carry a
confirmation before it executes.

    L1  medium  待办删除、改派他人任务、项目归档
                the client shows one confirm dialog; the server requires
                `confirm: true` and answers 428 when it is missing.
    L2  high    切换/部署/删除模型配方、删除项目、删除账号
                the client asks the user to type the resource name; the server
                compares it with the name IT read (never with a name the client
                supplied) and answers 400 on a mismatch.

Deliberately NOT a workflow: no approval step, no second person, no delay. A
single-operator team does not need those; add them only when a second admin exists.

Also deliberately narrow: only the actions in `CONFIRM_LEVELS` ask. Putting a
dialog in front of every write teaches people to click through dialogs, which is
how a real destructive action gets confirmed by reflex.
"""
from __future__ import annotations

from storage import audit

L1 = "L1"
L2 = "L2"

CONFIRM_LEVELS = {
    "todo.delete": L1,
    "todo.reassign": L1,
    "project.archive": L1,
    "project.delete": L2,
    "account.delete": L2,
    "model.switch": L2,
    "model.deploy": L2,
    "model.delete": L2,
}

MESSAGE = "这是危险操作，请确认"


def level_of(kind: str) -> str | None:
    return CONFIRM_LEVELS.get(str(kind or ""))


def normalize_name(value) -> str:
    return str(value or "").strip().casefold()


def check(kind: str, body: dict, expected_name: str | None = None) -> tuple[bool, int, dict]:
    """Return (passed, http_status, payload). Runs AFTER the permission check.

    `expected_name` is what the server itself read (a resource name from its own
    storage), never a value copied from the request: otherwise a caller could type
    its own name and confirm itself.
    """
    level = level_of(kind)
    if level is None:
        raise KeyError(f"unknown confirm kind '{kind}' (see confirm.CONFIRM_LEVELS)")
    body = body if isinstance(body, dict) else {}
    if body.get("confirm") is not True:
        status = 428 if level == L1 else 400
        return False, status, {
            "ok": False,
            "error": f"{MESSAGE}（{level}）",
            "needConfirm": level,
            "danger": kind,
        }
    if level == L2:
        typed = normalize_name(body.get("confirmName"))
        expected = normalize_name(expected_name)
        if not expected or typed != expected:
            return False, 400, {
                "ok": False,
                "error": f"{MESSAGE}：请输入资源名 {expected_name} 以确认",
                "needConfirm": L2,
                "danger": kind,
                "expected": expected_name,
            }
    return True, 200, {}


def record(kind: str, actor: str, resource, result: str, reason: str | None = None, **extra) -> None:
    """Every attempt is audited, including the refused ones ("失败也要记")."""
    entry = {
        "kind": "confirm",
        "op": kind,
        "account": actor,
        "resource": resource,
        "confirmLevel": level_of(kind),
        "result": result,
    }
    if reason:
        entry["reason"] = reason
    for key, value in extra.items():
        if value is not None:
            entry[key] = value
    audit(entry)


def require(kind: str, body: dict, actor: str, resource, expected_name: str | None = None) -> tuple[bool, int, dict]:
    """`check` + audit in one call; the route returns the payload verbatim."""
    passed, code, payload = check(kind, body, expected_name)
    if not passed:
        record(kind, actor, resource, "denied", payload.get("error"))
    return passed, code, payload


def confirm_passed(kind: str, body: dict) -> bool:
    """Cheap "did the caller carry a confirmation" check for audit labelling only."""
    level = level_of(kind)
    if level == L1:
        return body.get("confirm") is True
    return body.get("confirm") is True and bool(normalize_name(body.get("confirmName")))
