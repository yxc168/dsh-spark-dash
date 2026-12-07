import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { collectDiagnostics, diagnosticRoots } from "../lib/diagnose.js";

/**
 * A report has to locate the running copy and the config the app reads. This
 * collector is what the panel puts in every submission, and the cases below are the
 * layouts that produced bug reports: a profile install, a portable workspace install.
 */
test("a portable install and its workspace .dsh are both found", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "diag-home-"));
  try {
    const plugin = path.join(home, "Documents", "deepseek-harness", "default-workspace", "dsh-spark-dash");
    fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, "package.json"), JSON.stringify({ name: "dsh-spark-dash", version: "9.9.9" }));
    const ws = path.join(home, "Documents", "deepseek-harness", "default-workspace", ".dsh", "profiles", "desktop");
    fs.mkdirSync(ws, { recursive: true });
    fs.writeFileSync(path.join(ws, "cordis.patch.yml"), "- id: llm-pi-ai\n  config:\n    providers:\n      dgx-spark-local:\n        baseURL: http://139.196.44.160:8081/v1\n");

    const out = collectDiagnostics({ home, cwd: path.join(home, "Documents", "deepseek-harness", "default-workspace") });
    assert.ok(out.installDirs.some((row) => row.dir === plugin && row.version === "9.9.9"), "the running copy is listed");
    const config = out.cordisFiles.find((row) => row.file === path.join(ws, "cordis.patch.yml"));
    assert.ok(config, "the workspace config is listed");
    assert.equal(config.hasProvider, true);
    assert.match(config.content, /dgx-spark-local/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("the roots cover the dot layouts and stay deduplicated", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "diag-roots-"));
  try {
    fs.mkdirSync(path.join(home, ".dsh"), { recursive: true });
    const roots = diagnosticRoots(home, path.join(home, "work"));
    assert.equal(roots.length, new Set(roots).size, "no duplicates");
    assert.ok(roots.includes(path.join(home, ".dsh")));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a report carries no secret values, only presence flags", () => {
  const out = collectDiagnostics({ home: os.homedir(), cwd: process.cwd() });
  // the names avoid "api_key": the gateway drops such keys as credentials
  assert.equal(typeof out.env.sparkKeyConfigured, "boolean");
  assert.equal(typeof out.env.deepseekKeyConfigured, "boolean");
  assert.doesNotMatch(JSON.stringify(Object.keys(out.env)), /api_?key|token|secret/i);
});
