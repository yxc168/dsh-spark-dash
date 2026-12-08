import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-003: an account's capabilities come from the groups it belongs to, admin is
 * `*`, and the gateway itself refuses a read operation the group does not have.
 * That decision is Python (gateway.py), so these tests run it against a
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
    if kind == "caps":
        out.append(gw.capabilities_for(arg[0], arg[1]))
    elif kind == "can":
        out.append(gw.has_capability(arg[0], arg[1], arg[2]))
    elif kind == "save":
        out.append(gw.group_upsert(arg))
    elif kind == "assign":
        out.append(gw.assign_groups(arg[0], arg[1]))
    elif kind == "delete":
        out.append(gw.group_delete(arg))
    elif kind == "list":
        out.append(gw.groups_public())
    elif kind == "opcaps":
        out.append(gw.OP_CAPS)
    elif kind == "vocab":
        out.append(list(gw.CAPABILITIES))
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-groups-"));
  return {
    run(steps) {
      const out = execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], {
        input: JSON.stringify(steps),
        encoding: "utf8",
      });
      return JSON.parse(out);
    },
    restore: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

const MEMBER = { role: "member" };
const ADMIN = { role: "admin" };

test("a member starts in the base group; admin is everything", () => {
  const state = withState();
  try {
    const [member, admin] = state.run([
      ["caps", ["zhangsan", MEMBER]],
      ["caps", ["yxc168", ADMIN]],
    ]);
    assert.deepEqual(member, ["action.agents.write", "card.sites", "tab.agents", "tab.overview", "tab.projects", "tab.todos"]);
    assert.deepEqual(admin, ["*"], "the owner keeps every capability");
  } finally {
    state.restore();
  }
});

test("the gateway refuses machine metrics to a group that lacks them", () => {
  const state = withState();
  try {
    const [before, opcaps] = state.run([
      ["can", ["zhangsan", MEMBER, "view.overview.metrics"]],
      ["opcaps"],
    ]);
    assert.equal(before, false, "the base group may not read machine internals");
    assert.equal(opcaps.metrics, "view.overview.metrics");
    assert.equal(opcaps.dashboard, "view.overview.metrics");
    assert.equal(opcaps.sites, "card.sites");

    const [, after] = state.run([
      ["save", { name: "运维", caps: ["view.overview.metrics", "tab.overview"] }],
      ["can", ["zhangsan", MEMBER, "view.overview.metrics"]],
    ]);
    assert.equal(after, false, "a group definition alone does not grant anything");
  } finally {
    state.restore();
  }
});

test("membership, not the group definition, decides the capability", () => {
  const state = withState();
  try {
    const [saved] = state.run([["save", { name: "运维", caps: ["view.overview.metrics"] }]]);
    assert.equal(saved.ok, true);
    const [assigned, can] = state.run([
      ["assign", ["zhangsan", [saved.id]]],
      ["can", ["zhangsan", MEMBER, "view.overview.metrics"]],
    ]);
    assert.equal(assigned.ok, true);
    assert.equal(can, true, "membership grants the capability");
    const [unassigned, canAgain] = state.run([
      ["assign", ["zhangsan", []]],
      ["can", ["zhangsan", MEMBER, "view.overview.metrics"]],
    ]);
    assert.equal(unassigned.ok, true);
    assert.equal(canAgain, false, "removing the group takes it away again");
  } finally {
    state.restore();
  }
});

test("a group can only hold the known vocabulary, and the base group cannot be deleted", () => {
  const state = withState();
  try {
    const [saved, vocab, deleted] = state.run([
      ["save", { name: "杂项", caps: ["tab.overview", "root.everything"] }],
      ["vocab"],
      ["delete", "member"],
    ]);
    assert.equal(saved.ok, true);
    assert.deepEqual(saved.groups.find((group) => group.name === "杂项").caps, ["tab.overview"], "an unknown id is dropped");
    assert.ok(!vocab.includes("root.everything"));
    assert.equal(deleted.ok, false, "the fallback group stays");
  } finally {
    state.restore();
  }
});

test("saving a group by name edits it instead of duplicating it", () => {
  const state = withState();
  try {
    const [first] = state.run([["save", { name: "仓库", caps: ["tab.overview"] }]]);
    const [second] = state.run([["save", { name: "仓库", caps: ["tab.overview", "card.sites"] }]]);
    assert.equal(second.id, first.id, "same id");
    assert.equal(second.groups.filter((group) => group.name === "仓库").length, 1, "one row");
  } finally {
    state.restore();
  }
});
