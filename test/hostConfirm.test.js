import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const ROOT = path.join(import.meta.dirname, "..");

// The host half imports lib/gateway.js, which resolves its state directory from
// the environment at module load. Point it at a throwaway directory BEFORE the
// import so a test never reads the developer's real admin token.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-hostconfirm-"));
process.env.SPARK_DASH_HOME = HOME;

const confirm = await import(path.join(ROOT, "lib", "confirm.js"));

test("L2 refuses a request that carries no confirmation", () => {
  const verdict = confirm.check("modelSwitch", {}, "Qwen4-35B-FP8");
  assert.equal(verdict.ok, false);
  assert.equal(verdict.status, 400, "L2 answers 400; 428 belongs to L1");
  assert.equal(verdict.needConfirm, "L2");
  assert.equal(verdict.expected, "Qwen4-35B-FP8", "the prompt names the resource");
});

test("L2 compares the typed name against the server-read name, case-insensitively", () => {
  const same = confirm.check("modelSwitch", { confirm: true, confirmName: "qwen4-35b-fp8" }, "Qwen4-35B-FP8");
  assert.equal(same.ok, true, "a person typing lowercase is not an attacker");
  const wrong = confirm.check("modelSwitch", { confirm: true, confirmName: "Qwen3.8" }, "Qwen4-35B-FP8");
  assert.equal(wrong.ok, false);
  assert.match(String(wrong.error), /Qwen4-35B-FP8/, "the error says what to type");
});

test("L2 refuses when the server could not resolve a name at all", () => {
  const verdict = confirm.check("modelDelete", { confirm: true, confirmName: "" }, "");
  assert.equal(verdict.ok, false);
  assert.equal(verdict.status, 400);
  assert.match(String(verdict.error), /无法确认|refus/i);
});

test("an unknown kind is a programming error, not a silent allow", () => {
  assert.throws(() => confirm.check("todoDelete", { confirm: true }, "x"), /unknown confirm kind/);
});

test("the deploy name is parsed from the URL the server received", () => {
  assert.equal(confirm.repoNameFromUrl("https://github.com/MiaAI-Lab/Qwen3.8-Flash-Next"), "MiaAI-Lab/Qwen3.8-Flash-Next");
  assert.equal(confirm.repoNameFromUrl("git@github.com:yxc168/dsh-spark-dash.git"), "yxc168/dsh-spark-dash");
  assert.equal(confirm.repoNameFromUrl("not a link"), "");
});

test("every destructive model route is gated, and only those", () => {
  const spark = fs.readFileSync(path.join(ROOT, "lib", "routes", "spark.js"), "utf8");
  const gated = [...spark.matchAll(/confirmGate\("([a-zA-Z]+)"/g)].map((match) => match[1]).sort();
  assert.deepEqual(gated, ["modelDelete", "modelDelete", "modelDeploy", "modelDeploy", "modelSwitch"], "switch/deploy (legacy + job)/delete (large + small recipes)");
  assert.ok(!/confirmGate\("modelUpdate"/.test(spark), "updating a recipe from its source is additive, not destructive");
});
