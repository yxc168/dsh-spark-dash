import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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
