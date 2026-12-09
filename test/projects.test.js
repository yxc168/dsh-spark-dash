import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-017: Organization & project isolation, idempotent SQLite migration,
 * admin project authorization, peer-scoped member directory, and strict
 * cross-project enforcement in todos.
 */

const GATEWAY = path.join(import.meta.dirname, "..", "gateway", "gateway.py");

const DRIVER = `
import importlib.util, json, os, sqlite3, sys
os.environ["SPARK_DASH_GATEWAY_STATE"] = sys.argv[2]
os.environ["SPARK_DASH_TZ"] = "Asia/Shanghai"
spec = importlib.util.spec_from_file_location("gw", sys.argv[1])
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)
out = []
for step in json.loads(sys.stdin.read()):
    kind, arg = step[0], (step[1] if len(step) > 1 else None)
    if kind == "seed_legacy_db":
        gw.STATE.mkdir(parents=True, exist_ok=True)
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
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                completed_at INTEGER
            )
        """)
        conn.execute("INSERT INTO todos (title, description, creator, assignee, priority, status, created_at, updated_at) VALUES ('历史未归类任务', '', 'owner', 'alice', 'normal', 'open', 1000, 1000)")
        conn.commit()
        conn.close()
        out.append({"ok": True})
    elif kind == "seed_users":
        gw.save_users(arg)
        out.append({"ok": True})
    elif kind == "admin_projects":
        code, payload = gw.admin_projects_dispatch(arg)
        out.append({"status": code, "body": payload})
    elif kind == "op_projects":
        actor = arg
        user = gw.load_users().get(actor)
        out.append(gw.op_projects(actor, user))
    elif kind == "op_members":
        actor = arg
        user = gw.load_users().get(actor)
        out.append(gw.op_members(actor, user))
    elif kind == "session_projects":
        out.append(sorted(gw.project_ids_for(arg, gw.load_users().get(arg))))
    elif kind == "set_menus":
        out.append(gw.set_account_menus(arg[0], arg[1])[1])
    elif kind == "todo":
        actor, body = arg[0], arg[1]
        user = gw.load_users().get(actor)
        code, payload = gw.todo_dispatch(actor, user, body)
        out.append({"status": code, "body": payload})
    elif kind == "audit":
        lines = gw.AUDIT.read_text("utf-8").splitlines() if gw.AUDIT.exists() else []
        out.append([json.loads(line) for line in lines if line.strip()])
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-projects-"));
  const run = (steps) => {
    const out = execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], {
      input: JSON.stringify(steps),
      encoding: "utf8",
    });
    return JSON.parse(out);
  };
  return { run, restore: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const USERS = {
  owner: { role: "admin", status: "active", note: "负责人", salt: "s0", hash: "h0" },
  alice: { role: "member", status: "active", note: "合肥仓长", salt: "s1", hash: "h1" },
  bob: { role: "member", status: "active", note: "运营主管", salt: "s2", hash: "h2" },
  carol: { role: "member", status: "active", note: "典当风控", salt: "s3", hash: "h3" },
};

test("legacy todos.db migrates idempotently with project_id=NULL and seeds default org", () => {
  const state = withState();
  try {
    const [, , adminList, todosList] = state.run([
      ["seed_legacy_db"],
      ["seed_users", USERS],
      ["admin_projects", { action: "list" }],
      ["todo", ["alice", { action: "list", scope: "mine", status: "open" }]],
    ]);
    assert.equal(adminList.status, 200);
    assert.equal(adminList.body.orgs.length, 1, "default org seeded once");
    assert.equal(todosList.status, 200);
    assert.equal(todosList.body.todos.length, 1);
    assert.equal(todosList.body.todos[0].title, "历史未归类任务");
    assert.equal(todosList.body.todos[0].project_id, null);
  } finally {
    state.restore();
  }
});

test("cross-org isolation restricts projects, members, todos, assignments, and supervisor view_all", () => {
  const state = withState();
  try {
    const [
      ,
      org1,
      org2,
      p1,
      p2,
      ,
      ,
      ,
      aliceProjects,
      carolProjects,
      ownerProjects,
      aliceMembers,
      carolMembers,
      ownerMembers,
    ] = state.run([
      ["seed_users", USERS],
      ["admin_projects", { action: "org-save", name: "仓际云仓" }],
      ["admin_projects", { action: "org-save", name: "融丰典当" }],
      ["admin_projects", { action: "project-save", org_id: 2, name: "三只松鼠合肥", aliases: "松鼠合肥 / 合肥仓", description: "合肥仓配" }],
      ["admin_projects", { action: "project-save", org_id: 3, name: "典当风控", aliases: "融丰 / 风控", description: "典当业务" }],
      ["admin_projects", { action: "assign-member", username: "alice", project_ids: [1] }],
      ["admin_projects", { action: "assign-member", username: "bob", project_ids: [1] }],
      ["admin_projects", { action: "assign-member", username: "carol", project_ids: [2] }],
      ["op_projects", "alice"],
      ["op_projects", "carol"],
      ["op_projects", "owner"],
      ["op_members", "alice"],
      ["op_members", "carol"],
      ["op_members", "owner"],
    ]);

    assert.equal(org1.status, 200);
    assert.equal(org2.status, 200);
    assert.equal(p1.status, 200);
    assert.equal(p2.status, 200);

    // Project visibility isolation
    assert.deepEqual(aliceProjects.projects.map((p) => p.name), ["三只松鼠合肥"]);
    assert.deepEqual(carolProjects.projects.map((p) => p.name), ["典当风控"]);
    assert.equal(ownerProjects.projects.length, 2, "admin sees all projects");

    // Member directory isolation: peers in shared projects + self only
    assert.deepEqual(aliceMembers.members, ["alice", "bob"], "alice sees bob from shared project, never carol");
    assert.deepEqual(carolMembers.members, ["carol"], "carol shares no project with alice/bob");
    assert.deepEqual(ownerMembers.members, ["alice", "bob", "carol", "owner"], "admin sees all active members");

    // Todos: alias resolution, cross-project denial, admin bypass of creator check but still checks assignee
    const [
      t1ByAlias,
      t2ByOwner,
      ownerBadAssignee,
      aliceBadProjectList,
      aliceBadProjectCreate,
      aliceCrossAssignee,
      aliceDryPreview,
      bobAllScope,
      ownerAllScope,
      auditRows,
    ] = state.run([
      ["todo", ["alice", { action: "create", title: "核对11月账单", assignee: "bob", project: "合肥仓", priority: "high" }]],
      ["todo", ["owner", { action: "create", title: "抵押物核查", assignee: "carol", project: "典当风控" }]],
      ["todo", ["owner", { action: "create", title: "跨项目指派", assignee: "carol", project: "松鼠合肥" }]],
      ["todo", ["alice", { action: "list", scope: "mine", project_id: 2 }]],
      ["todo", ["alice", { action: "create", title: "越权建单", assignee: "carol", project_id: 2 }]],
      ["todo", ["alice", { action: "create", title: "跨组织派杂项", assignee: "carol" }]],
      ["todo", ["alice", { action: "create", dryRun: true, title: "预览校验", assignee: "bob", project: "松鼠合肥" }]],
      ["todo", ["owner", { action: "list", scope: "all", project: "松鼠合肥" }]],
      ["todo", ["owner", { action: "list", scope: "all", status: "open" }]],
      ["audit"],
    ]);

    assert.equal(t1ByAlias.status, 200);
    assert.equal(t1ByAlias.body.todo.project_name, "三只松鼠合肥", "alias resolves project");
    assert.equal(t2ByOwner.status, 200, "admin can create in any project if assignee belongs to it");
    assert.equal(ownerBadAssignee.status, 400, "even admin cannot assign non-member to a project");
    assert.equal(aliceBadProjectList.status, 403, "member requesting unauthorized project_id gets 403");
    assert.equal(aliceBadProjectCreate.status, 403, "member creating in unauthorized project gets 403");
    assert.equal(aliceCrossAssignee.status, 403, "member assigning unassigned todo to out-of-org user gets 403");
    assert.equal(aliceDryPreview.status, 200);
    assert.equal(aliceDryPreview.body.preview.project_name, "三只松鼠合肥");
    assert.equal(bobAllScope.body.todos.length, 1);
    assert.equal(ownerAllScope.body.todos.length, 2);

    // A project menu grants that project: scope=all inside the project only
    const [, supAll, supEditOtherDenied] = state.run([
      ["set_menus", ["bob", ["menu.overview"]]],
      ["todo", ["bob", { action: "list", scope: "all", status: "open" }]],
      ["todo", ["bob", { action: "update", id: 2, status: "done" }]],
    ]);
    assert.equal(supAll.status, 200);
    assert.deepEqual(supAll.body.todos.map((t) => t.title), ["核对11月账单"], "project-domain listing never crosses into another project");
    assert.equal(supEditOtherDenied.status, 403, "supervisor cannot mutate unauthorized project's todo");

    assert.ok(auditRows.some((r) => r.kind === "admin" && r.op === "project-assign"));
    assert.ok(auditRows.some((r) => r.kind === "todo" && r.result === "denied"));
  } finally {
    state.restore();
  }
});

test("REQ-034 admin session carries every project id so the rail renders project menus", () => {
  const state = withState();
  try {
    const [, , , adminIds, memberIds] = state.run([
      ["seed_users", USERS],
      ["admin_projects", { action: "project-save", org_id: 1, name: "三只松鼠 · 合肥" }],
      ["admin_projects", { action: "project-save", org_id: 1, name: "三只松鼠 · 长沙" }],
      ["session_projects", "owner"],
      ["session_projects", "alice"],
    ]);
    assert.deepEqual(adminIds, [1, 2], "admin gets both project menus");
    assert.deepEqual(memberIds, [], "a member without membership gets no project menu");
  } finally {
    state.restore();
  }
});
