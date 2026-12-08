/**
 * REQ-021 tests: soft dependency locking, cycle/cross-project guards, cascade
 * release on delete, zero-LLM-blocking reply persistence & async summary,
 * upstream overdue propagation, NL dependency parsing, MCP upstream reply
 * inclusion, and synced_ref deduplication.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATEWAY = path.join(REPO, "gateway", "gateway.py");

function runPy(code, envExtra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spark-deps-"));
  try {
    const out = execFileSync("python3", ["-c", code], {
      env: {
        ...process.env,
        SPARK_DASH_GATEWAY_STATE: dir,
        SPARK_DASH_DISABLE_ASYNC_SUMMARY: "1",
        ...envExtra,
      },
      encoding: "utf8",
    });
    return JSON.parse(out.trim().split("\n").pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("REQ-021 gateway: soft dependencies, cycle/cross-project guards, delete cascade, zero-LLM reply, MCP upstream reply & synced_ref", () => {
  const res = runPy(`
import importlib.util, json, os, sqlite3, time
spec = importlib.util.spec_from_file_location("gw", ${JSON.stringify(GATEWAY)})
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)

# 1. Seed a legacy pre-REQ-021 todos.db to verify idempotent migration
os.makedirs(gw.STATE, exist_ok=True)
conn = sqlite3.connect(str(gw.TODOS_DB))
conn.execute("""
CREATE TABLE todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  creator TEXT NOT NULL,
  assignee TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'open',
  due_date TEXT,
  project_id INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
)
""")
conn.execute("INSERT INTO todos (title, creator, assignee, created_at, updated_at) VALUES ('legacy', 'owner', 'alice', 1000, 1000)")
conn.commit()
conn.close()

# Active users
gw.save_users({
    "owner": {"role": "admin", "status": "active", "salt": "s", "hash": "h", "note": "老板"},
    "alice": {"role": "member", "status": "active", "salt": "s", "hash": "h", "note": "运营"},
    "bob": {"role": "member", "status": "active", "salt": "s", "hash": "h", "note": "开发"},
})
users = gw.load_users()

# Create two projects in default org
_, p1_res = gw.admin_projects_dispatch({"action": "project-save", "org_id": 1, "name": "松鼠合肥"})
_, p2_res = gw.admin_projects_dispatch({"action": "project-save", "org_id": 1, "name": "典当系统"})
p1 = p1_res["id"]
p2 = p2_res["id"]
gw.admin_projects_dispatch({"action": "assign-member", "username": "alice", "project_ids": [p1]})
gw.admin_projects_dispatch({"action": "assign-member", "username": "bob", "project_ids": [p1, p2]})

# 2. Create upstream (overdue) + downstream in project p1 + ready task for bob
c_up, up_res = gw.todo_dispatch("owner", users["owner"], {
    "action": "create", "title": "收集门店名单", "assignee": "alice", "project_id": p1, "due_date": "2020-01-01"
})
up_id = up_res["todo"]["id"]

c_down, down_res = gw.todo_dispatch("owner", users["owner"], {
    "action": "create", "title": "开发导入功能", "assignee": "bob", "project_id": p1, "depends_on": up_id, "priority": "high"
})
down_id = down_res["todo"]["id"]

c_ready, ready_res = gw.todo_dispatch("owner", users["owner"], {
    "action": "create", "title": "普通就绪任务", "assignee": "bob", "project_id": p1, "priority": "low"
})
ready_id = ready_res["todo"]["id"]

# Cross-project dependency must be rejected (400)
c_cross, cross_res = gw.todo_dispatch("owner", users["owner"], {
    "action": "create", "title": "跨项目依赖", "assignee": "bob", "project_id": p2, "depends_on": up_id
})

# Self-dependency and 2-node cycle must be rejected (400)
c_self, self_res = gw.todo_dispatch("owner", users["owner"], {
    "action": "update", "id": up_id, "depends_on": up_id
})
c_cyc, cyc_res = gw.todo_dispatch("owner", users["owner"], {
    "action": "update", "id": up_id, "depends_on": down_id
})

# Check bob's list: ready task sorts BEFORE high-priority soft-blocked task; upstream_overdue propagated!
_, bob_list = gw.todo_dispatch("bob", users["bob"], {"action": "list", "scope": "mine", "status": "open"})
order_ids = [t["id"] for t in bob_list["todos"]]
down_item = next(t for t in bob_list["todos"] if t["id"] == down_id)

# Soft-lock check: bob can manually start a blocked task without being forbidden!
c_early, early_res = gw.todo_dispatch("bob", users["bob"], {"action": "update", "id": down_id, "status": "in_progress"})
# Reset back to open for unlock test
gw.todo_dispatch("bob", users["bob"], {"action": "update", "id": down_id, "status": "open"})

# 3. Zero-LLM-blocking reply submission: inject a crashing summarizer; reply MUST still succeed and unlock downstream!
def broken_summarizer(_title, _text):
    raise RuntimeError("engine offline")

excel_reply = "门店A\\t120单\\n门店B\\t350单\\n详情见 https://example.com/sheet-1 （这是一段超过四十个字符的长回执用于验证异步提炼异常绝不阻塞同步落库）"
c_rep, rep_res = gw.todo_dispatch("alice", users["alice"], {
    "action": "reply",
    "id": up_id,
    "reply_text": excel_reply,
    "mark_done": True,
    "_summarizer": broken_summarizer,
})

# Bob's summary should now include down_id in myUnlockedIds & myReadyIds, and down_item is no longer blocked
bob_sum_after = gw.todo_summary("bob", users["bob"])

# MCP team_todo_list returns upstream reply_text verbatim!
mcp_list = gw._mcp_execute_tool("bob", users["bob"], "team_todo_list", {"scope": "mine", "status": "open"})
mcp_down = next(t for t in mcp_list["structuredContent"]["todos"] if t["id"] == down_id)

# Post-completion reply edit + async working summarizer test
done_signal = []
def ok_summarizer(_title, _text):
    done_signal.append(True)
    return ("已收集2家门店共470单数据并附链接。", None)

c_rep_edit, rep_edit_res = gw.todo_dispatch("alice", users["alice"], {
    "action": "reply",
    "id": up_id,
    "reply_text": excel_reply + "\\n补充：门店C 80单",
    "mark_done": True,
    "_summarizer": ok_summarizer,
})
# Wait briefly for daemon summarizer thread
for _ in range(30):
    if done_signal:
        time.sleep(0.05)
        break
    time.sleep(0.02)

# Verify MCP team_todo_update synced_ref + unsynced_only dedup
mcp_sync = gw._mcp_execute_tool("bob", users["bob"], "team_todo_update", {"id": down_id, "synced_ref": "REQ-999"})
mcp_unsynced = gw._mcp_execute_tool("bob", users["bob"], "team_todo_list", {"scope": "mine", "status": "open", "unsynced_only": True})
unsynced_ids = [t["id"] for t in mcp_unsynced["structuredContent"]["todos"]]

# Re-read up_id via list to verify reply_summary got populated asynchronously
_, up_done_list = gw.todo_dispatch("alice", users["alice"], {"action": "list", "scope": "mine", "status": "done"})
up_after_summary = next(t for t in up_done_list["todos"] if t["id"] == up_id)

# 4. Delete upstream cascades and releases downstream!
_, up2 = gw.todo_dispatch("owner", users["owner"], {"action": "create", "title": "临时前置", "assignee": "alice", "project_id": p1})
_, child1 = gw.todo_dispatch("owner", users["owner"], {"action": "create", "title": "下游1", "assignee": "bob", "project_id": p1, "depends_on": up2["todo"]["id"]})
_, child2 = gw.todo_dispatch("owner", users["owner"], {"action": "create", "title": "下游2", "assignee": "bob", "project_id": p1, "depends_on": up2["todo"]["id"]})
c_del, del_res = gw.todo_dispatch("owner", users["owner"], {"action": "delete", "id": up2["todo"]["id"]})
_, bob_after_del = gw.todo_dispatch("bob", users["bob"], {"action": "list", "scope": "mine", "status": "open"})
c1_after = next(t for t in bob_after_del["todos"] if t["id"] == child1["todo"]["id"])

# 5. NL parse dependency + MCP batch create with depends_on_index (out of order!)
def fake_parse_llm(_msgs):
    return ({
        "content": json.dumps({"items": [
            {"title": "第一步收集", "assignee": "alice", "project": "松鼠合肥", "priority": "normal", "due_date": "", "depends_on_index": None},
            {"title": "第二步开发", "assignee": "bob", "project": "松鼠合肥", "priority": "high", "due_date": "", "depends_on_index": 0},
        ]}, ensure_ascii=False),
        "model": "mock-qwen",
    }, None)

c_parse, parse_res = gw.todo_parse_dispatch("owner", users["owner"], {"text": "先让alice收集，再让bob开发"}, llm_caller=fake_parse_llm)

# MCP batch create with reverse index [downstream depends_on_index=1, upstream]
mcp_batch_dry = gw._mcp_execute_tool("owner", users["owner"], "team_todo_create", {
    "project": "松鼠合肥",
    "items": [
        {"title": "批次下游", "assignee": "bob", "depends_on_index": 1},
        {"title": "批次前置", "assignee": "alice"},
    ],
})
mcp_batch_go = gw._mcp_execute_tool("owner", users["owner"], "team_todo_create", {
    "project": "松鼠合肥",
    "confirmed": True,
    "items": [
        {"title": "批次下游", "assignee": "bob", "depends_on_index": 1},
        {"title": "批次前置", "assignee": "alice"},
    ],
})

# Assignee manual unlock (depends_on: None) on blocked task
batch_down_id = mcp_batch_go["structuredContent"]["created"][0]["id"]
c_unlock, unlock_res = gw.todo_dispatch("bob", users["bob"], {"action": "update", "id": batch_down_id, "depends_on": None})

print(json.dumps({
    "c_up": c_up,
    "c_down": c_down,
    "c_cross": c_cross,
    "c_self": c_self,
    "c_cyc": c_cyc,
    "ready_first": order_ids.index(ready_id) < order_ids.index(down_id),
    "down_blocked_before": down_item["blocked"],
    "down_upstream_overdue": down_item["upstream_overdue"],
    "c_early": c_early,
    "early_status": early_res["todo"]["status"],
    "c_rep": c_rep,
    "rep_unlocked_ids": [u["id"] for u in rep_res["unlocked"]],
    "rep_text_exact": rep_res["todo"]["reply_text"] == excel_reply,
    "bob_unlocked_ids": bob_sum_after["myUnlockedIds"],
    "mcp_down_blocked": mcp_down["blocked"],
    "mcp_upstream_reply": mcp_down["upstream"]["reply_text"],
    "c_rep_edit": c_rep_edit,
    "async_summary": up_after_summary["reply_summary"],
    "synced_ref_saved": mcp_sync["structuredContent"]["todo"]["synced_ref"],
    "down_filtered_by_unsynced": down_id not in unsynced_ids and ready_id in unsynced_ids,
    "c_del": c_del,
    "released_count": del_res["releasedCount"],
    "c1_dep_after_del": c1_after["depends_on"],
    "c1_blocked_after_del": c1_after["blocked"],
    "c_parse": c_parse,
    "parse_dep_idx": parse_res["items"][1]["depends_on_index"],
    "batch_dry_needs_confirm": mcp_batch_dry["structuredContent"]["needsConfirmation"],
    "batch_go_dep_linked": mcp_batch_go["structuredContent"]["created"][0]["depends_on"] == mcp_batch_go["structuredContent"]["created"][1]["id"],
    "c_unlock": c_unlock,
    "unlock_dep": unlock_res["todo"]["depends_on"],
    "unlock_blocked": unlock_res["todo"]["blocked"],
}, ensure_ascii=False))
`);

  assert.equal(res.c_up, 200);
  assert.equal(res.c_down, 200);
  assert.equal(res.c_cross, 400, "cross-project dependency rejected");
  assert.equal(res.c_self, 400, "self dependency rejected");
  assert.equal(res.c_cyc, 400, "dependency cycle rejected");
  assert.equal(res.ready_first, true, "ready tasks sort before soft-blocked tasks");
  assert.equal(res.down_blocked_before, true, "downstream shows soft-blocked state");
  assert.equal(res.down_upstream_overdue, true, "upstream overdue propagates to downstream");
  assert.equal(res.c_early, 200, "soft-lock never forbids manual start");
  assert.equal(res.early_status, "in_progress");
  assert.equal(res.c_rep, 200, "reply succeeds even when LLM summarizer throws");
  assert.equal(res.rep_text_exact, true, "verbatim reply preserved including TSV tabs & links");
  assert.equal(res.rep_unlocked_ids.length, 1, "completing upstream reports unlocked downstream");
  assert.equal(res.bob_unlocked_ids.length, 1, "downstream assignee summary exposes myUnlockedIds");
  assert.equal(res.mcp_down_blocked, false, "downstream unlocked after upstream reply");
  assert.ok(res.mcp_upstream_reply.includes("门店B\t350单"), "MCP list attaches upstream reply_text verbatim");
  assert.equal(res.c_rep_edit, 200, "can append/edit reply after completion");
  assert.equal(res.async_summary, "已收集2家门店共470单数据并附链接。", "async summarizer populates reply_summary");
  assert.equal(res.synced_ref_saved, "REQ-999", "MCP writes synced_ref");
  assert.equal(res.down_filtered_by_unsynced, true, "unsynced_only skips already synced todo");
  assert.equal(res.c_del, 200);
  assert.equal(res.released_count, 2, "deleting upstream releases all downstream dependents");
  assert.equal(res.c1_dep_after_del, null);
  assert.equal(res.c1_blocked_after_del, false);
  assert.equal(res.c_parse, 200);
  assert.equal(res.parse_dep_idx, 0, "NL parser extracts depends_on_index");
  assert.equal(res.batch_dry_needs_confirm, true, "MCP batch create still requires confirmation");
  assert.equal(res.batch_go_dep_linked, true, "MCP batch topological creation resolves depends_on_index");
  assert.equal(res.c_unlock, 200, "assignee can manually clear soft dependency");
  assert.equal(res.unlock_dep, null);
  assert.equal(res.unlock_blocked, false);
});
