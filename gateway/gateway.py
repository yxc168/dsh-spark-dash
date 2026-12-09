#!/usr/bin/env python3
"""
spark-dash-gateway — thin backwards-compatible entrypoint and symbol re-export layer.

All domain logic lives in sibling modules inside this directory (REQ-026):
  config.py, storage.py, auth.py, ops.py, projects.py, attachments.py,
  todo_helpers.py, project_items.py, todos.py, todo_parse.py, mcp.py, server.py, backup.py.

Keeping `gateway.py` as the executable entrypoint preserves systemd ExecStart
(`/usr/bin/python3 ~/.spark-dash-gateway/gateway.py`) and every test import.
"""
from __future__ import annotations

import sys
from pathlib import Path

_DIR = str(Path(__file__).resolve().parent)
if _DIR not in sys.path:
    sys.path.insert(0, _DIR)

from config import *  # noqa: F401,F403
from storage import (  # noqa: F401
    _read_json,
    _todos_conn,
    _write_json,
    add_usage,
    audit,
    day_stamp,
    load_admin_token,
    load_sites,
    load_usage,
    op_sites,
    register_device,
    sanitize,
    save_sites,
    site_delete,
    site_key,
    site_upsert,
    store_feedback,
    token_hash,
    usage_days,
    usage_public,
    user_project_ids,
)
from auth import (  # noqa: F401
    has_capability,
    chat_base_for,
    chat_token_for,
    hash_password,
    is_admin_user,
    issue_session,
    load_invites,
    load_sessions,
    load_users,
    prune_sessions,
    register_failure,
    reset_lock_if_expired,
    menus_for,
    menus_public,
    project_ids_for,
    save_users,
    set_account_menus,
    set_account_note,
    user_public,
    verify_password,
)
from ops import (  # noqa: F401
    OPS,
    cached_engine_base,
    dir_size,
    docker_ps,
    engine_base,
    engine_model_name,
    free_mb,
    http_get_json,
    op_capabilities,
    op_dashboard,
    op_metrics,
    op_models,
    op_status,
    op_usage,
    read_env,
    recipe_entries,
    run,
)
from projects import (  # noqa: F401
    _can_access_project,
    _can_view_todo,
    _check_project_assignment,
    _has_any_projects,
    _project_lookup_map,
    _project_members_map,
    _project_stats_map,
    _resolve_project_ref,
    _split_aliases,
    active_member_directory,
    active_members,
    admin_projects_dispatch,
    op_members,
    op_projects,
    projects_admin_public,
    today_info,
    visible_member_usernames,
    visible_projects_for,
)
from attachments import (  # noqa: F401
    _extract_xlsx_text,
    _load_project_item_attachments_map,
    _load_todo_attachments_map,
    _read_file_for_ai,
    _safe_attachment_path,
    _sanitize_filename,
    project_item_attachment_download,
    project_item_attachments_dispatch,
    todo_attachment_download,
    todo_attachments_dispatch,
)
from todo_helpers import (  # noqa: F401
    _call_local_llm_parse,
    _maybe_spawn_reply_summary,
    _summarize_reply_with_llm,
    _todo_public,
    _todo_sort_key,
    _validate_due_date,
    extract_json_payload,
    todo_summary,
)
from project_items import (  # noqa: F401
    _project_item_public,
    project_items_dispatch,
)
from comments import comments_dispatch  # noqa: F401
from notify import (  # noqa: F401
    admin_notify_dispatch,
    build_feishu_payload,
    feishu_sign,
    load_notify_config,
    mask_webhook,
    notify_event_async,
    notify_public,
    resolve_notify_target,
    send_feishu_webhook,
)
from policy import (  # noqa: F401
    CAPABILITY_FUNCTIONS,
    Principal,
    can_manage_row,
    can_read_row,
    decide,
    function_for_capability,
    is_system_function,
    menu,
    row_resource,
    system_function,
    visible_domains,
)
from todos import todo_dispatch  # noqa: F401
from todo_parse import (  # noqa: F401
    _match_visible_member,
    build_todo_parse_messages,
    todo_parse_dispatch,
)
from mcp import (  # noqa: F401
    MCP_TOOLS,
    _load_mcp_tokens,
    _mcp_execute_tool,
    _mcp_tool_result,
    _save_mcp_tokens,
    mcp_endpoint_url,
    mcp_handle_rpc,
    mcp_token_revoke,
    mcp_token_rotate,
    mcp_token_status,
    resolve_mcp_bearer,
)
from server import (  # noqa: F401
    Handler,
    bootstrap_admin,
    ensure_cert,
    fingerprint,
    main,
)

if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
