import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

/**
 * `client.js` is generated. Shipping a stale bundle is the one way "the release
 * contains what the tests passed" quietly stops being true, so the committed
 * file must equal a fresh build of src/client.
 */
test("client.js is the current build of src/client", () => {
  const root = path.join(import.meta.dirname, "..");
  const client = path.join(root, "client.js");
  const before = fs.readFileSync(client);
  execFileSync(process.execPath, [path.join(root, "scripts", "build-client.mjs")], { cwd: root, stdio: "pipe" });
  const after = fs.readFileSync(client);
  assert.ok(before.equals(after), "client.js is stale — run npm run build");
});

/**
 * A warning in the build is a build that reports success while something is off.
 * The duplicate-object-key warnings were real: two `ttft`/`promptTokens` entries
 * per locale, the later one silently winning. REQ-010 removed the duplicates;
 * this keeps the log empty.
 */
test("the client build is warning-free", () => {
  const root = path.join(import.meta.dirname, "..");
  const run = spawnSync(process.execPath, [path.join(root, "scripts", "build-client.mjs")], { cwd: root, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr || "build failed");
  assert.doesNotMatch(run.stderr || "", /Duplicate key/, "no duplicate i18n keys");
  assert.doesNotMatch(run.stderr || "", /\[WARNING\]/, `the build must be warning-free; got:\n${run.stderr}`);
});

/** Both locales must carry the same keys: a missing one renders a raw key id. */
test("en and zh expose the same locale keys", async () => {
  const captured = {};
  globalThis.window = { __ModuleLoader__: { load: (definition) => Object.assign(captured, definition) } };
  await import("../client.js");
  const mod = captured.factory((name) => (name === "react" ? undefined : undefined));
  const { DICT } = mod.__internals;
  const en = Object.keys(DICT.en).sort();
  const zh = Object.keys(DICT.zh).sort();
  assert.deepEqual(en, zh, "the two locales list the same keys");
  assert.ok(en.length > 250, `the dictionary is not empty (${en.length} keys)`);
});
