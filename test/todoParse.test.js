import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-019: Gateway natural-language todo parsing (`/v1/op/todos/parse`).
 * Covers single/multi-item parsing, markdown-fenced and <think>-wrapped JSON
 * tolerance, engine unavailable 503 degradation, strict prompt isolation
 * (no unauthorized projects or cross-org peers leaked), zero DB writes, and
 * per-account usage attribution.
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
    elif kind == "admin_projects":
        code, payload = gw.admin_projects_dispatch(arg)
        out.append({"status": code, "body": payload})
    elif kind == "prompt":
        actor, text = arg[0], arg[1]
        user = gw.load_users().get(actor)
        msgs, projs, dirs = gw.build_todo_parse_messages(actor, user, text)
        out.append({"system": msgs[0]["content"], "projects": [p["name"] for p in projs], "members": [m["username"] for m in dirs]})
    elif kind == "parse_mock":
        actor, body, reply_content, err = arg
        user = gw.load_users().get(actor)
        def fake_llm(_msgs):
            if err:
                return None, err
            return {"content": reply_content, "usage": {"prompt_tokens": 120, "completion_tokens": 45}, "model": "Qwen4-test"}, None
        code, payload = gw.todo_parse_dispatch(actor, user, body, llm_caller=fake_llm)
        out.append({"status": code, "body": payload})
    elif kind == "todo_count":
        conn = gw._todos_conn()
        try:
            cnt = conn.execute("SELECT COUNT(*) FROM todos").fetchone()[0]
        finally:
            conn.close()
        out.append(cnt)
    elif kind == "usage":
        out.append(gw.load_usage().get(arg))
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-parse-"));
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
  owner: { role: "admin", status: "active", note: "老板", salt: "s0", hash: "h0" },
  alice: { role: "member", status: "active", note: "合肥仓长", salt: "s1", hash: "h1" },
  yanhong: { role: "member", status: "active", note: "松鼠结算", salt: "s2", hash: "h2" },
  secret_carol: { role: "member", status: "active", note: "典当风控绝密", salt: "s3", hash: "h3" },
};

test("parse prompt strictly isolates unauthorized projects and cross-org members", () => {
  const state = withState();
  try {
    const [, , , , , , , alicePrompt, ownerPrompt] = state.run([
      ["seed_users", USERS],
      ["admin_projects", { action: "org-save", name: "仓际云仓" }],
      ["admin_projects", { action: "org-save", name: "融丰典当" }],
      ["admin_projects", { action: "project-save", org_id: 2, name: "三只松鼠合肥", aliases: "松鼠合肥 / 合肥仓" }],
      ["admin_projects", { action: "project-save", org_id: 3, name: "典当绝密项目", aliases: "典当" }],
      ["admin_projects", { action: "assign-member", username: "alice", project_ids: [1] }],
      ["admin_projects", { action: "assign-member", username: "yanhong", project_ids: [1] }],
      ["prompt", ["alice", "让艳红明天核账"]],
      ["prompt", ["owner", "安排工作"]],
    ]);

    assert.ok(alicePrompt.system.includes("三只松鼠合肥"));
    assert.ok(alicePrompt.system.includes("yanhong"));
    assert.ok(!alicePrompt.system.includes("典当绝密项目"), "unauthorized project never enters LLM prompt");
    assert.ok(!alicePrompt.system.includes("secret_carol"), "out-of-org member never enters LLM prompt");
    assert.ok(ownerPrompt.system.includes("典当绝密项目") && ownerPrompt.system.includes("secret_carol"), "admin prompt sees all");
  } finally {
    state.restore();
  }
});

test("parse handles multi-item markdown+<think> JSON, validates issues, never writes DB, and counts usage", () => {
  const state = withState();
  try {
    const fencedReply = [
      "<think>思考过程...</think>",
      "```json",
      JSON.stringify({
        items: [
          { title: "核完11月账单", assignee: "松鼠结算", project: "合肥仓", priority: "high", due_date: "2026-12-09", description: "核对三只松鼠" },
          { title: "跨组织非法任务", assignee: "secret_carol", project: "典当绝密项目", priority: "low", due_date: "bad-date", description: "" },
        ],
      }),
      "```",
    ].join("\n");

    const [, , , , , , , , parsed, degraded, count, aliceUsage] = state.run([
      ["seed_users", USERS],
      ["admin_projects", { action: "org-save", name: "仓际云仓" }],
      ["admin_projects", { action: "org-save", name: "融丰典当" }],
      ["admin_projects", { action: "project-save", org_id: 2, name: "三只松鼠合肥", aliases: "松鼠合肥 / 合肥仓" }],
      ["admin_projects", { action: "project-save", org_id: 3, name: "典当绝密项目", aliases: "典当" }],
      ["admin_projects", { action: "assign-member", username: "alice", project_ids: [1] }],
      ["admin_projects", { action: "assign-member", username: "yanhong", project_ids: [1] }],
      ["admin_projects", { action: "assign-member", username: "secret_carol", project_ids: [2] }],
      ["parse_mock", ["alice", { text: "三只松鼠合肥，让艳红明天前核完11月账单，高优" }, fencedReply, null]],
      ["parse_mock", ["alice", { text: "测试降级" }, "", "no engine is running on this Spark"]],
      ["todo_count"],
      ["usage", "alice"],
    ]);

    assert.equal(parsed.status, 200);
    assert.equal(parsed.body.items.length, 2);
    // Item 1: alias resolved both project and member cleanly
    assert.equal(parsed.body.items[0].assignee, "yanhong", "alias note mapped to exact username");
    assert.equal(parsed.body.items[0].project_name, "三只松鼠合肥");
    assert.equal(parsed.body.items[0].priority, "high");
    assert.equal(parsed.body.items[0].due_date, "2026-12-09");
    assert.deepEqual(parsed.body.items[0].issues, []);

    // Item 2: unauthorized project, invisible member, bad date flagged as issues (cleared, never leaked)
    assert.equal(parsed.body.items[1].assignee, "");
    assert.equal(parsed.body.items[1].project_id, null);
    assert.equal(parsed.body.items[1].due_date, "");
    assert.ok(parsed.body.items[1].issues.length >= 3, "highlights invalid date, unauthorized project, and invisible assignee");

    // Engine error degrades cleanly with 503
    assert.equal(degraded.status, 503);
    assert.match(degraded.body.error, /手动填写/);

    // Parse never writes to SQLite
    assert.equal(count, 0, "parsing never inserts into todos table");

    // Usage is attributed to the caller
    assert.equal(aliceUsage.prompt, 120);
    assert.equal(aliceUsage.completion, 45);
    assert.equal(aliceUsage.requests, 1);
  } finally {
    state.restore();
  }
});
