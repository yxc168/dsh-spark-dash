import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { isInstalledCopy, newestBackup } from "../lib/update-channel.js";

/**
 * Self-update replaces the plugin's own directory, so it must only ever run on a
 * copy installed inside a DSH profile. Run from a source checkout it would rewrite
 * the repository — the guard is the difference between an update and a data loss.
 */

test("only <profile>/node_modules/dsh-spark-dash counts as an installed copy", () => {
  assert.equal(isInstalledCopy("/home/u/.dsh/profiles/desktop/node_modules/dsh-spark-dash"), true);
  assert.equal(isInstalledCopy("C:\\Users\\u\\.dsh\\profiles\\desktop\\node_modules\\dsh-spark-dash"), true);
  assert.equal(isInstalledCopy("/Users/u/projects/dsh-spark-dash"), false, "a working tree");
  assert.equal(isInstalledCopy("/Users/u/projects/dsh-spark-dash/lib"), false);
  assert.equal(isInstalledCopy("/opt/other/node_modules/dsh-spark-dash"), false, "not under profiles/");
});

test("the newest rollback point wins", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-backups-"));
  try {
    const modules = path.join(dir, "node_modules");
    const plugin = path.join(modules, "dsh-spark-dash");
    fs.mkdirSync(plugin, { recursive: true });
    const old = path.join(modules, ".dsh-spark-dash.bak-0.9.0");
    const recent = path.join(modules, ".dsh-spark-dash.bak-0.10.0");
    fs.mkdirSync(old);
    fs.writeFileSync(path.join(old, "package.json"), "{}");
    fs.mkdirSync(recent);
    fs.writeFileSync(path.join(recent, "package.json"), "{}");
    // make the second one unambiguously newer
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(recent, later, later);
    const newest = newestBackup(plugin);
    assert.equal(newest?.version, "0.10.0");
    assert.equal(newest?.path, recent);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("no backups means no rollback point", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-nobak-"));
  try {
    const plugin = path.join(dir, "node_modules", "dsh-spark-dash");
    fs.mkdirSync(plugin, { recursive: true });
    assert.equal(newestBackup(plugin), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
