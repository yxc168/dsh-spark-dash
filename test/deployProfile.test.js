import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  DEFAULT_DEPLOY_PROFILE,
  deployProfilePath,
  loadDeployProfile,
  precisionVerdict,
  preflightVerdict,
} from "../lib/deployProfile.js";

/**
 * REQ-036: the deployment preset and its pure verdicts. The same functions back
 * the panel's "check" button and the LLM deploy session, so a wrong answer here
 * either blocks a valid deploy or lets a lossy/memory-hungry one start.
 */

test("a lossy quantization is refused, fp8/int8/bf16 pass", () => {
  for (const plan of [
    { kvDtype: "int4" },
    { quantization: "awq" },
    { modelPrecision: "gguf" },
    { kv: "q8 dense, q4_k head, fp8" },
  ]) {
    const verdict = precisionVerdict(plan);
    assert.equal(verdict.ok, false, JSON.stringify(plan));
    assert.equal(verdict.lossy, true);
  }
  for (const plan of [
    { kvDtype: "fp8" },
    { kvDtype: "int8" },
    { modelPrecision: "bf16" },
    { kv: "q8 dense, q8 head, fp8" },
    {},
  ]) {
    const verdict = precisionVerdict(plan);
    assert.equal(verdict.ok, true, JSON.stringify(plan));
    assert.equal(verdict.lossy, false);
  }
});

test("memory below the recipe's floor blocks the deploy before start.sh runs", () => {
  const facts = {
    plan: { servedModelName: "GLM-5.3-Flash", minAvailGiB: 100 },
    memory: { availableGiB: 40.3, holders: ["qwen4-35b-a3b-fp8 77.2GiB"] },
    port: { number: 8888, used: true, servedModel: "Qwen4-35B-FP8" },
    disk: { freeGiB: 120 },
    image: { name: "tensorfold:source", present: true },
  };
  const verdict = preflightVerdict(facts);
  assert.equal(verdict.ok, false);
  assert.match(verdict.blockers.join("\n"), /40\.3 GiB/);
  assert.match(verdict.blockers.join("\n"), /100 GiB/);
  assert.match(verdict.blockers.join("\n"), /qwen4-35b/);
});

test("the profile floor applies when a recipe declares no minimum", () => {
  const verdict = preflightVerdict({
    plan: { servedModelName: "X" },
    memory: { availableGiB: 40 },
    port: { number: 8888, used: false },
    disk: { freeGiB: 100 },
    image: { name: "img", present: true },
  });
  assert.equal(verdict.ok, false);
  assert.match(verdict.blockers.join("\n"), /100 GiB/);
});

test("a port held by another engine and a missing image are warnings, not blockers", () => {
  const verdict = preflightVerdict({
    plan: { servedModelName: "GLM-5.3-Flash", minAvailGiB: 10 },
    memory: { availableGiB: 80 },
    port: { number: 8888, used: true, servedModel: "Qwen4-35B-FP8" },
    disk: { freeGiB: 10 },
    image: { name: "glm:latest", present: false },
  });
  assert.equal(verdict.ok, true);
  assert.match(verdict.warnings.join("\n"), /Qwen4-35B-FP8/);
  assert.match(verdict.warnings.join("\n"), /glm:latest/);
  assert.match(verdict.warnings.join("\n"), /磁盘/);
});

test("the profile file overrides defaults and a broken file falls back", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-profile-"));
  try {
    const file = deployProfilePath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ memory: { minAvailableGiB: 64 }, serving: { port: 9999 } }), "utf8");
    const loaded = loadDeployProfile(home);
    assert.equal(loaded.memory.minAvailableGiB, 64, "user override wins");
    assert.deepEqual(loaded.precision.reject, DEFAULT_DEPLOY_PROFILE.precision.reject, "untouched sections keep defaults");
    assert.equal(loaded.serving.port, 9999);

    fs.writeFileSync(file, "{ not json", "utf8");
    assert.deepEqual(loadDeployProfile(home), DEFAULT_DEPLOY_PROFILE, "broken file falls back to defaults");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a confirmed stop-first turns the memory blocker into a planned step", () => {
  const base = {
    plan: { servedModelName: "GLM-5.3-Flash", minAvailGiB: 100 },
    memory: { availableGiB: 40, holders: ["qwen4-35b-a3b-fp8"] },
    port: { number: 8888, used: true, servedModel: "Qwen4-35B-FP8" },
    disk: { freeGiB: 100 },
    image: { name: "img", present: true },
    stopper: { container: "qwen4-35b-a3b-fp8", model: "Qwen4-35B-FP8" },
  };
  const pending = preflightVerdict(base);
  assert.equal(pending.ok, false, "without confirmation it is still a blocker");
  const confirmed = preflightVerdict({ ...base, stopFirst: true });
  assert.equal(confirmed.ok, true);
  assert.match(confirmed.warnings.join("\n"), /Qwen4-35B-FP8/);
  assert.match(confirmed.warnings.join("\n"), /先停掉/);
});
