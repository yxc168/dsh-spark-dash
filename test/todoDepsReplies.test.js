/**
 * REQ-022 tests: reply flow with hard completion guard (text or >=1 attachment),
 * "continue later" -> in_progress, multi-attachment upload/download/delete &
 * disk cleanup on todo deletion, stdlib .xlsx + text extraction via
 * team_attachment_read with project-isolation 403, strict employee permission
 * boundaries (no edit/delete/direct-reassign/return-to-creator), and two-step
 * transfer confirmation/rejection/cancellation state machine.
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "spark-req022-"));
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

test("REQ-022 gateway: reply hard guard, attachments (.txt/.xlsx/403/disk cleanup), employee boundaries & two-step transfer", () => {
  const res = runPy(`
import base64, importlib.util, io, json, os, zipfile
spec = importlib.util.spec_from_file_location("gw", ${JSON.stringify(GATEWAY)})
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)

gw.save_users({
    "owner": {"role": "admin", "status": "active", "salt": "s", "hash": "h", "note": "老板"},
    "alice": {"role": "member", "status": "active", "salt": "s", "hash": "h", "note": "仓长"},
    "bob": {"role": "member", "status": "active", "salt": "s", "hash": "h", "note": "核算"},
    "outsider": {"role": "member", "status": "active", "salt": "s", "hash": "h", "note": "外部"},
})
users = gw.load_users()

_, p1_res = gw.admin_projects_dispatch({"action": "project-save", "org_id": 1, "name": "松鼠合肥"})
_, p2_res = gw.admin_projects_dispatch({"action": "project-save", "org_id": 1, "name": "典当系统"})
p1, p2 = p1_res["id"], p2_res["id"]
gw.admin_projects_dispatch({"action": "assign-member", "username": "alice", "project_ids": [p1]})
gw.admin_projects_dispatch({"action": "assign-member", "username": "bob", "project_ids": [p1]})
gw.admin_projects_dispatch({"action": "assign-member", "username": "outsider", "project_ids": [p2]})

# 1. Create todo assigned to alice in project p1
_, cr = gw.todo_dispatch("owner", users["owner"], {
    "action": "create", "title": "核对11月结算单", "assignee": "alice", "project_id": p1
})
tid = cr["todo"]["id"]

# Empty completion MUST be blocked with 400 (both reply & update)
c_empty_reply, _ = gw.todo_dispatch("alice", users["alice"], {"action": "reply", "id": tid, "reply_text": "   ", "mode": "complete"})
c_empty_upd, _ = gw.todo_dispatch("alice", users["alice"], {"action": "update", "id": tid, "status": "done"})

# "稍后继续" moves open -> in_progress without forcing completion
c_cont, cont_res = gw.todo_dispatch("alice", users["alice"], {"action": "reply", "id": tid, "reply_text": "先核了前两周", "mode": "continue"})

# Employee boundaries: edit/delete/direct-reassign/transfer-to-creator/cross-project-transfer -> 403
c_emp_edit, _ = gw.todo_dispatch("alice", users["alice"], {"action": "update", "id": tid, "title": "偷改标题"})
c_emp_del, _ = gw.todo_dispatch("alice", users["alice"], {"action": "delete", "id": tid})
c_emp_reassign, _ = gw.todo_dispatch("alice", users["alice"], {"action": "update", "id": tid, "assignee": "bob"})
c_emp_to_creator, _ = gw.todo_dispatch("alice", users["alice"], {"action": "transfer", "id": tid, "to": "owner"})
c_emp_cross_proj, _ = gw.todo_dispatch("alice", users["alice"], {"action": "transfer", "id": tid, "to": "outsider"})

# 2. Two-step transfer state machine: initiate -> bob sees pending -> reject -> initiate -> cancel -> initiate -> accept
c_x1, x1 = gw.todo_dispatch("alice", users["alice"], {"action": "transfer", "id": tid, "to": "bob", "note": "请协助核对"})
bob_sum_pending = gw.todo_summary("bob", users["bob"])
_, bob_list_pending = gw.todo_dispatch("bob", users["bob"], {"action": "list", "scope": "mine", "status": "open"})

# Wrong user (outsider) cannot accept
c_wrong_acc, _ = gw.todo_dispatch("outsider", users["outsider"], {"action": "accept_transfer", "id": tid})

# Bob rejects -> returns to alice with reject note
c_rej, rej = gw.todo_dispatch("bob", users["bob"], {"action": "reject_transfer", "id": tid, "note": "今天盘库走不开"})
# Alice re-transfers then cancels
gw.todo_dispatch("alice", users["alice"], {"action": "transfer", "id": tid, "to": "bob"})
c_can, can = gw.todo_dispatch("alice", users["alice"], {"action": "cancel_transfer", "id": tid})
# Alice transfers again and Bob accepts!
gw.todo_dispatch("alice", users["alice"], {"action": "transfer", "id": tid, "to": "bob", "note": "改明天上午"})
c_acc, acc = gw.todo_dispatch("bob", users["bob"], {"action": "accept_transfer", "id": tid})

# 3. Multi-attachment upload (.txt + real minimal .xlsx), download auth, team_attachment_read, complete with attachment only!
_, cr2 = gw.todo_dispatch("owner", users["owner"], {"action": "create", "title": "纯附件完结测试", "assignee": "bob", "project_id": p1})
tid2 = cr2["todo"]["id"]

txt_b64 = base64.b64encode("第一行明细\\n总金额: 12800元".encode("utf-8")).decode("ascii")
c_up_txt, up_txt = gw.todo_attachments_dispatch("bob", users["bob"], {
    "action": "upload", "todo_id": tid2, "filename": "../恶意路径/核对单.txt", "content_base64": txt_b64
})

# Build minimal valid .xlsx in memory using stdlib zipfile
xlsx_buf = io.BytesIO()
with zipfile.ZipFile(xlsx_buf, "w") as zf:
    zf.writestr("xl/workbook.xml", '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets><sheet name="结算明细" sheetId="1" r:id="rId1" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/></sheets></workbook>')
    zf.writestr("xl/sharedStrings.xml", '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>门店</t></si><si><t>单量</t></si><si><t>合肥A5</t></si></sst>')
    zf.writestr("xl/worksheets/sheet1.xml", '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>520</v></c></row></sheetData></worksheet>')
xlsx_b64 = base64.b64encode(xlsx_buf.getvalue()).decode("ascii")
c_up_xlsx, up_xlsx = gw.todo_attachments_dispatch("bob", users["bob"], {
    "action": "upload", "todo_id": tid2, "filename": "11月账单.xlsx", "content_base64": xlsx_b64
})
att_txt_id = up_txt["attachment"]["id"]
att_xlsx_id = up_xlsx["attachment"]["id"]

# Outsider is denied reading & downloading (403)
c_out_read, _ = gw.todo_attachments_dispatch("outsider", users["outsider"], {"action": "read", "id": att_txt_id})
c_out_dl, _, _, _, _ = gw.todo_attachment_download("outsider", users["outsider"], att_txt_id)

# MCP team_attachment_read parses both .txt and .xlsx cleanly for authorized owner
mcp_txt = gw._mcp_execute_tool("owner", users["owner"], "team_attachment_read", {"id": att_txt_id})
mcp_xlsx = gw._mcp_execute_tool("owner", users["owner"], "team_attachment_read", {"id": att_xlsx_id})

# Complete tid2 with EMPTY text because it has attachments!
c_att_only_done, att_done_res = gw.todo_dispatch("bob", users["bob"], {"action": "reply", "id": tid2, "reply_text": "", "mode": "complete"})
# Creator summary now contains tid2 in myCreatedDoneIds!
owner_sum_done = gw.todo_summary("owner", users["owner"])

# Bob (employee) cannot reopen completed task or delete attachment after done (403)
c_reopen_emp, _ = gw.todo_dispatch("bob", users["bob"], {"action": "update", "id": tid2, "status": "open"})
c_del_att_done, _ = gw.todo_attachments_dispatch("bob", users["bob"], {"action": "delete", "id": att_txt_id})

# Deleting todo tid2 removes its disk directory too!
att_dir = gw.ATTACHMENTS_DIR / "todos" / str(tid2)
dir_existed_before = att_dir.exists()
c_owner_del, _ = gw.todo_dispatch("owner", users["owner"], {"action": "delete", "id": tid2, "confirm": True})
dir_exists_after = att_dir.exists()

print(json.dumps({
    "c_empty_reply": c_empty_reply,
    "c_empty_upd": c_empty_upd,
    "c_cont": c_cont,
    "cont_status": cont_res["todo"]["status"],
    "c_emp_edit": c_emp_edit,
    "c_emp_del": c_emp_del,
    "c_emp_reassign": c_emp_reassign,
    "c_emp_to_creator": c_emp_to_creator,
    "c_emp_cross_proj": c_emp_cross_proj,
    "c_x1": c_x1,
    "x1_assignee_unchanged": x1["todo"]["assignee"] == "alice" and x1["todo"]["transfer_to"] == "bob",
    "bob_badge_includes_transfer": bob_sum_pending["incomingTransferCount"] == 1 and bob_sum_pending["myBadgeCount"] == 1,
    "bob_list_incoming_len": len(bob_list_pending["incomingTransfers"]),
    "c_wrong_acc": c_wrong_acc,
    "c_rej": c_rej,
    "rej_returned_to_alice": rej["todo"]["assignee"] == "alice" and rej["todo"]["transfer_to"] is None and rej["todo"]["transfer_rejected_by"] == "bob",
    "c_can": c_can,
    "can_cleared": can["todo"]["transfer_to"] is None,
    "c_acc": c_acc,
    "acc_switched_to_bob": acc["todo"]["assignee"] == "bob" and acc["todo"]["transfer_to"] is None,
    "c_up_txt": c_up_txt,
    "sanitized_name": up_txt["attachment"]["filename"],
    "c_up_xlsx": c_up_xlsx,
    "c_out_read": c_out_read,
    "c_out_dl": c_out_dl,
    "mcp_txt_content": mcp_txt["structuredContent"]["content"],
    "mcp_xlsx_content": mcp_xlsx["structuredContent"]["content"],
    "c_att_only_done": c_att_only_done,
    "att_done_status": att_done_res["todo"]["status"],
    "owner_notified_done": tid2 in owner_sum_done["myCreatedDoneIds"],
    "c_reopen_emp": c_reopen_emp,
    "c_del_att_done": c_del_att_done,
    "dir_existed_before": dir_existed_before,
    "c_owner_del": c_owner_del,
    "dir_exists_after": dir_exists_after,
}, ensure_ascii=False))
`);

  assert.equal(res.c_empty_reply, 400, "empty reply_text without attachments cannot complete");
  assert.equal(res.c_empty_upd, 400, "direct status=done without reply/attachment refused with 400");
  assert.equal(res.c_cont, 200);
  assert.equal(res.cont_status, "in_progress", "continue later transitions open -> in_progress");
  assert.equal(res.c_emp_edit, 403, "employee cannot edit task");
  assert.equal(res.c_emp_del, 403, "employee cannot delete task");
  assert.equal(res.c_emp_reassign, 403, "employee cannot directly reassign without transfer confirmation");
  assert.equal(res.c_emp_to_creator, 403, "employee cannot transfer/return task back to creator");
  assert.equal(res.c_emp_cross_proj, 403, "employee cannot transfer outside project members");
  assert.equal(res.c_x1, 200);
  assert.equal(res.x1_assignee_unchanged, true, "initiating transfer keeps assignee until accepted");
  assert.equal(res.bob_badge_includes_transfer, true, "receiver badge count includes incoming transfer");
  assert.equal(res.bob_list_incoming_len, 1);
  assert.equal(res.c_wrong_acc, 403, "unrelated user cannot accept transfer");
  assert.equal(res.c_rej, 200);
  assert.equal(res.rej_returned_to_alice, true, "rejecting transfer returns task to original assignee with reason");
  assert.equal(res.c_can, 200);
  assert.equal(res.can_cleared, true);
  assert.equal(res.c_acc, 200);
  assert.equal(res.acc_switched_to_bob, true, "accepting transfer switches assignee cleanly");
  assert.equal(res.c_up_txt, 200);
  assert.equal(res.sanitized_name, "核对单.txt", "filename strips traversal paths");
  assert.equal(res.c_up_xlsx, 200);
  assert.equal(res.c_out_read, 403, "unauthorized user cannot read attachment");
  assert.equal(res.c_out_dl, 403, "unauthorized user cannot download attachment");
  assert.ok(res.mcp_txt_content.includes("12800元"), "text attachment readable via MCP");
  assert.ok(res.mcp_xlsx_content.includes("结算明细") && res.mcp_xlsx_content.includes("合肥A5\t520"), ".xlsx extracted via stdlib zipfile+xml");
  assert.equal(res.c_att_only_done, 200, "task with >=1 attachment can complete even with empty text");
  assert.equal(res.att_done_status, "done");
  assert.equal(res.owner_notified_done, true, "creator receives completion delta in summary");
  assert.equal(res.c_reopen_emp, 403, "employee cannot reopen completed task");
  assert.equal(res.c_del_att_done, 403, "employee cannot delete attachment after completion");
  assert.equal(res.dir_existed_before, true);
  assert.equal(res.c_owner_del, 200);
  assert.equal(res.dir_exists_after, false, "deleting todo cleans disk attachment directory");
});
