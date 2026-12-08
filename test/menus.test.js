import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * 0.50.0: a menu is the permission. An account holds menu ids (`menu.overview`,
 * `menu.aiagent`, `menu.models`); project menus come from `project_members`; 待办
 * is global and never granted. These tests run the real gateway against a
 * throwaway state directory.
 */

const GATEWAY = path.join(import.meta.dirname, "..", "gateway", "gateway.py");

const DRIVER = `
import importlib.util, json, os, sys
os.environ["SPARK_DASH_GATEWAY_STATE"] = sys.argv[2]
spec = importlib.util.spec_from_file_location("gw", sys.argv[1])
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)
out = []
for step in json.loads(sys.stdin.read()):
    kind, arg = step[0], (step[1] if len(step) > 1 else None)
    if kind == "seed":
        gw.save_users(arg)
        out.append({"ok": True})
    elif kind == "menus":
        out.append(gw.menus_for(arg, gw.load_users().get(arg)))
    elif kind == "can":
        out.append(gw.has_capability(arg[0], gw.load_users().get(arg[0]), arg[1]))
    elif kind == "set":
        code, payload = gw.set_account_menus(arg[0], arg[1])
        out.append({"status": code, **payload})
    elif kind == "list":
        out.append(gw.menus_public())
    elif kind == "vocab":
        out.append(list(gw.MENUS))
    elif kind == "legacy_groups":
        gw._write_json(gw.GROUPS, arg)
        users = gw.load_users()
        out.append({"menus": {n: r.get("menus") for n, r in users.items()}, "archived": not gw.GROUPS.exists()})
    elif kind == "legacy_caps":
        gw.save_users(arg)
        users = gw.load_users()
        out.append({"menus": {n: r.get("menus") for n, r in users.items()}})
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState(seed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-menus-"));
  const run = (steps) => {
    const out = execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], {
      input: JSON.stringify(steps),
      encoding: "utf8",
    });
    return JSON.parse(out);
  };
  if (seed) run([["seed", seed]]);
  return { run, dir, restore: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const MEMBER = { role: "member", status: "active" };
const ADMIN = { role: "admin", status: "active" };
const ACCOUNTS = { zhangsan: MEMBER, yxc168: ADMIN };

test("a new account holds no menu; 待办 is global; admin is everything", () => {
  const state = withState(ACCOUNTS);
  try {
    const [member, admin, todoGate, metricsGate] = state.run([
      ["menus", "zhangsan"],
      ["menus", "yxc168"],
      ["can", ["zhangsan", "tab.todos"]],
      ["can", ["zhangsan", "view.overview.metrics"]],
    ]);
    assert.deepEqual(member, [], "a fresh account gets no machine menu: the owner grants one");
    assert.deepEqual(admin, ["*"]);
    assert.equal(todoGate, true, "待办 needs no grant");
    assert.equal(metricsGate, false, "machine internals are inside menu.overview");
  } finally {
    state.restore();
  }
});

test("granting a menu opens that menu and nothing else", () => {
  const state = withState(ACCOUNTS);
  try {
    const [granted, overview, metrics, models, aiagent, unknown] = state.run([
      ["set", ["zhangsan", ["menu.overview", "root.everything"]]],
      ["can", ["zhangsan", "menu.overview"]],
      ["can", ["zhangsan", "view.overview.metrics"]],
      ["can", ["zhangsan", "models"]],
      ["can", ["zhangsan", "tab.agents"]],
      ["menus", "zhangsan"],
    ]);
    assert.deepEqual(granted.menus, ["menu.overview"], "an unknown id is dropped");
    assert.equal(overview, true);
    assert.equal(metrics, true, "the metrics op lives inside the overview menu");
    assert.equal(models, false, "another menu stays closed");
    assert.equal(aiagent, false);
    assert.deepEqual(unknown, ["menu.overview"]);
  } finally {
    state.restore();
  }
});

test("an admin cannot be narrowed", () => {
  const state = withState(ACCOUNTS);
  try {
    const [out, menus] = state.run([
      ["set", ["yxc168", ["menu.overview"]]],
      ["menus", "yxc168"],
    ]);
    assert.deepEqual(out.menus, ["*"]);
    assert.deepEqual(menus, ["*"]);
  } finally {
    state.restore();
  }
});

test("menus_public lists every account with its menus, projects and the catalog", () => {
  const state = withState({ ...ACCOUNTS, lisi: MEMBER });
  try {
    state.run([["set", ["lisi", ["menu.models"]]]]);
    const [list] = state.run([["list"]]);
    assert.equal(list.ok, true);
    assert.deepEqual(list.accounts.find((row) => row.username === "lisi").menus, ["menu.models"]);
    assert.deepEqual(list.accounts.find((row) => row.username === "lisi").projects, []);
    assert.ok(list.catalog.includes("menu.overview"));
  } finally {
    state.restore();
  }
});

test("a legacy groups.json lands directly on menus in one step", () => {
  const state = withState(ACCOUNTS);
  try {
    const [migrated] = state.run([
      [
        "legacy_groups",
        {
          groups: {
            member: { name: "成员", caps: ["tab.overview", "tab.agents"] },
            ops: { name: "运维", caps: ["view.overview.metrics", "tab.models"] },
          },
          accounts: { zhangsan: ["ops"] },
        },
      ],
    ]);
    assert.deepEqual(migrated.menus.zhangsan, ["menu.models", "menu.overview"], "explicit group membership translates through its caps");
    assert.deepEqual(migrated.menus.yxc168, ["menu.aiagent", "menu.overview"], "the base group translates too");
    assert.equal(migrated.archived, true, "the retired file is archived, not deleted");
  } finally {
    state.restore();
  }
});

test("an account that still holds old caps is translated once and keeps no caps", () => {
  const state = withState();
  try {
    const [out] = state.run([
      ["legacy_caps", { zhangsan: { role: "member", status: "active", caps: ["tab.overview", "action.agents.write", "todos.view_all"] } }],
    ]);
    assert.deepEqual(out.menus.zhangsan, ["menu.aiagent", "menu.overview"]);
  } finally {
    state.restore();
  }
});
