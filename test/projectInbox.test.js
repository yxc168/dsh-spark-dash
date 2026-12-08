/**
 * REQ-023 tests: sites.json idempotent migration into projects.url,
 * legacy groups.json one-time migration into per-account caps, project_items lifecycle
 * (requirement/bug + resolution_note + synced_ref), project item attachments
 * (upload/download/403/team_attachment_read/disk cleanup), linked todo ready vs
 * awaiting_feedback staging in MCP team_project_inbox, unlinked todos excluded
 * from project inbox, and mandatory project decision prompt in team_todo_create.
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

function runPy(code) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spark-req023-"));
  try {
    const out = execFileSync("python3", ["-c", code], {
      env: {
        ...process.env,
        SPARK_DASH_GATEWAY_STATE: dir,
        SPARK_DASH_DISABLE_ASYNC_SUMMARY: "1",
      },
      encoding: "utf8",
    });
    return JSON.parse(out.trim().split("\n").pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("REQ-023 gateway: sites migration, tab.projects group migration, project inbox, attachments & MCP closing loop", () => {
  const res = runPy(`
import base64, importlib.util, json
spec = importlib.util.spec_from_file_location("gw", ${JSON.stringify(GATEWAY)})
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)

# 1. Seed legacy sites.json (real gateway dict wrapper) and a legacy groups.json
gw.STATE.mkdir(parents=True, exist_ok=True)
gw.SITES.write_text(json.dumps({"sites": [
    {"key": "hf", "name": "三只松鼠 · 合肥", "url": "https://songshu-hf.example.com"},
    {"key": "cs", "name": "三只松鼠 · 长沙", "url": "https://songshu.example.com"},
]}, ensure_ascii=False), "utf-8")
gw.GROUPS.write_text(json.dumps({
    "groups": {"member": {"name": "成员", "caps": ["tab.overview", "tab.todos", "tab.agents"]}},
    "accounts": {},
}, ensure_ascii=False), "utf-8")

gw.save_users({
    "owner": {"role": "admin", "status": "active", "salt": "s", "hash": "h"},
    "alice": {"role": "member", "status": "active", "salt": "s", "hash": "h"},
    "outsider": {"role": "member", "status": "active", "salt": "s", "hash": "h"},
})
users = gw.load_users()

# The retired group file is folded into each account's own caps on first read
migrated = gw.load_users()
member_caps = migrated["alice"]["caps"]
legacy_groups_archived = not gw.GROUPS.exists()

# Sites automatically migrated into projects with url (idempotent on second call)
_, plist1 = gw.admin_projects_dispatch({"action": "list"})
_, plist2 = gw.admin_projects_dispatch({"action": "list"})
hf = next(p for p in plist1["projects"] if p["name"] == "三只松鼠 · 合肥")
cs = next(p for p in plist1["projects"] if p["name"] == "三只松鼠 · 长沙")

# Authorize alice on hf only; outsider on cs only
gw.admin_projects_dispatch({"action": "assign-member", "username": "alice", "project_ids": [hf["id"]]})
gw.admin_projects_dispatch({"action": "assign-member", "username": "outsider", "project_ids": [cs["id"]]})

# 2. Alice submits a requirement & a bug on hf, outsider is 403 on hf!
c_req, req_res = gw.project_items_dispatch("alice", users["alice"], {
    "action": "create", "project_id": hf["id"], "kind": "requirement", "title": "支持批量导出对账单", "content": "财务每月导出慢"
})
c_bug, bug_res = gw.project_items_dispatch("alice", users["alice"], {
    "action": "create", "project_id": hf["id"], "kind": "bug", "title": "", "content": "点击合计行报错500\\n复现步骤见附件"
})
c_out_create, _ = gw.project_items_dispatch("outsider", users["outsider"], {
    "action": "create", "project_id": hf["id"], "kind": "bug", "title": "越权提报"
})
bug_id = bug_res["item"]["id"]
req_id = req_res["item"]["id"]

# Upload attachment to bug + read via team_attachment_read(kind="project_item") + outsider 403
log_b64 = base64.b64encode("Traceback: ZeroDivisionError at line 42".encode("utf-8")).decode("ascii")
c_up, up_res = gw.project_item_attachments_dispatch("alice", users["alice"], {
    "action": "upload", "item_id": bug_id, "filename": "error.log", "content_base64": log_b64
})
att_id = up_res["attachment"]["id"]
mcp_read_ok = gw._mcp_execute_tool("owner", users["owner"], "team_attachment_read", {"id": att_id, "kind": "project_item"})
mcp_read_403 = gw._mcp_execute_tool("outsider", users["outsider"], "team_attachment_read", {"id": att_id, "kind": "project_item"})

# 3. Create 2 todos in hf (1 open = awaiting_feedback, 1 done with reply = ready) + 1 unlinked office todo
_, td_open = gw.todo_dispatch("owner", users["owner"], {"action": "create", "title": "核对未完", "assignee": "alice", "project_id": hf["id"]})
_, td_done = gw.todo_dispatch("owner", users["owner"], {"action": "create", "title": "已回执待审核", "assignee": "alice", "project_id": hf["id"]})
gw.todo_dispatch("alice", users["alice"], {"action": "reply", "id": td_done["todo"]["id"], "reply_text": "已核对完毕，建议新增自动汇总按钮", "mode": "complete"})
_, td_office = gw.todo_dispatch("owner", users["owner"], {"action": "create", "title": "普通办公买打印纸", "assignee": "alice"})
gw.todo_dispatch("alice", users["alice"], {"action": "reply", "id": td_office["todo"]["id"], "reply_text": "已采购", "mode": "complete"})

# Admin summary pending inbox count = 2 pending items + 1 ready unsynced linked todo = 3
owner_sum = gw.todo_summary("owner", users["owner"])

# UI inbox (ready_only=False) shows both open(awaiting_feedback) and done(pending_review), NEVER unlinked office todo!
_, ui_inbox = gw.project_items_dispatch("owner", users["owner"], {"action": "inbox", "project_id": hf["id"], "ready_only": False})
ui_todo_titles = [t["title"] for t in ui_inbox["linkedTodos"]]
ui_todo_stages = {t["title"]: (t["ready"], t["stage"]) for t in ui_inbox["linkedTodos"]}

# MCP team_project_inbox defaults to ready_only=True -> only returns ready done todo, skips open todo!
mcp_inbox = gw._mcp_execute_tool("owner", users["owner"], "team_project_inbox", {"project": "三只松鼠 · 合肥"})
mcp_todo_titles = [t["title"] for t in mcp_inbox["structuredContent"]["linkedTodos"]]

# MCP team_project_item_update: accept + synced_ref, then done + resolution_note; regular member gets 403!
mcp_upd_403 = gw._mcp_execute_tool("alice", users["alice"], "team_project_item_update", {"id": req_id, "status": "accepted"})
mcp_upd_acc = gw._mcp_execute_tool("owner", users["owner"], "team_project_item_update", {"id": req_id, "status": "accepted", "synced_ref": "REQ-500"})
mcp_upd_done = gw._mcp_execute_tool("owner", users["owner"], "team_project_item_update", {"id": req_id, "status": "done", "resolution_note": "v2.4 已上线支持批量导出"})
mcp_unsynced = gw._mcp_execute_tool("owner", users["owner"], "team_project_inbox", {"project": "三只松鼠 · 合肥", "unsynced_only": True})
unsynced_item_ids = [i["id"] for i in mcp_unsynced["structuredContent"]["items"]]

# 4. team_todo_create dry-run without project triggers project_decision_required + available_projects
mcp_dry_undecided = gw._mcp_execute_tool("alice", users["alice"], "team_todo_create", {"title": "核对账单", "assignee": "alice"})
mcp_dry_none = gw._mcp_execute_tool("alice", users["alice"], "team_todo_create", {"title": "买打印纸", "assignee": "alice", "project": "none"})

print(json.dumps({
    "member_caps": member_caps,
    "legacy_groups_archived": legacy_groups_archived,
    "migrated_count_idempotent": len(plist1["projects"]) == 2 and len(plist2["projects"]) == 2,
    "hf_url": hf["url"],
    "c_req": c_req,
    "c_bug": c_bug,
    "bug_auto_title": bug_res["item"]["title"],
    "c_out_create": c_out_create,
    "c_up": c_up,
    "mcp_read_ok_content": mcp_read_ok["structuredContent"]["content"],
    "mcp_read_403_status": mcp_read_403["structuredContent"]["status"],
    "owner_pending_inbox": owner_sum["adminPendingInboxCount"],
    "office_excluded": "普通办公买打印纸" not in ui_todo_titles,
    "ui_stages": ui_todo_stages,
    "mcp_todo_titles": mcp_todo_titles,
    "mcp_upd_403_status": mcp_upd_403["structuredContent"]["status"],
    "mcp_upd_acc_ref": mcp_upd_acc["structuredContent"]["item"]["synced_ref"],
    "mcp_upd_done_note": mcp_upd_done["structuredContent"]["item"]["resolution_note"],
    "req_filtered_when_unsynced": req_id not in unsynced_item_ids and bug_id in unsynced_item_ids,
    "dry_undecided_flag": mcp_dry_undecided["structuredContent"]["project_decision_required"],
    "dry_avail_len": len(mcp_dry_undecided["structuredContent"]["available_projects"]),
    "dry_none_flag": mcp_dry_none["structuredContent"]["project_decision_required"],
}, ensure_ascii=False))
`);

  assert.deepEqual(res.member_caps, ["tab.agents", "tab.overview", "tab.todos"], "legacy group caps move onto the account");
  assert.equal(res.legacy_groups_archived, true, "the retired groups.json is archived, not deleted");
  assert.equal(res.migrated_count_idempotent, true, "sites.json migrated once idempotently into projects");
  assert.equal(res.hf_url, "https://songshu-hf.example.com");
  assert.equal(res.c_req, 200);
  assert.equal(res.c_bug, 200);
  assert.equal(res.bug_auto_title, "点击合计行报错500", "blank title auto-filled from first line");
  assert.equal(res.c_out_create, 403, "cross-project requirement/bug submission rejected with 403");
  assert.equal(res.c_up, 200);
  assert.ok(res.mcp_read_ok_content.includes("ZeroDivisionError"), "team_attachment_read reads project item attachment");
  assert.equal(res.mcp_read_403_status, 403, "unauthorized project attachment read returns 403");
  assert.equal(res.owner_pending_inbox, 3, "admin pending inbox counts 2 pending items + 1 ready unsynced todo");
  assert.equal(res.office_excluded, true, "unlinked office todo never enters project inbox");
  assert.deepEqual(res.ui_stages["核对未完"], [false, "awaiting_feedback"]);
  assert.deepEqual(res.ui_stages["已回执待审核"], [true, "pending_review"]);
  assert.deepEqual(res.mcp_todo_titles, ["已回执待审核"], "MCP team_project_inbox defaults to ready_only=true");
  assert.equal(res.mcp_upd_403_status, 403, "non-owner member cannot update review status");
  assert.equal(res.mcp_upd_acc_ref, "REQ-500");
  assert.equal(res.mcp_upd_done_note, "v2.4 已上线支持批量导出");
  assert.equal(res.req_filtered_when_unsynced, true, "unsynced_only skips items with synced_ref");
  assert.equal(res.dry_undecided_flag, true, "omitting project flags project_decision_required");
  assert.equal(res.dry_avail_len, 1, "available_projects strictly scoped to alice's authorized projects");
  assert.equal(res.dry_none_flag, false, "explicit project='none' satisfies project decision");
});
