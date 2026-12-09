/**
 * REQ-025 tests:
 * 1. Gateway progress comments (`collab_comments`): CRUD on todos & project_items,
 *    cross-project 403 + audit, cascade cleanup on delete, MCP comment support.
 * 2. Gateway Feishu webhook notifications (`gateway/notify.py`): masked output
 *    (never echoes raw webhook or secret), 0600 file perms, HMAC-SHA256 signing,
 *    project-override vs global fallback, and non-blocking async dispatch.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const REPO = path.join(import.meta.dirname, "..");
const GATEWAY_PY = path.join(REPO, "gateway", "gateway.py");

test("REQ-025 gateway comments CRUD, cross-project 403, cascade delete & MCP comment support", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-comments-"));
  try {
    const py = `
import importlib.util, json, os
spec = importlib.util.spec_from_file_location("gw", ${JSON.stringify(GATEWAY_PY)})
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)

gw.save_users({
    "owner": {"role": "admin", "status": "active", "salt": "s", "hash": "h"},
    "alice": {"role": "member", "status": "active", "salt": "s", "hash": "h"},
    "outsider": {"role": "member", "status": "active", "salt": "s", "hash": "h"},
})
users = gw.load_users()

# Create project & authorize only alice
_, p_res = gw.admin_projects_dispatch({"action": "project-save", "org_id": 1, "name": "松鼠合肥"})
pid = p_res["projects"][0]["id"]
gw.admin_projects_dispatch({"action": "assign-member", "username": "alice", "project_ids": [pid]})

# Create todo & project item inside project
_, td = gw.todo_dispatch("owner", users["owner"], {"action": "create", "title": "核对11月账单", "assignee": "alice", "project_id": pid})
tid = td["todo"]["id"]
_, pi = gw.project_items_dispatch("alice", users["alice"], {"action": "create", "project_id": pid, "kind": "bug", "title": "导出报错"})
iid = pi["item"]["id"]

# Alice comments on both todo & project_item
c1_code, c1 = gw.comments_dispatch("alice", users["alice"], {"action": "add", "target_type": "todo", "target_id": tid, "content": "已核对前半部分"})
c2_code, c2 = gw.comments_dispatch("alice", users["alice"], {"action": "add", "target_type": "project_item", "target_id": iid, "content": "复现稳定"})

# Outsider is hard-403 on both listing and adding comments!
o1_code, _ = gw.comments_dispatch("outsider", users["outsider"], {"action": "list", "target_type": "todo", "target_id": tid})
o2_code, _ = gw.comments_dispatch("outsider", users["outsider"], {"action": "add", "target_type": "project_item", "target_id": iid, "content": "越权评论"})

# MCP team_todo_update & team_project_item_update append comments and list/inbox surface them
mcp_td_c = gw._mcp_execute_tool("alice", users["alice"], "team_todo_update", {"id": tid, "comment": "MCP追加进度"})
mcp_pi_c = gw._mcp_execute_tool("alice", users["alice"], "team_project_item_update", {"id": iid, "comment": "MCP补充复现日志"})
_, listed = gw.todo_dispatch("alice", users["alice"], {"action": "list", "scope": "mine", "status": "open"})
_, inbox = gw.project_items_dispatch("alice", users["alice"], {"action": "inbox", "project_id": pid})

todo_comments = listed["todos"][0]["comments"]
item_comments = inbox["items"][0]["comments"]

# Cascade delete: deleting todo & project_item clears collab_comments
gw.todo_dispatch("owner", users["owner"], {"action": "delete", "id": tid, "confirm": True})
gw.project_items_dispatch("owner", users["owner"], {"action": "delete", "id": iid})
conn = gw._todos_conn()
leftover = conn.execute("SELECT COUNT(*) FROM collab_comments").fetchone()[0]
conn.close()

print(json.dumps({
    "c1_code": c1_code, "c2_code": c2_code,
    "o1_code": o1_code, "o2_code": o2_code,
    "mcp_td_err": mcp_td_c.get("isError", False),
    "mcp_pi_err": mcp_pi_c.get("isError", False),
    "todo_comments": [c["content"] for c in todo_comments],
    "item_comments": [c["content"] for c in item_comments],
    "leftover": leftover,
}, ensure_ascii=False))
`;
    const out = execFileSync("python3", ["-c", py], {
      encoding: "utf8",
      env: { ...process.env, SPARK_DASH_GATEWAY_STATE: tmp },
    });
    const res = JSON.parse(out);
    assert.equal(res.c1_code, 200);
    assert.equal(res.c2_code, 200);
    assert.equal(res.o1_code, 403, "outsider cannot list comments on unauthorized todo");
    assert.equal(res.o2_code, 403, "outsider cannot post comments on unauthorized project item");
    assert.equal(res.mcp_td_err, false);
    assert.equal(res.mcp_pi_err, false);
    assert.deepEqual(res.todo_comments, ["已核对前半部分", "MCP追加进度"]);
    assert.deepEqual(res.item_comments, ["复现稳定", "MCP补充复现日志"]);
    assert.equal(res.leftover, 0, "deleting target cascades collab_comments");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("REQ-025 Feishu webhook notify: secret masking, 0600 perms, HMAC signature, project override & async non-blocking", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-notify-"));
  try {
    const py = `
import importlib.util, json, os, stat, threading, time
spec = importlib.util.spec_from_file_location("gw", ${JSON.stringify(GATEWAY_PY)})
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)

raw_global = "https://open.feishu.cn/open-apis/bot/v2/hook/GLOBAL_SECRET_TOKEN_9876"
raw_proj = "https://open.feishu.cn/open-apis/bot/v2/hook/PROJ_SECRET_TOKEN_4321"

code1, r1 = gw.admin_notify_dispatch({"action": "save", "webhook": raw_global, "secret": "my-sign-key", "enabled": True})
code2, r2 = gw.admin_notify_dispatch({"action": "save", "project_id": 7, "webhook": raw_proj, "enabled": True})
mode = stat.S_IMODE(gw.NOTIFY_CONFIG.stat().st_mode)

# Public output MUST mask URL and NEVER leak raw token or secret
pub_json = json.dumps(r2, ensure_ascii=False)
leaks_global = "GLOBAL_SECRET_TOKEN" in pub_json
leaks_proj = "PROJ_SECRET_TOKEN" in pub_json
leaks_secret = "my-sign-key" in pub_json

# Routing: project 7 gets project webhook; project 99 falls back to global
t7 = gw.resolve_notify_target(7)
t99 = gw.resolve_notify_target(99)

# Payload & signature
payload = gw.build_feishu_payload("todo_created", {"project_name": "松鼠合肥", "title": "核对账单", "assignee": "alice", "actor": "owner"}, secret="my-sign-key", now_ts=1700000000)
expected_sig = gw.feishu_sign(1700000000, "my-sign-key")

# Non-blocking async dispatch: slow failing sender returns immediately and never raises
done_evt = threading.Event()
def slow_fail_sender(url, body, timeout):
    time.sleep(0.05)
    done_evt.set()
    return False, "simulated timeout"

t0 = time.monotonic()
spawned = gw.notify_event_async("todo_created", {"title": "异步测试", "assignee": "alice"}, project_id=7, sender=slow_fail_sender)
elapsed_ms = (time.monotonic() - t0) * 1000
done_evt.wait(timeout=2.0)

# Verify audit log also never leaks raw webhook URL
audit_text = gw.AUDIT.read_text("utf-8") if gw.AUDIT.exists() else ""

print(json.dumps({
    "code1": code1, "code2": code2,
    "mode": oct(mode),
    "leaks": [leaks_global, leaks_proj, leaks_secret],
    "audit_leaks": ("GLOBAL_SECRET_TOKEN" in audit_text) or ("PROJ_SECRET_TOKEN" in audit_text),
    "masked_global": r2["notify"]["global"]["maskedUrl"],
    "t7_scope": t7["scope"],
    "t99_scope": t99["scope"],
    "sig_match": payload.get("sign") == expected_sig,
    "text": payload["content"]["text"],
    "spawned": spawned,
    "elapsed_ms": elapsed_ms,
    "worker_ran": done_evt.is_set(),
}, ensure_ascii=False))
`;
    const out = execFileSync("python3", ["-c", py], {
      encoding: "utf8",
      env: { ...process.env, SPARK_DASH_GATEWAY_STATE: tmp },
    });
    const res = JSON.parse(out);
    assert.equal(res.code1, 200);
    assert.equal(res.code2, 200);
    assert.equal(res.mode, "0o600", "notify.json stored with 0600 permissions");
    assert.deepEqual(res.leaks, [false, false, false], "never leaks raw webhook URL or secret");
    assert.equal(res.audit_leaks, false, "audit log never contains raw webhook token");
    assert.ok(res.masked_global.includes("****9876"), "masked preview shows last 4 chars only");
    assert.equal(res.t7_scope, "project:7", "project override wins");
    assert.equal(res.t99_scope, "global", "unconfigured project falls back to global");
    assert.equal(res.sig_match, true, "HMAC-SHA256 Feishu signature matches");
    assert.ok(res.text.includes("松鼠合肥") && res.text.includes("核对账单"));
    assert.equal(res.spawned, true);
    assert.ok(res.elapsed_ms < 40, `async notify returned immediately (${res.elapsed_ms.toFixed(1)}ms)`);
    assert.equal(res.worker_ran, true, "daemon worker completed cleanly");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
