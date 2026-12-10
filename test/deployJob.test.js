import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { jobView, listJobs, pidAlive, readJob, writeJob } from "../lib/deployJob.js";

/**
 * REQ-050: a deploy is a job on disk. The state file must survive a panel
 * restart, and a job whose runner vanished must read as interrupted -- never as
 * still running.
 */
test("a running job whose runner is gone reads as interrupted", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-job-"));
  const env = { SPARK_DASH_HOME: home };
  try {
    writeJob({ id: "gone", status: "running", pid: 999999, phases: [] }, env);
    assert.equal(jobView(readJob("gone", env)).state, "interrupted");
    writeJob({ id: "alive", status: "running", pid: process.pid, phases: [] }, env);
    assert.equal(jobView(readJob("alive", env)).state, "running");
    assert.equal(pidAlive(process.pid), true);
    assert.equal(pidAlive(0), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("listJobs returns the newest jobs first", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-job-"));
  const env = { SPARK_DASH_HOME: home };
  try {
    writeJob({ id: "old", status: "done", pid: null, createdAt: 1000, phases: [] }, env);
    writeJob({ id: "new", status: "done", pid: null, createdAt: 2000, phases: [] }, env);
    assert.deepEqual(listJobs(env).map((job) => job.id), ["new", "old"]);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
