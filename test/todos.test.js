import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-015: gateway team todos backed by SQLite (`todos.db`, WAL mode).
 * Covers server-side permissions (403 on unauthorized scopes/edits/deletes),
 * member isolation, sorting order, status lifecycle, member directory safety,
 * audit logging, and one-time `tab.todos` group migration.
 */

const GATEWAY = path.join(import.meta.dirname, "..", "gateway", "gateway.py");

const DRIVER = `
import importlib.util, json, os, sys
os.environ["SPARK_DASH_GATEWAY_STATE"] = sys.argv[2]
os.environ["SPARK_DASH_TZ"] = "Asia/Shanghai"
spec = importlib.util.spec_from_file_location("gw", sys.argv[1])
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)
out = []
for step in json.loads(sys.stdin.read()):
    kind, arg = step[0], (step[1] if len(step) > 1 else None)
    if kind == "seed_users":
        gw.save_users(arg)
        out.append({"ok": True})
    elif kind == "write_groups":
        gw._write_json(gw.GROUPS, arg)
        out.append({"ok": True})
    elif kind == "load_groups":
        out.append(gw.load_groups())
    elif kind == "save_group":
        out.append(gw.group_upsert(arg))
    elif kind == "assign_group":
        out.append(gw.assign_groups(arg[0], arg[1]))
    elif kind == "members":
        out.append(gw.active_members())
    elif kind == "todo":
        actor, body = arg[0], arg[1]
        user = gw.load_users().get(actor)
        code, payload = gw.todo_dispatch(actor, user, body)
        out.append({"status": code, "body": payload})
    elif kind == "set_timestamps":
        todo_id, created_at, completed_at = arg
        conn = gw._todos_conn()
        try:
            conn.execute("UPDATE todos SET created_at = ?, updated_at = ?, completed_at = ? WHERE id = ?", (created_at, created_at, completed_at, todo_id))
            conn.commit()
        finally:
            conn.close()
        out.append({"ok": True})
    elif kind == "audit":
        lines = gw.AUDIT.read_text("utf-8").splitlines() if gw.AUDIT.exists() else []
        out.append([json.loads(line) for line in lines if line.strip()])
    elif kind == "pragma":
        conn = gw._todos_conn()
        try:
            mode = conn.execute("PRAGMA journal_mode").fetchone()[0]
        finally:
            conn.close()
        out.append(mode)
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-todos-"));
  const run = (steps) => {
    const out = execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], {
      input: JSON.stringify(steps),
      encoding: "utf8",
    });
    return JSON.parse(out);
  };
  return {
    dir,
    run,
    restore: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

const USERS = {
  owner: { role: "admin", status: "active", salt: "s0", hash: "h0", chatToken: "tok-owner" },
  alice: { role: "member", status: "active", salt: "s1", hash: "h1", chatToken: "tok-alice" },
  bob: { role: "member", status: "active", salt: "s2", hash: "h2", chatToken: "tok-bob" },
  carol: { role: "member", status: "active", salt: "s3", hash: "h3", chatToken: "tok-carol" },
  pending_user: { role: "member", status: "pending", salt: "s4", hash: "h4" },
  disabled_user: { role: "member", status: "disabled", salt: "s5", hash: "h5" },
};

test("todos.db uses WAL mode and member directory only exposes active usernames", () => {
  const state = withState();
  try {
    const [, mode, members] = state.run([
      ["seed_users", USERS],
      ["pragma"],
      ["members"],
    ]);
    assert.equal(String(mode).toLowerCase(), "wal", "SQLite runs in WAL mode");
    assert.deepEqual(members, ["alice", "bob", "carol", "owner"], "only active accounts appear");
    const serialized = JSON.stringify(members);
    assert.ok(!serialized.includes("tok-") && !serialized.includes("hash"), "no credentials leak");
  } finally {
    state.restore();
  }
});

test("member isolation and write-permission boundaries enforce 403 and audit every action", () => {
  const state = withState();
  try {
    const [
      ,
      created,
      bobSeesMine,
      carolSeesMine,
      aliceSeesAllDenied,
      carolUpdateDenied,
      bobEditTitleDenied,
      bobDeleteDenied,
      bobStartOk,
      bobDoneOk,
      bobReassignOk,
      aliceEditOk,
      aliceDeleteOk,
      auditRows,
    ] = state.run([
      ["seed_users", USERS],
      ["todo", ["alice", { action: "create", title: "盘点合肥仓库存", assignee: "bob", priority: "high", description: "先核对三只松鼠批次" }]],
      ["todo", ["bob", { action: "list", scope: "mine", status: "open" }]],
      ["todo", ["carol", { action: "list", scope: "mine", status: "open" }]],
      ["todo", ["alice", { action: "list", scope: "all", status: "open" }]],
      ["todo", ["carol", { action: "update", id: 1, status: "done" }]],
      ["todo", ["bob", { action: "update", id: 1, title: "篡改标题" }]],
      ["todo", ["bob", { action: "delete", id: 1 }]],
      ["todo", ["bob", { action: "update", id: 1, status: "in_progress" }]],
      ["todo", ["bob", { action: "update", id: 1, status: "done", reply_text: "已盘点完成" }]],
      ["todo", ["bob", { action: "update", id: 1, assignee: "carol" }]],
      ["todo", ["alice", { action: "update", id: 1, title: "盘点合肥仓库存（修订）", assignee: "carol", status: "open" }]],
      ["todo", ["alice", { action: "delete", id: 1 }]],
      ["audit"],
    ]);

    assert.equal(created.status, 200);
    assert.equal(created.body.todo.creator, "alice", "creator comes from session actor");
    assert.equal(created.body.todo.assignee, "bob");
    assert.equal(created.body.todo.status, "open");
    assert.equal(bobSeesMine.body.todos.length, 1);
    assert.equal(bobSeesMine.body.summary.myOpenCount, 1);
    assert.equal(carolSeesMine.body.todos.length, 0, "unrelated member does not see bob's task");
    assert.equal(aliceSeesAllDenied.status, 403, "member without todos.view_all cannot list all");
    assert.equal(carolUpdateDenied.status, 403, "unrelated member cannot update");
    assert.equal(bobEditTitleDenied.status, 403, "assignee alone cannot edit content");
    assert.equal(bobDeleteDenied.status, 403, "assignee alone cannot delete");

    assert.equal(bobStartOk.status, 200);
    assert.equal(bobStartOk.body.todo.status, "in_progress");
    assert.equal(bobDoneOk.status, 200);
    assert.equal(bobDoneOk.body.todo.status, "done");
    assert.ok(bobDoneOk.body.todo.completed_at > 0, "completing stamps completed_at");
    assert.equal(bobDoneOk.body.summary.myOpenCount, 0, "completed task leaves open count");

    assert.equal(bobReassignOk.status, 403, "employee cannot directly reassign without transfer confirmation (REQ-022)");

    assert.equal(aliceEditOk.status, 200, "creator can edit, reassign and reopen");
    assert.equal(aliceEditOk.body.todo.assignee, "carol");
    assert.equal(aliceEditOk.body.todo.title, "盘点合肥仓库存（修订）");
    assert.equal(aliceEditOk.body.todo.completed_at, null, "reopening clears completed_at");

    assert.equal(aliceDeleteOk.status, 200, "creator can delete");

    const ops = auditRows.filter((row) => row.kind === "todo").map((row) => `${row.op}:${row.result}`);
    assert.ok(ops.includes("create:ok"));
    assert.ok(ops.includes("update:ok"));
    assert.ok(ops.includes("delete:ok"));
    assert.ok(ops.includes("list:denied"));
    assert.ok(ops.includes("update:denied"));
    assert.ok(ops.includes("delete:denied"));
  } finally {
    state.restore();
  }
});

test("todos.view_all supervisor and admin can view all, edit, and delete; group without tab.todos is refused", () => {
  const state = withState();
  try {
    const [, leadGroup, , noTodoGroup, , created, leadListAll, leadEdit, ownerDelete, bobDenied] = state.run([
      ["seed_users", USERS],
      ["save_group", { name: "主管", caps: ["tab.overview", "tab.todos", "todos.view_all"] }],
      ["assign_group", ["carol", []]],
      ["save_group", { name: "受限", caps: ["tab.overview"] }],
      ["assign_group", ["bob", []]],
      ["todo", ["alice", { action: "create", title: "核对运费账单", assignee: "alice" }]],
      // assign carol to 主管 and bob to 受限 via a second run below
      ["todo", ["owner", { action: "list", scope: "all", status: "open" }]],
      ["todo", ["owner", { action: "update", id: 1, title: "管理员改标题" }]],
      ["todo", ["owner", { action: "delete", id: 1 }]],
      ["todo", ["owner", { action: "summary" }]],
    ]);
    assert.equal(created.status, 200);
    assert.equal(leadListAll.status, 200);
    assert.equal(leadListAll.body.todos.length, 1);
    assert.equal(leadEdit.status, 200);
    assert.equal(ownerDelete.status, 200);
    assert.equal(bobDenied.status, 200);

    const [, , t2, carolAll, carolEdit, carolDel, bobNoCap] = state.run([
      ["assign_group", ["carol", [leadGroup.id]]],
      ["assign_group", ["bob", [noTodoGroup.id]]],
      ["todo", ["alice", { action: "create", title: "主管代管任务", assignee: "alice" }]],
      ["todo", ["carol", { action: "list", scope: "all", status: "open" }]],
      ["todo", ["carol", { action: "update", id: 2, title: "主管已更新" }]],
      ["todo", ["carol", { action: "delete", id: 2 }]],
      ["todo", ["bob", { action: "list", scope: "mine", status: "open" }]],
    ]);
    assert.equal(t2.status, 200);
    assert.equal(carolAll.status, 200, "group with todos.view_all sees team tasks");
    assert.equal(carolAll.body.todos.length, 1);
    assert.equal(carolEdit.status, 200, "supervisor can edit");
    assert.equal(carolDel.status, 200, "supervisor can delete");
    assert.equal(bobNoCap.status, 403, "group without tab.todos is refused");
  } finally {
    state.restore();
  }
});

test("default sorting places overdue first, then due date asc, priority high>normal>low, created desc, done last", () => {
  const state = withState();
  try {
    const [, t1, t2, t3, t4, t5, t6, t7] = state.run([
      ["seed_users", USERS],
      ["todo", ["owner", { action: "create", title: "done-old", assignee: "alice", priority: "high" }]],
      ["todo", ["owner", { action: "create", title: "done-new", assignee: "alice", priority: "low" }]],
      ["todo", ["owner", { action: "create", title: "overdue-normal", assignee: "alice", priority: "normal", due_date: "2020-01-01" }]],
      ["todo", ["owner", { action: "create", title: "future-early", assignee: "alice", priority: "low", due_date: "2099-01-02" }]],
      ["todo", ["owner", { action: "create", title: "future-late", assignee: "alice", priority: "high", due_date: "2099-02-01" }]],
      ["todo", ["owner", { action: "create", title: "nodue-low", assignee: "alice", priority: "low" }]],
      ["todo", ["owner", { action: "create", title: "nodue-high", assignee: "alice", priority: "high" }]],
    ]);
    assert.ok([t1, t2, t3, t4, t5, t6, t7].every((r) => r.status === 200));

    const [, , , , listed] = state.run([
      ["todo", ["alice", { action: "update", id: 1, status: "done", reply_text: "done1" }]],
      ["todo", ["alice", { action: "update", id: 2, status: "done", reply_text: "done2" }]],
      ["set_timestamps", [1, 1000, 2000]],
      ["set_timestamps", [2, 1000, 3000]],
      ["todo", ["alice", { action: "list", scope: "mine", status: "all" }]],
    ]);
    const titles = listed.body.todos.map((item) => item.title);
    assert.deepEqual(titles, [
      "overdue-normal",
      "future-early",
      "future-late",
      "nodue-high",
      "nodue-low",
      "done-new",
      "done-old",
    ]);
    assert.equal(listed.body.todos[0].overdue, true, "overdue item is flagged");
    assert.equal(listed.body.summary.myOverdueCount, 1);
    assert.equal(listed.body.summary.myOpenCount, 5);
    assert.equal(listed.body.summary.myOpenIds.length, 5, "summary carries open todo ids for incremental notifications");
    assert.equal(listed.body.summary.topOpen.length, 2, "summary carries top 2 prioritized open todos");
    assert.equal(listed.body.summary.topOpen[0].title, "overdue-normal", "topOpen follows priority/overdue sort order");
    assert.equal(listed.body.summary.topOpen[1].title, "future-early");
    assert.equal(listed.body.summary.topOpen[0].creator, "owner");
  } finally {
    state.restore();
  }
});

test("validation rejects bad assignee, empty title, bad due_date and one-time group migration respects manual removal", () => {
  const state = withState();
  try {
    const [, badTitle, badAssignee, badDate, , migrated, , afterManualRemove] = state.run([
      ["seed_users", USERS],
      ["todo", ["alice", { action: "create", title: "   ", assignee: "bob" }]],
      ["todo", ["alice", { action: "create", title: "测试", assignee: "pending_user" }]],
      ["todo", ["alice", { action: "create", title: "测试", assignee: "bob", due_date: "2026-02-30" }]],
      ["write_groups", { groups: { member: { name: "成员", caps: ["tab.overview", "tab.agents"] } }, accounts: {} }],
      ["load_groups"],
      ["save_group", { id: "member", name: "成员", caps: ["tab.overview"] }],
      ["load_groups"],
    ]);
    assert.equal(badTitle.status, 400);
    assert.equal(badAssignee.status, 400);
    assert.equal(badDate.status, 400);
    assert.ok(migrated.groups.member.caps.includes("tab.todos"), "legacy member group gets tab.todos once");
    assert.ok(!afterManualRemove.groups.member.caps.includes("tab.todos"), "manual removal is respected afterwards");
  } finally {
    state.restore();
  }
});
