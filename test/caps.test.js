import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * Capabilities are per account (0.49.0 replaced capability groups with a set on
 * each account row). An admin is `*`, a member gets exactly what was granted (or
 * the default member set), and the gateway itself refuses a read operation the
 * account does not have. That decision is Python (gateway.py), so these tests run
 * it against a throwaway state directory.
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
    elif kind == "caps":
        out.append(gw.capabilities_for(arg[0], gw.load_users().get(arg[0])))
    elif kind == "can":
        out.append(gw.has_capability(arg[0], gw.load_users().get(arg[0]), arg[1]))
    elif kind == "set":
        code, payload = gw.set_account_caps(arg[0], arg[1])
        out.append({"status": code, **payload})
    elif kind == "list":
        out.append(gw.caps_public())
    elif kind == "opcaps":
        out.append(gw.OP_CAPS)
    elif kind == "vocab":
        out.append(list(gw.CAPABILITIES))
    elif kind == "legacy":
        gw._write_json(gw.GROUPS, arg)
        users = gw.load_users()
        out.append({"accounts": {n: r.get("caps") for n, r in users.items()}, "archived": not gw.GROUPS.exists()})
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState(seed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-caps-"));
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

test("a member starts with the default set; admin is everything", () => {
  const state = withState(ACCOUNTS);
  try {
    const [member, admin] = state.run([
      ["caps", ["zhangsan"]],
      ["caps", ["yxc168"]],
    ]);
    assert.deepEqual(member, ["action.agents.write", "card.sites", "tab.agents", "tab.overview", "tab.projects", "tab.todos"]);
    assert.deepEqual(admin, ["*"], "the owner keeps every capability");
  } finally {
    state.restore();
  }
});

test("the gateway refuses machine metrics to an account that lacks them", () => {
  const state = withState(ACCOUNTS);
  try {
    const [before, opcaps] = state.run([
      ["can", ["zhangsan", "view.overview.metrics"]],
      ["opcaps"],
    ]);
    assert.equal(before, false, "the default set may not read machine internals");
    assert.equal(opcaps.metrics, "view.overview.metrics");
    assert.equal(opcaps.dashboard, "view.overview.metrics");
    assert.equal(opcaps.sites, "card.sites");

    const [granted, after, revoked, afterAgain] = state.run([
      ["set", ["zhangsan", ["tab.overview", "view.overview.metrics"]]],
      ["can", ["zhangsan", "view.overview.metrics"]],
      ["set", ["zhangsan", ["tab.overview"]]],
      ["can", ["zhangsan", "view.overview.metrics"]],
    ]);
    assert.equal(granted.ok, true);
    assert.equal(after, true, "the account's own grant decides it");
    assert.equal(revoked.ok, true);
    assert.equal(afterAgain, false, "taking it away takes effect immediately");
  } finally {
    state.restore();
  }
});

test("only the known vocabulary is stored, and an admin cannot be narrowed", () => {
  const state = withState(ACCOUNTS);
  try {
    const [granted, vocab, adminSet, adminCaps] = state.run([
      ["set", ["zhangsan", ["tab.overview", "root.everything", "todos.view_all"]]],
      ["vocab"],
      ["set", ["yxc168", ["tab.overview"]]],
      ["caps", ["yxc168"]],
    ]);
    assert.deepEqual(granted.capabilities, ["tab.overview", "todos.view_all"], "an unknown id is dropped");
    assert.ok(!vocab.includes("root.everything"));
    assert.deepEqual(adminSet.capabilities, ["*"], "an admin stays unrestricted");
    assert.deepEqual(adminCaps, ["*"]);
  } finally {
    state.restore();
  }
});

test("caps_public lists every account with its own caps plus the catalog", () => {
  const state = withState({ ...ACCOUNTS, lisi: MEMBER });
  try {
    state.run([["set", ["lisi", ["tab.overview"]]]]);
    const [list] = state.run([["list"]]);
    assert.equal(list.ok, true);
    assert.deepEqual(list.accounts.map((row) => row.username), ["lisi", "yxc168", "zhangsan"]);
    assert.deepEqual(list.accounts.find((row) => row.username === "lisi").capabilities, ["tab.overview"]);
    assert.deepEqual(list.accounts.find((row) => row.username === "yxc168").capabilities, ["*"]);
    assert.ok(list.catalog.includes("todos.view_all"));
  } finally {
    state.restore();
  }
});

test("a legacy groups.json becomes per-account caps once and is archived", () => {
  const state = withState(ACCOUNTS);
  try {
    const [migrated] = state.run([
      [
        "legacy",
        {
          groups: { member: { name: "成员", caps: ["tab.overview", "tab.agents"] }, ops: { name: "运维", caps: ["view.overview.metrics"] } },
          accounts: { zhangsan: ["ops"] },
        },
      ],
    ]);
    assert.deepEqual(migrated.accounts.zhangsan, ["view.overview.metrics"], "explicit group membership moves onto the account");
    assert.deepEqual(migrated.accounts.yxc168, ["tab.agents", "tab.overview"], "everyone else keeps the base set they had");
    assert.equal(migrated.archived, true, "the retired file is renamed, not deleted");
    const [again] = state.run([
      ["legacy", { groups: { member: { name: "成员", caps: ["card.sites"] } }, accounts: {} }],
    ]);
    assert.deepEqual(again.accounts.zhangsan, ["view.overview.metrics"], "an already-migrated account is never overwritten");
  } finally {
    state.restore();
  }
});
