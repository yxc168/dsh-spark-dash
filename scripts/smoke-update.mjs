#!/usr/bin/env node
/**
 * Smoke for the self-updater's moving parts, on a real filesystem.
 *
 * The updater once broke in a way no unit test saw: the install directory resolved
 * one level too high, so the version could not be read and the panel simply showed
 * "no update". This packs the plugin, unpacks it with the in-process reader, and
 * performs the same rename-in-place swap it does, asserting the version moves.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractTgz } from "../lib/tar.js";
import { isPluginCopy, resolvePluginDir } from "../lib/update-channel.js";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
const work = fs.mkdtempSync(path.join(os.tmpdir(), "sparkdash-update-smoke-"));

try {
  // 1. pack the plugin the way `npm pack` lays it out (package/...)
  const packDir = path.join(work, "pack");
  fs.mkdirSync(path.join(packDir, "package"), { recursive: true });
  for (const entry of fs.readdirSync(root)) {
    if (["node_modules", ".git", "dist", "windows-wrapper"].includes(entry)) continue;
    fs.cpSync(path.join(root, entry), path.join(packDir, "package", entry), { recursive: true });
  }
  const tarball = path.join(work, "plugin.tgz");
  execFileSync("tar", ["-czf", tarball, "-C", packDir, "package"], { stdio: "pipe" });

  // 2. simulate a portable install: Documents/deepseek-harness/.../dsh-spark-dash
  const install = path.join(work, "home", "Documents", "deepseek-harness", "default-workspace", "dsh-spark-dash");
  fs.mkdirSync(install, { recursive: true });
  fs.writeFileSync(path.join(install, "package.json"), JSON.stringify({ name: "dsh-spark-dash", version: "0.0.1" }));
  assert.equal(isPluginCopy(install), true, "the layout is recognised as this plugin");

  // 3. the swap the updater performs: keep the old one as a rollback point
  const backup = `${install}.bak-0.0.1`;
  fs.renameSync(install, backup);
  const unpacked = path.join(work, "unpacked");
  fs.mkdirSync(unpacked, { recursive: true });
  const stats = extractTgz(tarball, unpacked);
  assert.ok(stats.files > 5, `unpacked ${stats.files} files`);
  fs.cpSync(unpacked, install, { recursive: true });
  const after = JSON.parse(fs.readFileSync(path.join(install, "package.json"), "utf8")).version;
  assert.equal(after, version, "the installed version is the packed one");
  assert.ok(fs.existsSync(backup), "the rollback point survives");
  assert.ok(fs.existsSync(path.join(install, "lib", "agents.js")), "code came along");

  // 4. resolvePluginDir must return the package directory, not node_modules
  // the module passes the parent of its own lib/ — that is the contract
  const resolved = resolvePluginDir(install, path.join(work, "home"));
  assert.equal(resolved, install, "resolution lands on the package");

  console.log(`update smoke ok on ${process.platform} (${version})`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
