import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-034: project feedback becomes a todo on the owner's board.
 * Covers the gateway-side default assignee (project owner → active admin),
 * the admin bypass for project assignment checks, and the linked project
 * fields returned on the created todo.
 */

const GATEWAY = path.join(import.meta.dirname, "..", "gateway", "gateway.py");

const DRIVER = `
import importlib.util, json, os, sys, time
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
    elif kind == "seed_project":
        conn = gw._todos_conn()
        try:
            now = int(time.time())
            oid = conn.execute("SELECT id FROM orgs ORDER BY id ASC LIMIT 1").fetchone()
            oid = oid[0] if oid else conn.execute(
                "INSERT INTO orgs (name, created_at) VALUES (?, ?)", ("默认组织", now)
            ).lastrowid
            conn.execute(
                "INSERT INTO projects (org_id, name, aliases, description, url, status, created_at) VALUES (?, ?, '', '', '', 'active', ?)",
                (oid, arg["name"], now),
            )
            pid = conn.execute("SELECT id FROM projects ORDER BY id DESC LIMIT 1").fetchone()[0]
            for username, role in arg.get("members", []):
                conn.execute(
                    "INSERT OR IGNORE INTO project_members (project_id, username, role, created_at) VALUES (?, ?, ?, ?)",
                    (pid, username, role, now),
                )
            conn.commit()
        finally:
            conn.close()
        out.append({"org": oid, "project": pid})
    elif kind == "todo":
        actor, body = arg[0], arg[1]
        user = gw.load_users().get(actor)
        code, payload = gw.todo_dispatch(actor, user, body)
        out.append({"status": code, "body": payload})
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-req034-"));
  const run = (steps) => {
    const out = execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], {
      input: JSON.stringify(steps),
      encoding: "utf8",
    });
    return JSON.parse(out);
  };
  return {
    run,
    restore: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

const USERS = {
  owner: { role: "admin", status: "active", salt: "s0", hash: "h0" },
  alice: { role: "member", status: "active", salt: "s1", hash: "h1" },
  bob: { role: "member", status: "active", salt: "s2", hash: "h2" },
};

test("REQ-034 feedback todo defaults to the project owner", () => {
  const state = withState();
  try {
    const [, , created] = state.run([
      ["seed_users", USERS],
      ["seed_project", { name: "三只松鼠 · 合肥", members: [["bob", "owner"], ["alice", "member"]] }],
      ["todo", ["alice", { action: "create", title: "[需求] 增加对账单导出", description: "提交人：alice", project_id: 1, feedback: true }]],
    ]);
    assert.equal(created.status, 200);
    assert.equal(created.body.todo.assignee, "bob", "project owner receives the feedback");
    assert.equal(created.body.todo.creator, "alice");
    assert.equal(created.body.todo.project_name, "三只松鼠 · 合肥", "todo is linked to the project");
  } finally {
    state.restore();
  }
});

test("REQ-034 feedback falls back to the active admin when the project has no owner", () => {
  const state = withState();
  try {
    const [, , created] = state.run([
      ["seed_users", USERS],
      ["seed_project", { name: "三只松鼠 · 合肥", members: [["alice", "member"]] }],
      ["todo", ["alice", { action: "create", title: "[Bug] 登录报错", project_id: 1, feedback: true, priority: "high" }]],
    ]);
    assert.equal(created.status, 200);
    assert.equal(created.body.todo.assignee, "owner", "active admin receives the feedback");
    assert.equal(created.body.todo.priority, "high");
    assert.equal(created.body.todo.project_name, "三只松鼠 · 合肥");
  } finally {
    state.restore();
  }
});

test("REQ-034 a member may route feedback to the admin who is not a listed project member", () => {
  const state = withState();
  try {
    const [, , explicit, missingAssignee, unlinked] = state.run([
      ["seed_users", USERS],
      ["seed_project", { name: "三只松鼠 · 合肥", members: [["alice", "member"]] }],
      ["todo", ["alice", { action: "create", title: "[需求] 对账", project_id: 1, feedback: true, assignee: "owner" }]],
      ["todo", ["alice", { action: "create", title: "[需求] 无项目反馈", feedback: true }]],
      ["todo", ["alice", { action: "create", title: "普通待办", assignee: "alice" }]],
    ]);
    assert.equal(explicit.status, 200, "admin assignee is allowed even without membership");
    assert.equal(explicit.body.todo.assignee, "owner");
    assert.equal(missingAssignee.status, 400, "feedback without a project cannot guess a board");
    assert.equal(unlinked.status, 200, "ordinary todos still work");
  } finally {
    state.restore();
  }
});
