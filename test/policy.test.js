import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-032 (0.52.0): `gateway/policy.py` is the single policy decision point.
 *
 * The model has three layers -- system functions (had, not granted), menus
 * (granted, revocable), row visibility (data domains) -- and exactly one admin
 * bypass, inside `decide()`. These tests pin the six behaviours the requirement
 * lists, plus the "no second copy of the rule" grep, so a later refactor cannot
 * quietly re-scatter the decision.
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
import domains as domains_mod
out = []

def principal(actor, conn=None):
    user = gw.load_users().get(actor)
    allowed = None
    if conn is not None and (user or {}).get("role") != "admin":
        allowed = {int(r["project_id"]) for r in conn.execute("SELECT project_id FROM project_members WHERE username = ?", (actor,)).fetchall()}
    return gw.Principal(actor, user, conn, allowed)

def with_conn(fn):
    conn = gw._todos_conn()
    try:
        return fn(conn)
    finally:
        conn.close()

def fetch(conn, todo_id):
    row = conn.execute("SELECT * FROM todos WHERE id = ?", (int(todo_id),)).fetchone()
    return dict(row) if row else None

for step in json.loads(sys.stdin.read()):
    kind, arg = step[0], (step[1] if len(step) > 1 else None)
    if kind == "seed_users":
        gw.save_users(arg)
        out.append({"ok": True})
    elif kind == "admin_projects":
        out.append(gw.admin_projects_dispatch(arg)[1])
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
    elif kind == "read":
        actor, todo_id = arg
        out.append(with_conn(lambda conn: gw.can_read_row(principal(actor, conn), fetch(conn, todo_id))))
    elif kind == "manage":
        actor, todo_id = arg
        out.append(with_conn(lambda conn: gw.can_manage_row(principal(actor, conn), fetch(conn, todo_id))))
    elif kind == "alias":
        # the 0.50.0 names must still answer exactly like the new ones
        actor, todo_id = arg
        def do(conn):
            p = principal(actor, conn)
            row = fetch(conn, todo_id)
            return {
                "read": domains_mod.can_read_todo(conn, row, actor, p.user) == gw.can_read_row(p, row),
                "manage": domains_mod.can_manage_todo(conn, row, actor, p.user) == gw.can_manage_row(p, row),
                "domains": domains_mod.readable_domains(conn, actor, p.user) == gw.visible_domains(p),
            }
        out.append(with_conn(do))
    elif kind == "decide":
        actor, action, resource = arg
        out.append(with_conn(lambda conn: gw.decide(principal(actor, conn), action, dict(resource, row=fetch(conn, resource["row_id"])) if resource.get("kind") == "row" else resource)))
    elif kind == "system":
        out.append(gw.is_system_function(arg))
    elif kind == "gate":
        actor, need = arg
        out.append(gw.has_capability(actor, gw.load_users().get(actor), need))
    elif kind == "domains":
        actor = arg
        out.append(sorted(with_conn(lambda conn: gw.visible_domains(principal(actor, conn)))))
    elif kind == "unknown_kind":
        out.append(with_conn(lambda conn: gw.decide(principal("alice", conn), "read", {"kind": "banana"})))
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-policy-"));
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
  alice: { role: "member", status: "active", salt: "s1", hash: "h1", chatToken: "tok-alice", menus: ["menu.overview"] },
  bob: { role: "member", status: "active", salt: "s2", hash: "h2", chatToken: "tok-bob", menus: [] },
  carol: { role: "member", status: "active", salt: "s3", hash: "h3", chatToken: "tok-carol", menus: [] },
};

// One project both alice and bob belong to; carol is outside it.
const SETUP = [
  ["seed_users", USERS],
  ["admin_projects", { action: "org-save", name: "仓际云仓" }],
  ["admin_projects", { action: "project-save", org_id: 2, name: "三只松鼠合肥" }],
  ["admin_projects", { action: "assign-member", username: "alice", project_ids: [1] }],
  ["admin_projects", { action: "assign-member", username: "bob", project_ids: [1] }],
];

test("admin is a global bypass, and only inside decide()", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [todoId, ownerRead, ownerManage, ownerDecide] = state.run([
      ["insert_todo", { title: "总经理私活", creator: "carol", assignee: "carol", domain: "org" }],
      ["read", ["owner", 1]],
      ["manage", ["owner", 1]],
      ["decide", ["owner", "read", { kind: "row", row_id: 1 }]],
    ]);
    assert.equal(todoId, 1, "fixture created one org todo");
    assert.deepEqual([ownerRead, ownerManage, ownerDecide], [true, true, true], "admin reads and manages anything");
  } finally {
    state.restore();
  }
});

test("a system function is had, not granted", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [todos, account, nope, gate, unknownMenu] = state.run([
      ["system", "todos"],
      ["system", "account"],
      ["system", "reports"],
      ["gate", ["bob", "tab.todos"]],
      ["gate", ["bob", "menu.overview"]],
    ]);
    assert.equal(todos, true, "todos is a system function");
    assert.equal(account, true, "account is a system function");
    assert.equal(nope, false, "anything else is not");
    assert.equal(gate, true, "待办 needs no grant: an account with no menu still has it");
    assert.equal(unknownMenu, false, "a menu bob was never granted stays closed");
  } finally {
    state.restore();
  }
});

test("a menu domain is visible to whoever holds the menu", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [todoId, domains, aliceRead, aliceManage, bobRead, bobDomains] = state.run([
      ["insert_todo", { title: "看机器指标", creator: "carol", assignee: "carol", domain: "overview" }],
      ["domains", "alice"],
      ["read", ["alice", 1]],
      ["manage", ["alice", 1]],
      ["read", ["bob", 1]],
      ["domains", "bob"],
    ]);
    assert.equal(todoId, 1);
    assert.ok(domains.includes("overview"), "menu.overview grants the overview domain");
    assert.equal(aliceRead, true, "the menu's holder reads its rows");
    assert.equal(aliceManage, true, "holding the menu grants the whole function in that domain");
    assert.equal(bobRead, false, "no menu, no visibility");
    assert.deepEqual(bobDomains, ["project:1"], "bob holds no menu, so only the project domain he belongs to");
  } finally {
    state.restore();
  }
});

test("the general domain stays personal to the people it concerns", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [todoId, carolRead, carolManage, aliceRead, aliceManage, bobRead, bobManage] = state.run([
      ["insert_todo", { title: "整理名单", creator: "alice", assignee: "bob", domain: "org" }],
      ["read", ["carol", 1]],
      ["manage", ["carol", 1]],
      ["read", ["alice", 1]],
      ["manage", ["alice", 1]],
      ["read", ["bob", 1]],
      ["manage", ["bob", 1]],
    ]);
    assert.equal(todoId, 1);
    assert.equal(carolRead, false, "an unclassified task is nobody else's business");
    assert.equal(carolManage, false);
    assert.equal(aliceRead, true, "the creator sees it");
    assert.equal(aliceManage, true, "the creator manages it");
    assert.equal(bobRead, true, "the assignee sees it");
    assert.equal(bobManage, false, "with no menu behind the general domain, an assignee cannot reassign");
  } finally {
    state.restore();
  }
});

test("inside a project domain the members can manage; outsiders cannot read", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [todoId, bobRead, bobManage, carolRead, carolManage, domains] = state.run([
      ["insert_todo", { title: "核 11 月账单", creator: "alice", assignee: "alice", project_id: 1 }],
      ["read", ["bob", 1]],
      ["manage", ["bob", 1]],
      ["read", ["carol", 1]],
      ["manage", ["carol", 1]],
      ["domains", "bob"],
    ]);
    assert.equal(todoId, 1);
    assert.deepEqual(domains, ["project:1"], "project access materialises as a project menu");
    assert.equal(bobRead, true, "a project member reads the project's rows");
    assert.equal(bobManage, true, "and may manage them (menu = whole function)");
    assert.equal(carolRead, false, "a non-member reads nothing");
    assert.equal(carolManage, false);
  } finally {
    state.restore();
  }
});

test("REQ-022 still holds: the assignee cannot reassign their own task", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [, update] = state.run([
      ["insert_todo", { title: "核 11 月账单", creator: "alice", assignee: "bob", project_id: 1 }],
      ["todo", ["bob", { action: "update", id: 1, assignee: "carol" }]],
    ]);
    assert.equal(update.status, 403, "a plain assignee cannot hand the task on without a transfer");
    assert.match(String(update.body.error), /转交/, "and is told to use 转交");
  } finally {
    state.restore();
  }
});

test("an unknown resource kind is an error, not a silent false", () => {
  const state = withState();
  try {
    state.run(SETUP);
    assert.throws(
      () => state.run([["unknown_kind", null]]),
      /unknown resource kind/,
      "decide() refuses to guess: a fourth kind is a design change",
    );
  } finally {
    state.restore();
  }
});

test("the 0.50.0 names survive one release as exact aliases", () => {
  const state = withState();
  try {
    state.run(SETUP);
    const [, , orgAlias, projectAlias] = state.run([
      ["insert_todo", { title: "整理名单", creator: "alice", assignee: "bob", domain: "org" }],
      ["insert_todo", { title: "核 11 月账单", creator: "alice", assignee: "alice", project_id: 1 }],
      ["alias", ["bob", 1]],
      ["alias", ["bob", 2]],
    ]);
    assert.deepEqual(orgAlias, { read: true, manage: true, domains: true });
    assert.deepEqual(projectAlias, { read: true, manage: true, domains: true });
  } finally {
    state.restore();
  }
});

test("the rule exists in one place: no second copy of the old names in the gateway", () => {
  const files = fs.readdirSync(path.join(ROOT, "gateway")).filter((name) => name.endsWith(".py"));
  const hits = [];
  for (const name of files) {
    const text = fs.readFileSync(path.join(ROOT, "gateway", name), "utf8");
    text.split("\n").forEach((line, index) => {
      if (/\b(can_read_todo|can_manage_todo|readable_domains)\b/.test(line)) hits.push(`${name}:${index + 1}: ${line.trim()}`);
    });
  }
  const stray = hits.filter((hit) => !hit.startsWith("domains.py:") || !/^domains\.py:\d+: def (can_read_todo|can_manage_todo|readable_domains)\(/.test(hit));
  assert.deepEqual(stray, [], "only the compatibility aliases in domains.py may name the old functions");
});

test("the panel says out loud that 待办 is a system function", () => {
  const users = fs.readFileSync(path.join(ROOT, "src", "client", "tabs", "users.js"), "utf8");
  const zh = fs.readFileSync(path.join(ROOT, "src", "client", "i18n.js"), "utf8");
  assert.match(users, /usersSystemFunctions/, "the users page renders the note");
  assert.match(zh, /系统功能：待办（全员默认，不参与授权/, "and the Chinese copy explains why it is absent from the menu column");
});
