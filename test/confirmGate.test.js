import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-033 (0.53.0): destructive actions ask twice.
 *
 * L1 (待办删除、改派他人任务、项目归档) requires `confirm: true` and answers 428
 * without it. L2 (切换/部署/删除模型、删除账号) requires the resource NAME, compared
 * against a name the server read itself, and answers 400. Permission is unchanged:
 * the gate runs AFTER policy.decide(), never instead of it.
 *
 * These tests run the real gateway against a throwaway state directory.
 */

const ROOT = path.join(import.meta.dirname, "..");
const GATEWAY = path.join(ROOT, "gateway", "gateway.py");

const DRIVER = `
import importlib.util, json, os, sys
os.environ["SPARK_DASH_GATEWAY_STATE"] = sys.argv[2]
os.environ["SPARK_DASH_TZ"] = "Asia/Shanghai"
spec = importlib.util.spec_from_file_location("gw", sys.argv[1])
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)
import confirm as confirm_mod
out = []

def with_conn(fn):
    conn = gw._todos_conn()
    try:
        return fn(conn)
    finally:
        conn.close()

for step in json.loads(sys.stdin.read()):
    kind, arg = step[0], (step[1] if len(step) > 1 else None)
    if kind == "seed_users":
        gw.save_users(arg)
        out.append({"ok": True})
    elif kind == "admin_projects":
        out.append(list(gw.admin_projects_dispatch(arg, "owner")))
    elif kind == "todo":
        actor, body = arg[0], arg[1]
        code, payload = gw.todo_dispatch(actor, gw.load_users().get(actor), body)
        out.append({"status": code, "body": payload})
    elif kind == "insert_todo":
        def do(conn):
            pid = arg.get("project_id")
            domain = arg.get("domain") or (f"project:{pid}" if pid is not None else "org")
            cur = conn.execute(
                "INSERT INTO todos (title, description, creator, assignee, priority, status, due_date, project_id, domain, created_at, updated_at, completed_at) VALUES (?, '', ?, ?, 'normal', 'open', NULL, ?, ?, 1000, 1000, NULL)",
                (arg["title"], arg["creator"], arg["assignee"], pid, domain),
            )
            conn.commit()
            return int(cur.lastrowid)
        out.append(with_conn(do))
    elif kind == "todo_row":
        def do(conn):
            row = conn.execute("SELECT * FROM todos WHERE id = ?", (int(arg),)).fetchone()
            return dict(row) if row else None
        out.append(with_conn(do))
    elif kind == "check":
        # the pure L2 rule, exercised without an HTTP handler
        passed, code, payload = confirm_mod.check(arg[0], arg[1], arg[2])
        out.append({"passed": passed, "status": code, "payload": payload})
    elif kind == "audit":
        lines = gw.AUDIT.read_text("utf-8").splitlines() if gw.AUDIT.exists() else []
        out.append([json.loads(line) for line in lines if line.strip()])
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-confirm-"));
  const run = (steps) => {
    const out = execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], {
      input: JSON.stringify(steps),
      encoding: "utf8",
    });
    return JSON.parse(out);
  };
  return { dir, run, restore: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const USERS = {
  owner: { role: "admin", status: "active", salt: "s0", hash: "h0", chatToken: "tok-owner" },
  alice: { role: "member", status: "active", salt: "s1", hash: "h1", chatToken: "tok-alice" },
  bob: { role: "member", status: "active", salt: "s2", hash: "h2", chatToken: "tok-bob" },
  carol: { role: "member", status: "active", salt: "s3", hash: "h3", chatToken: "tok-carol" },
};

const SETUP = [
  ["seed_users", USERS],
  ["admin_projects", { action: "org-save", name: "仓际云仓" }],
  ["admin_projects", { action: "project-save", org_id: 2, name: "三只松鼠合肥" }],
  ["admin_projects", { action: "assign-member", username: "alice", project_ids: [1] }],
  ["admin_projects", { action: "assign-member", username: "bob", project_ids: [1] }],
  ["admin_projects", { action: "assign-member", username: "carol", project_ids: [1] }],
];

test("L1: deleting a todo without confirm is refused with 428, and the refusal is audited", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [, bare, confirmed, audits] = state.run([
      ["insert_todo", { title: "要删的任务", creator: "alice", assignee: "alice", domain: "org" }],
      ["todo", ["alice", { action: "delete", id: 1 }]],
      ["todo", ["alice", { action: "delete", id: 1, confirm: true }]],
      ["audit", null],
    ]);
    assert.equal(bare.status, 428, "a bare delete is not allowed");
    assert.match(String(bare.body.error), /危险操作/, "the message says why");
    assert.equal(bare.body.needConfirm, "L1");
    assert.equal(confirmed.status, 200, "carrying confirm:true deletes it");
    const refusals = audits.filter((row) => row.kind === "confirm" && row.op === "todo.delete");
    assert.equal(refusals.length, 2, "both the refusal and the success are recorded");
    assert.deepEqual(refusals.map((row) => row.result).sort(), ["denied", "ok"]);
    assert.ok(refusals.every((row) => row.confirmLevel === "L1"), "the audit names the level");
  } finally {
    state.restore();
  }
});

test("L1: handing someone else's work to a third person asks first", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [, bare, after] = state.run([
      ["insert_todo", { title: "改派我", creator: "alice", assignee: "bob", domain: "org" }],
      ["todo", ["alice", { action: "update", id: 1, assignee: "alice" }]],
      ["todo_row", 1],
    ]);
    assert.equal(bare.status, 428, "the creator may reassign, but not in one silent step");
    assert.equal(bare.body.needConfirm, "L1");
    assert.equal(after.assignee, "bob", "the task did not move");
    const [ok, moved] = state.run([
      ["todo", ["alice", { action: "update", id: 1, assignee: "alice", confirm: true }]],
      ["todo_row", 1],
    ]);
    assert.equal(ok.status, 200);
    assert.equal(moved.assignee, "alice");
  } finally {
    state.restore();
  }
});

test("regression: normal status changes and the transfer flow never ask", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [, status, reply, transfer, accept] = state.run([
      ["insert_todo", { title: "普通流转", creator: "alice", assignee: "bob", domain: "org" }],
      ["todo", ["bob", { action: "update", id: 1, status: "in_progress" }]],
      ["todo", ["bob", { action: "reply", id: 1, reply_text: "做了一半", mode: "continue" }]],
      ["todo", ["bob", { action: "transfer", id: 1, to: "carol", note: "你来" }]],
      ["todo", ["carol", { action: "accept_transfer", id: 1 }]],
    ]);
    assert.equal(status.status, 200, "a status change is not destructive");
    assert.equal(reply.status, 200, "a reply is not destructive");
    assert.equal(transfer.status, 200, "a transfer is REQ-022's two-step flow, already confirmed by the receiver");
    assert.equal(accept.status, 200);
  } finally {
    state.restore();
  }
});

test("L1: archiving a project asks first; re-activating does not", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [bare, archived, reactivated] = state.run([
      ["admin_projects", { action: "project-archive", id: 1 }],
      ["admin_projects", { action: "project-archive", id: 1, confirm: true }],
      ["admin_projects", { action: "project-activate", id: 1 }],
    ]);
    assert.equal(bare[0], 428, "archiving hides the project from everyone assigned");
    assert.equal(bare[1].needConfirm, "L1");
    assert.equal(archived[0], 200);
    assert.equal(reactivated[0], 200, "giving access back needs no confirmation");
  } finally {
    state.restore();
  }
});

test("L2: the typed name must match the name the server read", () => {
  const state = withState();
  try {
    const [missing, wrong, blank, right, l1] = state.run([
      ["check", ["account.delete", { confirm: true }, "孙斌"]],
      ["check", ["account.delete", { confirm: true, confirmName: "茹艳红" }, "孙斌"]],
      ["check", ["account.delete", { confirm: true, confirmName: "  " }, "孙斌"]],
      ["check", ["account.delete", { confirm: true, confirmName: " 孙斌 " }, "孙斌"]],
      ["check", ["todo.delete", {}, null]],
    ]);
    assert.equal(missing.passed, false, "no name, no delete");
    assert.equal(missing.status, 400, "L2 answers 400, not 428");
    assert.equal(wrong.passed, false, "someone else's name does not confirm this account");
    assert.match(String(wrong.payload.error), /孙斌/, "the error names the resource");
    assert.equal(blank.passed, false);
    assert.equal(right.passed, true, "whitespace around the name is not the point");
    assert.equal(l1.status, 428, "an L1 action without confirm is 428");
  } finally {
    state.restore();
  }
});

test("the host-side L2 routes compare against a server-read name, and the account route does the same", () => {
  const spark = fs.readFileSync(path.join(ROOT, "lib", "routes", "spark.js"), "utf8");
  assert.match(spark, /resolveModelName\(cached, host, input\.model\)/, "switch/delete name the model from a server scan");
  assert.match(spark, /confirmGate\("modelSwitch"/);
  assert.match(spark, /confirmGate\("modelDeploy"/);
  assert.match(spark, /confirmGate\("modelDelete"/);
  assert.match(spark, /repoNameFromUrl\(input\.url\)/, "the deploy name comes from the URL the server parsed");
  const server = fs.readFileSync(path.join(ROOT, "gateway", "gateway.py"), "utf8") + fs.readFileSync(path.join(ROOT, "gateway", "server.py"), "utf8");
  assert.match(server, /confirm\.require\("account\.delete", body, actor, \{"username": target\}, expected_name=target\)/, "account deletion compares with the account the gateway looked up");
});

test("the client has no home-made confirmation left", () => {
  const walk = (dir) =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return walk(full);
        return entry.name.endsWith(".js") ? [fs.readFileSync(full, "utf8")] : [];
      })
      .join("\n");
  const source = walk(path.join(ROOT, "src", "client"));
  assert.ok(!/window\.confirm\s*\(/.test(source), "no page calls window.confirm");
  for (const kind of ["todoDelete", "projectArchive", "modelSwitch"]) {
    assert.ok(source.includes(`kind: '${kind}'`), `${kind} goes through ConfirmGate`);
  }
});
