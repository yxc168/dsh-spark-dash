import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  CLONE_MIRRORS,
  GITHUB_URL_RE,
  planFromConfigScript,
  planFromEnv,
  planFromRecipeFiles,
  planFromStartScript,
  parseSmokeOutput,
  RSRYNC_KEEP_ON_SPARK,
} from "../lib/deploy.js";

/**
 * Recipe introspection. A wrong plan here means the deploy waits on the wrong
 * port for twenty minutes, so the parsers are checked against the shapes real
 * MiaAI-Lab recipes actually ship.
 */

const ENV = `# Qwen4 on a Spark
MODEL=RadixArk/Qwen4-35B-A3B-NVFP4
MODEL_REVISION=main
IMAGE=vllm/vllm-openai:qwen4-arm64-cu132
SERVED_MODEL_NAME=Qwen4-35B-A3B
MAX_MODEL_LEN=262144
PORT=8888
CONTAINER_NAME=qwen4-35b-a3b
MIN_AVAIL_GIB=100
KV_CACHE_DTYPE=fp8
`;

test("the env template yields model, image, served name, context and port", () => {
  const plan = planFromEnv(ENV);
  assert.equal(plan.model, "RadixArk/Qwen4-35B-A3B-NVFP4");
  assert.equal(plan.revision, "main");
  assert.equal(plan.image, "vllm/vllm-openai:qwen4-arm64-cu132");
  assert.equal(plan.servedModelName, "Qwen4-35B-A3B");
  assert.equal(plan.contextLength, 262144);
  assert.equal(plan.port, 8888);
  assert.equal(plan.containerName, "qwen4-35b-a3b");
  assert.equal(plan.minAvailGiB, 100, "the recipe's own memory floor is read");
  assert.equal(plan.kvDtype, "fp8", "the precision declaration is read");
});

test("quoted values and export prefixes are read, not mangled", () => {
  const plan = planFromEnv('export MODEL="org/name"\nSERVED_MODEL_NAME=\'quoted\'\nHOST_PORT=8000\n');
  assert.equal(plan.model, "org/name");
  assert.equal(plan.servedModelName, "quoted");
  assert.equal(plan.port, 8000);
});

test("a missing env template falls back to the start script", () => {
  const script = `docker run --gpus all -p 0.0.0.0:8888:8888 \\
    vllm/vllm-openai:tag --model org/name --served-model-name Qwen4-35B-A3B --max-model-len 262144
`;
  const plan = planFromStartScript(script);
  assert.equal(plan.servedModelName, "Qwen4-35B-A3B");
  assert.equal(plan.contextLength, 262144);
  assert.equal(plan.port, 8888);
});

test("nonsense ports are refused instead of guessed", () => {
  assert.equal(planFromEnv("PORT=not-a-port\n").port, null);
  assert.equal(planFromEnv("PORT=99999\n").port, null);
  assert.equal(planFromEnv("").port, null);
});

test("only https GitHub repository links are accepted", () => {
  assert.ok(GITHUB_URL_RE.test("https://github.com/MiaAI-Lab/Qwen4-35B-FP8-DGX-Spark"));
  assert.ok(GITHUB_URL_RE.test("https://github.com/owner/repo.git"));
  assert.ok(!GITHUB_URL_RE.test("http://github.com/owner/repo"), "http is refused");
  assert.ok(!GITHUB_URL_RE.test("https://gitlab.com/owner/repo"));
  assert.ok(!GITHUB_URL_RE.test("https://github.com/owner"), "a bare owner is not a repo");
  assert.ok(!GITHUB_URL_RE.test("https://github.com/owner/repo;rm -rf /"), "no shell metacharacters ride along");
});

test("the mirror fallback list stays https and ordered", () => {
  assert.ok(CLONE_MIRRORS.length > 0);
  for (const mirror of CLONE_MIRRORS) assert.match(mirror, /^https:\/\/[a-z0-9.-]+\/$/);
});

/**
 * A recipe that keeps its plan in `scripts/config.sh` with conditional defaults
 * is the shape TensorFold recipes ship. Text matching picks the wrong branch
 * (the `CYBER=1` block comes first), so the plan must come from the recipe's own
 * shell resolution.
 */
const CONFIG_SH = `#!/usr/bin/env bash
IMAGE="\${IMAGE:-tensorfold:source}"
CONTAINER_NAME="\${CONTAINER_NAME:-qwen4-35b-a3b-fp8}"
CYBER="\${CYBER:-0}"
MODEL_PRECISION="\${MODEL_PRECISION:-fp8}"
if [[ "$CYBER" == "1" ]]; then
  MODEL_ID="\${MODEL_ID:-Blackfrost-AI/Cyber-Frost-35B-FP8}"
  SERVED_NAME="\${SERVED_NAME:-Cyber-Frost-35B-FP8}"
else
  case "$MODEL_PRECISION" in
    fp8)
      MODEL_ID="\${MODEL_ID:-Qwen/Qwen4-35B-A3B-FP8}"
      SERVED_NAME="\${SERVED_NAME:-Qwen4-35B-FP8}"
      ;;
    bf16)
      MODEL_ID="\${MODEL_ID:-Qwen/Qwen4-35B-A3B}"
      SERVED_NAME="\${SERVED_NAME:-Qwen4-35B-BF16}"
      ;;
  esac
fi
PORT="\${PORT:-8888}"
CONTEXT="\${CONTEXT:-524288}"
`;

// the recipe shell script needs a POSIX sh, which the Windows runner lacks
test("config.sh is evaluated, so the default branch wins over the first match", { skip: process.platform === "win32" }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recipe-config-"));
  try {
    fs.mkdirSync(path.join(dir, "scripts"));
    fs.writeFileSync(path.join(dir, "scripts", "config.sh"), CONFIG_SH);
    const { plan, error } = await planFromConfigScript(dir);
    assert.equal(error, null, String(error));
    assert.equal(plan.model, "Qwen/Qwen4-35B-A3B-FP8");
    assert.equal(plan.servedModelName, "Qwen4-35B-FP8");
    assert.equal(plan.port, 8888);
    assert.equal(plan.contextLength, 524288);
    assert.equal(plan.image, "tensorfold:source");
    assert.equal(plan.containerName, "qwen4-35b-a3b-fp8");

    const merged = await planFromRecipeFiles(dir);
    assert.deepEqual(merged.sources, ["config.sh"]);
    assert.equal(merged.plan.servedModelName, "Qwen4-35B-FP8");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("an env template still wins when there is no config.sh", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recipe-env-"));
  try {
    fs.writeFileSync(path.join(dir, ".env.example"), ENV);
    const merged = await planFromRecipeFiles(dir);
    assert.deepEqual(merged.sources, [".env.example"]);
    assert.equal(merged.plan.model, "RadixArk/Qwen4-35B-A3B-NVFP4");
    assert.equal(merged.plan.port, 8888);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a recipe with no config at all still yields a plan object", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "recipe-empty-"));
  try {
    const merged = await planFromRecipeFiles(dir);
    assert.deepEqual(merged.sources, []);
    assert.equal(merged.plan.model, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * The smoke output parser. The status code must be its own line: an earlier
 * version put `%{http_code}` inside a curl `-w` format, so the code arrived glued
 * to the JSON body and every deploy looked like a failure.
 */
test("a real completion is parsed from the code line plus the JSON body", () => {
  const body = JSON.stringify({ model: "GLM-5.3-Flash", choices: [{ message: { content: "  A model predicts text.  " } }] });
  const parsed = parseSmokeOutput(`200\n${body}`);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.code, 200);
  assert.equal(parsed.reply, "A model predicts text.");
  assert.equal(parsed.model, "GLM-5.3-Flash", "the answering model is kept for the identity check");
});

test("a glued status code is reported as no code, not as success", () => {
  const parsed = parseSmokeOutput('{"choices":[{"message":{"content":"hi"}}]}\n200');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.code, null);
  assert.match(parsed.error, /no HTTP code/);
});

test("a non-200 answer keeps its status and the server's message", () => {
  const parsed = parseSmokeOutput('400\n{"error":{"message":"context too long"}}');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.code, 400);
  assert.match(parsed.error, /context too long/);
});

test("an empty reply is a failure even with a 200", () => {
  const parsed = parseSmokeOutput('200\n{"choices":[{"message":{"content":"   "}}]}');
  assert.equal(parsed.ok, false);
  assert.equal(parsed.code, 200);
  assert.match(parsed.error, /empty reply/);
});

test("a body that is not JSON fails instead of inventing a reply", () => {
  const parsed = parseSmokeOutput("200\n<\!DOCTYPE html>");
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /not JSON/);
});

/**
 * `rsync --delete` keeps the Spark copy equal to the checkout, so every piece of
 * state the Spark owns has to be excluded. Losing `.cache` costs tens of GB of
 * re-download; losing `.env` silently changes the engine's port and context.
 */
test("a sync never deletes the Spark's weights cache or its .env", () => {
  for (const required of [".cache", ".env", "*.log"]) {
    assert.ok(RSRYNC_KEEP_ON_SPARK.includes(required), `missing exclude: ${required}`);
  }
  assert.ok(Object.isFrozen(RSRYNC_KEEP_ON_SPARK));
});
