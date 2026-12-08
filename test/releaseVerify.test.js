import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { checkVerification, codeHashOfDir } from "../lib/release-verify.js";

/**
 * The release gate. It exists because two regressions shipped with every unit
 * test green: the plugin was never opened in a real host, and a version string
 * was not tied to the files it claimed to describe.
 */
function fixture(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "release-verify-"));
  for (const [name, content] of Object.entries(files)) {
    const full = path.join(dir, name);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, content);
  }
  return dir;
}

const BASE = {
  "package.json": '{"name":"dsh-spark-dash","version":"1.0.0"}',
  "index.js": "export const name = 1;",
  "client.js": "// bundle",
  "cordis.patch.yml": "[]",
  "lib/a.js": "export const a = 1;",
  "locale/zh.json": "{}",
};

test("the hash covers the shipped files and ignores the rest", () => {
  const dir = fixture({ ...BASE, "test/ignored.test.js": "x", "docs/IGNORED.md": "y" });
  try {
    const hash = codeHashOfDir(dir);
    assert.match(hash, /^[0-9a-f]{64}$/);

    // a test edit must not invalidate a verification record...
    fs.writeFileSync(path.join(dir, "test", "ignored.test.js"), "changed");
    assert.equal(codeHashOfDir(dir), hash, "tests are not part of the artifact");

    // ...but a shipped file must
    fs.writeFileSync(path.join(dir, "lib", "a.js"), "export const a = 2;");
    assert.notEqual(codeHashOfDir(dir), hash, "a shipped edit invalidates the record");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("only a fresh pass for this exact code opens the gate", () => {
  const record = { ok: true, version: "1.0.0", codeHash: "abc", at: new Date().toISOString() };
  assert.equal(checkVerification(record, { version: "1.0.0", codeHash: "abc" }).ok, true);
  assert.equal(checkVerification(null, { version: "1.0.0", codeHash: "abc" }).ok, false);
  assert.match(checkVerification(record, { version: "1.0.1", codeHash: "abc" }).reason, /for 1\.0\.0/);
  assert.match(checkVerification(record, { version: "1.0.0", codeHash: "def" }).reason, /code changed/);

  const failed = { ...record, ok: false };
  assert.equal(checkVerification(failed, { version: "1.0.0", codeHash: "abc" }).ok, false);

  const old = { ...record, at: new Date(Date.now() - 48 * 3600 * 1000).toISOString() };
  assert.match(checkVerification(old, { version: "1.0.0", codeHash: "abc" }).reason, /older/);

  const future = { ...record, at: new Date(Date.now() + 3600 * 1000).toISOString() };
  assert.match(checkVerification(future, { version: "1.0.0", codeHash: "abc" }).reason, /future/);

  const stamp = { ...record, at: "not a date" };
  assert.equal(checkVerification(stamp, { version: "1.0.0", codeHash: "abc" }).ok, false);
});
