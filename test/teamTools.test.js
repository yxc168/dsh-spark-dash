import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildTeamTools, registerTeamTools } from "../lib/teamTools.js";

/**
 * REQ-016: AI Native team collaboration tools + account role/alias `note`.
 * Verifies tool schemas, unauthenticated sign-in guidance, dry-run preview vs
 * confirmed writes (single & batch), delete confirmation gate, 403 forwarding,
 * and gateway `note` / `/v1/op/members` / `keyword`+`assignee` filtering.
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
    elif kind == "set_note":
        code, payload = gw.set_account_note(arg[0], arg[1])
        out.append({"status": code, "body": payload})
    elif kind == "op_members":
        out.append(gw.op_members())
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

function withGatewayState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-req016-"));
  const run = (steps) => {
    const out = execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], {
      input: JSON.stringify(steps),
      encoding: "utf8",
    });
    return JSON.parse(out);
  };
  return { run, restore: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("index.js registers all five flat team tools with valid schemas", async () => {
  const mod = await import("../index.js");
  const registered = [];
  const ctx = {
    tools: { register: (def) => registered.push(def) },
    inject: () => {},
  };
  mod.apply(ctx, { autoUpdate: false });
  const names = registered.map((t) => t.name);
  for (const name of ["team_projects", "team_members", "team_todo_list", "team_todo_create", "team_todo_update"]) {
    assert.ok(names.includes(name), `${name} is registered`);
    const def = registered.find((t) => t.name === name);
    assert.equal(def.parameters.type, "object");
    assert.equal(def.parameters.additionalProperties, false);
    assert.equal(typeof def.execute, "function");
    assert.equal(typeof def.output?.render, "function");
  }
});

test("all four tools return a clear sign-in prompt when not authenticated", async () => {
  const tools = Object.fromEntries(
    buildTeamTools({
      sessionInfo: () => null,
      gatewayConfig: () => ({ admin: false, mode: "unpaired" }),
      gatewayCall: async () => {
        throw new Error("should not call network when signed out");
      },
    }).map((t) => [t.name, t])
  );

  const r1 = await tools.team_members.execute({});
  const r2 = await tools.team_todo_list.execute({});
  const r3 = await tools.team_todo_create.execute({ title: "测试", assignee: "alice" });
  const r4 = await tools.team_todo_update.execute({ id: 1, status: "done" });

  for (const res of [r1, r2, r3, r4]) {
    assert.equal(res.ok, false);
    assert.match(res.error, /登录/, "guides user to sign in first");
  }
});

test("team_todo_create defaults to dry-run preview, aborts batch on invalid item, and writes only when confirmed", async () => {
  const calls = [];
  const db = [];
  const tools = Object.fromEntries(
    buildTeamTools({
      sessionInfo: () => ({ token: "sess-1", username: "owner", role: "admin" }),
      gatewayConfig: () => ({ admin: true, mode: "admin" }),
      gatewayCall: async (route, body) => {
        calls.push({ route, body });
        if (route === "/v1/op/todos" && body.action === "create") {
          if (!["alice", "bob"].includes(body.assignee)) {
            return { ok: false, status: 400, error: `assignee '${body.assignee}' is not an active account` };
          }
          if (body.dryRun) {
            return {
              ok: true,
              dryRun: true,
              preview: {
                title: body.title,
                assignee: body.assignee,
                priority: body.priority || "normal",
                description: body.description || "",
                due_date: body.due_date || null,
              },
            };
          }
          const todo = {
            id: db.length + 1,
            title: body.title,
            description: body.description || "",
            creator: "owner",
            assignee: body.assignee,
            priority: body.priority || "normal",
            status: "open",
            due_date: body.due_date || null,
            overdue: false,
          };
          db.push(todo);
          return { ok: true, todo };
        }
        return { ok: false, error: "unexpected route" };
      },
    }).map((t) => [t.name, t])
  );

  // 1. Default call without confirmed=true => preview only, DB untouched
  const previewRes = await tools.team_todo_create.execute({
    items: [
      { title: "核对A5库存", assignee: "alice", priority: "high", due_date: "2026-12-09" },
      { title: "核对B5运费", assignee: "bob" },
    ],
  });
  assert.equal(previewRes.ok, true);
  assert.equal(previewRes.dryRun, true);
  assert.equal(previewRes.needsConfirmation, true);
  assert.equal(previewRes.preview.length, 2);
  assert.equal(db.length, 0, "dry-run must not write any row");
  const renderedPreview = tools.team_todo_create.output.render({}, previewRes)[0].text;
  assert.ok(renderedPreview.includes("尚未写入") && renderedPreview.includes("confirmed=true"));

  // 2. Confirmed batch with one invalid assignee => aborts before writing anything
  const badBatch = await tools.team_todo_create.execute({
    confirmed: true,
    items: [
      { title: "合法任务", assignee: "alice" },
      { title: "非法负责人任务", assignee: "nobody" },
    ],
  });
  assert.equal(badBatch.ok, false);
  assert.equal(db.length, 0, "batch pre-check prevents partial writes");
  assert.match(badBatch.error, /nobody/);

  // 3. Confirmed valid batch => writes both rows
  const createdRes = await tools.team_todo_create.execute({
    confirmed: true,
    items: [
      { title: "核对A5库存", assignee: "alice", priority: "high", due_date: "2026-12-09" },
      { title: "核对B5运费", assignee: "bob" },
    ],
  });
  assert.equal(createdRes.ok, true);
  assert.equal(createdRes.dryRun, false);
  assert.equal(createdRes.created.length, 2);
  assert.equal(db.length, 2);
});

test("team_todo_update gates delete behind confirmed=true and forwards 403 permission errors", async () => {
  const seen = [];
  const tools = Object.fromEntries(
    buildTeamTools({
      sessionInfo: () => ({ token: "sess-bob", username: "bob", role: "member" }),
      gatewayConfig: () => ({ admin: false, mode: "member" }),
      gatewayCall: async (route, body) => {
        seen.push({ route, body });
        if (body.action === "list" && body.scope === "all") {
          return { ok: false, status: 403, error: "this account has no todos.view_all" };
        }
        if (body.action === "delete") {
          return { ok: false, status: 403, error: "only the creator or an admin can delete this todo" };
        }
        if (body.action === "update") {
          return {
            ok: true,
            todo: { id: body.id, title: "任务", description: "", creator: "alice", assignee: "bob", priority: "normal", status: body.status || "open", overdue: false },
          };
        }
        return { ok: false, error: "unknown" };
      },
    }).map((t) => [t.name, t])
  );

  // Member asking for scope=all gets gateway 403 forwarded cleanly
  const deniedList = await tools.team_todo_list.execute({ scope: "all" });
  assert.equal(deniedList.ok, false);
  assert.match(deniedList.error, /todos\.view_all/);

  // Delete without confirmed=true does not hit the gateway at all
  const dryDel = await tools.team_todo_update.execute({ id: 5, delete: true });
  assert.equal(dryDel.ok, true);
  assert.equal(dryDel.dryRun, true);
  assert.equal(dryDel.needsConfirmation, true);
  assert.equal(seen.filter((c) => c.body.action === "delete").length, 0);

  // Delete with confirmed=true hits gateway and surfaces 403
  const realDel = await tools.team_todo_update.execute({ id: 5, delete: true, confirmed: true });
  assert.equal(realDel.ok, false);
  assert.match(realDel.error, /only the creator or an admin/);

  // Status update only sends `status` (never sneaks `title` in)
  const statusRes = await tools.team_todo_update.execute({ id: 5, status: "done" });
  assert.equal(statusRes.ok, true);
  const lastUpdate = seen.find((c) => c.body.action === "update");
  assert.deepEqual(lastUpdate.body, { action: "update", id: 5, status: "done" });
});

test("gateway account note, /v1/op/members directory+CST date, keyword/assignee filter, and dryRun create", () => {
  const state = withGatewayState();
  try {
    const [, setOk, setMissing, membersRes, dryCreate, created1, created2, byKw, byAssignee, auditRows] = state.run([
      [
        "seed_users",
        {
          owner: { role: "admin", status: "active", salt: "s0", hash: "h0", chatToken: "tok0" },
          wangchao: { role: "member", status: "active", salt: "s1", hash: "h1", chatToken: "tok1" },
          pending1: { role: "member", status: "pending", salt: "s2", hash: "h2" },
        },
      ],
      ["set_note", ["wangchao", "A5仓长 / 老汪"]],
      ["set_note", ["ghost", "不存在"]],
      ["op_members"],
      ["todo", ["owner", { action: "create", dryRun: true, title: "干跑不落库", assignee: "wangchao", due_date: "2026-12-10" }]],
      ["todo", ["owner", { action: "create", title: "盘点A5货架", description: "三只松鼠SKU", assignee: "wangchao" }]],
      ["todo", ["owner", { action: "create", title: "审批合同", description: "合肥仓租赁", assignee: "owner" }]],
      ["todo", ["owner", { action: "list", scope: "all", status: "open", keyword: "三只松鼠" }]],
      ["todo", ["owner", { action: "list", scope: "all", status: "open", assignee: "wangchao" }]],
      ["audit"],
    ]);

    assert.equal(setOk.status, 200);
    assert.equal(setOk.body.note, "A5仓长 / 老汪");
    assert.equal(setMissing.status, 404);

    assert.equal(membersRes.ok, true);
    assert.deepEqual(membersRes.members, ["owner", "wangchao"]);
    assert.deepEqual(membersRes.directory, [
      { username: "owner", note: "" },
      { username: "wangchao", note: "A5仓长 / 老汪" },
    ]);
    assert.match(membersRes.today, /^\d{4}-\d{2}-\d{2}$/);
    assert.match(membersRes.weekday, /^星期[一二三四五六日]$/);
    assert.equal(membersRes.timezone, "Asia/Shanghai");
    const serialized = JSON.stringify(membersRes);
    assert.ok(!serialized.includes("tok1") && !serialized.includes("h1") && !serialized.includes("s1"), "no secrets in /v1/op/members");

    assert.equal(dryCreate.status, 200);
    assert.equal(dryCreate.body.dryRun, true);
    assert.equal(created1.status, 200);
    assert.equal(created2.status, 200);
    assert.equal(byKw.body.todos.length, 1);
    assert.equal(byKw.body.todos[0].title, "盘点A5货架", "keyword matches description");
    assert.equal(byAssignee.body.todos.length, 1);
    assert.equal(byAssignee.body.todos[0].assignee, "wangchao");
    assert.ok(!byAssignee.body.todos.some((t) => t.title === "干跑不落库"), "dryRun never inserted into SQLite");

    assert.ok(
      auditRows.some((row) => row.kind === "admin" && row.op === "account-note" && row.account === "wangchao"),
      "account note update is audited"
    );
  } finally {
    state.restore();
  }
});

test("registerTeamTools registers into a minimal tools registry", () => {
  const names = [];
  registerTeamTools({ tools: { register: (t) => names.push(t.name) } });
  assert.deepEqual(names, [
    "team_projects",
    "team_members",
    "team_todo_list",
    "team_todo_create",
    "team_todo_update",
    "team_attachment_read",
    "team_project_inbox",
    "team_project_item_update",
  ]);
});

test("team_projects and project-aware todo tools pass project context cleanly", async () => {
  const calls = [];
  const tools = Object.fromEntries(
    buildTeamTools({
      sessionInfo: () => ({ token: "sess-1", username: "alice", role: "member" }),
      gatewayConfig: () => ({ admin: false, mode: "member" }),
      gatewayCall: async (route, body) => {
        calls.push({ route, body });
        if (route === "/v1/op/projects") {
          return {
            ok: true,
            today: "2026-12-08",
            weekday: "星期二",
            timezone: "Asia/Shanghai",
            projects: [
              { id: 1, org_id: 1, org_name: "仓际云仓", name: "三只松鼠合肥", aliases: "合肥仓", description: "", status: "active", members: [{ username: "alice", note: "仓长" }] },
            ],
          };
        }
        if (route === "/v1/op/todos" && body.action === "create") {
          return {
            ok: true,
            dryRun: true,
            preview: { title: body.title, assignee: body.assignee, priority: "high", description: "", project_id: 1, project_name: "三只松鼠合肥", org_name: "仓际云仓" },
          };
        }
        return { ok: true, todos: [], summary: { myOpenCount: 0, myOverdueCount: 0 } };
      },
    }).map((t) => [t.name, t])
  );

  const projRes = await tools.team_projects.execute({});
  assert.equal(projRes.ok, true);
  assert.equal(projRes.projects.length, 1);
  assert.equal(projRes.projects[0].name, "三只松鼠合肥");
  assert.ok(tools.team_projects.output.render({}, projRes)[0].text.includes("三只松鼠合肥"));

  const pre = await tools.team_todo_create.execute({ title: "核账", assignee: "alice", project: "合肥仓", priority: "high" });
  assert.equal(pre.ok, true);
  assert.equal(pre.preview[0].project_name, "三只松鼠合肥");
  assert.ok(tools.team_todo_create.output.render({}, pre)[0].text.includes("【三只松鼠合肥】"));

  await tools.team_todo_list.execute({ scope: "mine", project: "合肥仓" });
  assert.equal(calls.find((c) => c.body.action === "list").body.project, "合肥仓");
});

test("REQ-022 teamTools support attachments, transfer state machine, synced_ref & team_attachment_read", async () => {
  const calls = [];
  const tools = Object.fromEntries(
    buildTeamTools({
      sessionInfo: () => ({ token: "sess-1", username: "bob", role: "member" }),
      gatewayConfig: () => ({ admin: false, mode: "member" }),
      gatewayCall: async (route, body) => {
        calls.push({ route, body });
        if (route === "/v1/op/todos" && body.action === "list") {
          return {
            ok: true,
            todos: [
              {
                id: 52,
                title: "核对仓库台账",
                assignee: "bob",
                creator: "owner",
                priority: "high",
                status: "in_progress",
                reply_text: "已上传附件表格",
                reply_summary: "完成一半",
                attachments: [{ id: 7, filename: "台账.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 2048, uploaded_by: "bob" }],
                transfer_to: "carol",
                transfer_by: "bob",
                transfer_note: "请协助复核",
                synced_ref: "REQ-022",
              },
            ],
            summary: { myOpenCount: 1, myOverdueCount: 0 },
          };
        }
        if (route === "/v1/op/todos" && ["transfer", "accept_transfer", "reject_transfer", "cancel_transfer"].includes(body.action)) {
          return { ok: true, todo: { id: body.id, title: "核对仓库台账", assignee: "bob", creator: "owner", priority: "high", status: "open", transfer_to: body.to || null } };
        }
        if (route === "/v1/op/todos/attachments" && body.action === "read") {
          return { ok: true, id: body.id, filename: "台账.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 2048, kind: "xlsx", truncated: false, content: "=== Sheet1 ===\nA店\t120", download_path: "/v1/op/todos/attachments/7" };
        }
        if (route === "/v1/op/todos" && body.action === "update") {
          return { ok: true, todo: { id: body.id, title: "核对仓库台账", assignee: "bob", creator: "owner", priority: "high", status: body.status || "done", reply_text: body.reply_text || "", synced_ref: body.synced_ref || null } };
        }
        return { ok: true };
      },
    }).map((t) => [t.name, t])
  );

  const listed = await tools.team_todo_list.execute({ scope: "mine", unsynced_only: true });
  assert.equal(listed.ok, true);
  assert.equal(listed.todos[0].attachments.length, 1);
  const renderedList = tools.team_todo_list.output.render({}, listed)[0].text;
  assert.ok(renderedList.includes("附件：#7 台账.xlsx"));
  assert.ok(renderedList.includes("待确认转交：→ carol"));
  assert.ok(renderedList.includes("已同步 REQ-022"));

  const xfer = await tools.team_todo_update.execute({ id: 52, transfer_to: "carol", transfer_note: "请复核" });
  assert.equal(xfer.ok, true);
  assert.equal(calls.find((c) => c.body.action === "transfer").body.to, "carol");

  const acc = await tools.team_todo_update.execute({ id: 52, transfer_action: "accept" });
  assert.equal(acc.ok, true);
  assert.ok(calls.some((c) => c.body.action === "accept_transfer"));

  const att = await tools.team_attachment_read.execute({ id: 7 });
  assert.equal(att.ok, true);
  assert.equal(att.kind, "xlsx");
  assert.ok(att.content.includes("A店\t120"));
  assert.ok(tools.team_attachment_read.output.render({}, att)[0].text.includes("台账.xlsx"));
});
