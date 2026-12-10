import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { logEvent, logFile, readLogTail } from "../lib/log.js";

/**
 * REQ-043: one JSONL runtime log under SPARK_DASH_HOME. It must record the
 * things a bug report needs (request, AI task lifecycle, deploy stage) and never
 * throw when the disk is unavailable.
 */
test("events are appended as JSONL and the tail reads back oldest first", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-log-"));
  const env = { SPARK_DASH_HOME: home };
  try {
    logEvent("info", "ai-task-start", { task: "health", sessionId: "s1" }, env);
    logEvent("error", "ai-task-failed", { sessionId: "s1", error: "boom" }, env);
    assert.ok(fs.existsSync(logFile(env)));
    const lines = readLogTail(10, env);
    assert.equal(lines.length, 2);
    const first = JSON.parse(lines[0]);
    assert.equal(first.event, "ai-task-start");
    assert.equal(first.task, "health");
    assert.ok(first.ts);
    const second = JSON.parse(lines[1]);
    assert.equal(second.level, "error");
    assert.equal(second.error, "boom");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a missing log directory is created, and a missing file reads as empty", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-log-"));
  const env = { SPARK_DASH_HOME: path.join(home, "nested", "state") };
  try {
    assert.deepEqual(readLogTail(5, env), []);
    logEvent("info", "api", { line: "/x 200" }, env);
    assert.equal(readLogTail(5, env).length, 1);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
