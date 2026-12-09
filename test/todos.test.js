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
    elif kind == "user_caps":
        users = gw.load_users()
        row = users.get(arg, {})
        out.append({"caps": row.get("menus"), "archived": not gw.GROUPS.exists()})
    elif kind == "set_menus":
        out.append(gw.set_account_menus(arg[0], arg[1])[1])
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
      aliceSeesAll,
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
      ["todo", ["alice", { action: "update", id: 1, title: "盘点合肥仓库存（修订）", assignee: "carol", status: "open", confirm: true }]],
      ["todo", ["alice", { action: "delete", id: 1, confirm: true }]],
      ["audit"],
    ]);

    assert.equal(created.status, 200);
    assert.equal(created.body.todo.creator, "alice", "creator comes from session actor");
    assert.equal(created.body.todo.assignee, "bob");
    assert.equal(created.body.todo.status, "open");
    assert.equal(bobSeesMine.body.todos.length, 1);
    assert.equal(bobSeesMine.body.summary.myOpenCount, 1);
    assert.equal(carolSeesMine.body.todos.length, 0, "unrelated member does not see bob's task");
    assert.equal(aliceSeesAll.status, 200, "待办 is global: every account may list all");
    assert.equal(aliceSeesAll.body.todos.length, 1, "the general-domain todo is hers, so it shows");
    assert.equal(aliceSeesAll.body.summary.canViewAll, true);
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
    assert.ok(ops.includes("update:denied"));
    assert.ok(ops.includes("delete:denied"));
  } finally {
    state.restore();
  }
});

test("a menu grants the whole domain: same-domain accounts read and manage each other's todos; org stays personal", () => {
  const state = withState();
  try {
    const [, , , sparkTodo, orgTodo, carolListAll, bobListAll, carolEditsOrg, carolEditsSpark, bobSeesAssigned] = state.run([
      ["seed_users", USERS],
      ["set_menus", ["carol", ["menu.overview"]]],
      ["set_menus", ["alice", ["menu.overview"]]],
      ["todo", ["alice", { action: "create", title: "升级 vLLM 镜像", assignee: "alice", domain: "overview" }]],
      ["todo", ["alice", { action: "create", title: "整理办公室", assignee: "alice" }]],
      ["todo", ["carol", { action: "list", scope: "all", status: "open" }]],
      ["todo", ["bob", { action: "list", scope: "all", status: "open" }]],
      ["todo", ["carol", { action: "update", id: 2, title: "偷偷改办公室任务" }]],
      ["todo", ["carol", { action: "update", id: 1, title: "升级 vLLM 镜像（已排期）" }]],
      ["todo", ["bob", { action: "list", scope: "mine", status: "open" }]],
    ]);
    assert.equal(sparkTodo.status, 200);
    assert.equal(sparkTodo.body.todo.domain, "overview", "a todo remembers its domain");
    assert.equal(orgTodo.status, 200);
    assert.equal(orgTodo.body.todo.domain, "org");

    const carolTitles = carolListAll.body.todos.map((item) => item.title);
    assert.deepEqual(carolTitles, ["升级 vLLM 镜像"], "carol holds menu.overview: she sees that domain only, never the general task");
    assert.equal(bobListAll.body.todos.length, 0, "bob holds no menu, so a team-wide list stays empty");
    assert.equal(carolEditsOrg.status, 403, "the general domain has no menu: only its creator manages it");
    assert.equal(carolEditsSpark.status, 200, "holding the menu may manage everything inside it");
    assert.equal(carolEditsSpark.body.todo.title, "升级 vLLM 镜像（已排期）");
    assert.equal(bobSeesAssigned.status, 200);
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

test("validation rejects bad input, and a legacy groups.json folds straight into menus exactly once", () => {
  const state = withState();
  try {
    const [, badTitle, badAssignee, badDate, , migrated, , afterEdit] = state.run([
      ["seed_users", USERS],
      ["todo", ["alice", { action: "create", title: "   ", assignee: "bob" }]],
      ["todo", ["alice", { action: "create", title: "测试", assignee: "pending_user" }]],
      ["todo", ["alice", { action: "create", title: "测试", assignee: "bob", due_date: "2026-02-30" }]],
      ["write_groups", { groups: { member: { name: "成员", caps: ["tab.overview", "tab.agents"] } }, accounts: {} }],
      ["user_caps", "alice"],
      ["set_menus", ["alice", ["menu.overview"]]],
      ["user_caps", "alice"],
    ]);
    assert.equal(badTitle.status, 400);
    assert.equal(badAssignee.status, 400);
    assert.equal(badDate.status, 400);
    assert.deepEqual(migrated.caps, ["menu.aiagent", "menu.overview"], "legacy caps translate into menus");
    assert.equal(migrated.archived, true, "the retired groups.json is archived after migrating");
    assert.deepEqual(afterEdit.caps, ["menu.overview"], "a later manual edit is not re-migrated");
  } finally {
    state.restore();
  }
});
