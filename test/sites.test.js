import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * The company site cards are data on the gateway now (REQ-005): the owner adds
 * one in the panel instead of editing client code and waiting for a release.
 *
 * The list, its validation and its seeding live in gateway.py, so the tests run
 * that file against a throwaway state directory — no server, no TLS, no network.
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
    if kind == "list":
        out.append(gw.load_sites())
    elif kind == "save":
        out.append(gw.site_upsert(arg))
    elif kind == "delete":
        out.append(gw.site_delete(arg))
    elif kind == "admin":
        out.append(gw.OPS["sites"]())
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-sites-"));
  return {
    dir,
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

test("a fresh gateway seeds the two warehouses, so the upgrade changes nothing", () => {
  const state = withState();
  try {
    const [sites] = state.run([["list"]]);
    assert.equal(sites.length, 2, "two cards out of the box");
    assert.deepEqual(sites.map((row) => row.key), ["hf", "cs"]);
    assert.ok(sites.every((row) => row.url.startsWith("https://")));
    assert.ok(fs.existsSync(path.join(state.dir, "sites.json")), "the seed is written, so deleting all sticks");
  } finally {
    state.restore();
  }
});

test("adding a card slugs a key from the name and is visible through the read op", () => {
  const state = withState();
  try {
    const [, saved, read] = state.run([["list"], ["save", { name: "OCR 控制台", url: "https://ocr.example.com" }], ["admin"]]);
    assert.equal(saved.ok, true);
    assert.equal(saved.site.key, "ocr", "an ASCII slug, not Chinese characters, becomes the key");
    assert.equal(read.sites.length, 3, "the read operation returns what admin saved");
    assert.ok(read.sites.some((row) => row.name === "OCR 控制台" && row.url === "https://ocr.example.com"));
  } finally {
    state.restore();
  }
});

test("a card must have a name and an http(s) URL", () => {
  const state = withState();
  try {
    const [blank, script, truthy] = state.run([
      ["save", { name: "", url: "https://a.example.com" }],
      ["save", { name: "X", url: "javascript:alert(1)" }],
      ["save", { name: "X", url: "//a.example.com" }],
    ]);
    for (const out of [blank, script, truthy]) {
      assert.equal(out.ok, false, "rejected: " + JSON.stringify(out));
    }
    assert.match(script.error, /http/);
    const [sites] = state.run([["list"]]);
    assert.equal(sites.length, 2, "a rejected save changes nothing");
  } finally {
    state.restore();
  }
});

test("saving an existing key updates that card in place", () => {
  const state = withState();
  try {
    const [, updated] = state.run([
      ["list"],
      ["save", { key: "hf", name: "三只松鼠 · 合肥（新域名）", url: "https://new-hf.example.com" }],
    ]);
    assert.equal(updated.ok, true);
    assert.equal(updated.sites.length, 2, "no duplicate row");
    const hf = updated.sites.find((row) => row.key === "hf");
    assert.equal(hf.name, "三只松鼠 · 合肥（新域名）");
    assert.equal(hf.url, "https://new-hf.example.com");
  } finally {
    state.restore();
  }
});

test("deleting every card leaves an empty list, not a re-seeded one", () => {
  const state = withState();
  try {
    const [, afterFirst, afterSecond, read] = state.run([
      ["list"],
      ["delete", "hf"],
      ["delete", "cs"],
      ["admin"],
    ]);
    assert.equal(afterFirst.sites.length, 1);
    assert.equal(afterSecond.sites.length, 0);
    assert.deepEqual(read.sites, [], "an intentionally empty list is respected on the next read");
  } finally {
    state.restore();
  }
});
