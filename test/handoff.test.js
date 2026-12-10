import assert from "node:assert/strict";
import { test } from "node:test";
import { buildDeployAiPrompt, buildHealthCheckAiPrompt, buildUpdateAiPrompt } from "../src/client/handoff.js";

/**
 * REQ-040: "update" of an already-deployed model is an AI-native flow too. The
 * silently-run Session must receive the recipe identity and the verification bar,
 * otherwise it cannot know what to update or how to prove it worked.
 */
test("an update prompt carries the recipe identity and the acceptance bar", () => {
  const prompt = buildUpdateAiPrompt({
    servedModelName: "Qwen4-35B-FP8",
    dir: "/home/yxc168/spark-deploy/Qwen4-35B-FP8-DGX-Spark/recipe",
    containerName: "qwen4-35b-a3b-fp8",
    port: 8888,
    running: true,
    image: "tensorfold:source",
  });
  assert.match(prompt, /Qwen4-35B-FP8/);
  assert.match(prompt, /qwen4-35b-a3b-fp8/);
  assert.match(prompt, /8888/);
  assert.match(prompt, /tensorfold:source/);
  assert.match(prompt, /容器存在/);
  assert.match(prompt, /smoke/);
  assert.match(prompt, /回滚/);
});

test("a restart update says so", () => {
  const prompt = buildUpdateAiPrompt({ servedModelName: "X", dir: "/r" }, { restart: true });
  assert.match(prompt, /并重启/);
});

test("a health-check prompt is read-only and asks for a verdict", () => {
  const prompt = buildHealthCheckAiPrompt();
  assert.match(prompt, /只读/);
  assert.match(prompt, /spark_status/);
  assert.match(prompt, /总体结论/);
  assert.match(prompt, /不要停|不要改/);
});

test("small-service deploys verify the service, not /v1/models", () => {
  const prompt = buildDeployAiPrompt({ url: "https://github.com/x/ocr", kind: "small" });
  assert.match(prompt, /小服务/);
  assert.match(prompt, /healthy/);
  assert.doesNotMatch(prompt, /smoke 用该 model/);
  const update = buildUpdateAiPrompt({ servedModelName: "ocr", dir: "/r", kind: "small" }, { kind: "small" });
  assert.match(update, /healthy/);
  assert.doesNotMatch(update, /smoke 用该 model/);
});

test("a confirmed stop-first is passed into the prompt as an authorization", () => {
  const prompt = buildDeployAiPrompt({
    url: "https://github.com/x/glm",
    stopFirst: true,
    stopper: { container: "qwen4-35b-a3b-fp8", model: "Qwen4-35B-FP8" },
  });
  assert.match(prompt, /用户已在面板确认/);
  assert.match(prompt, /qwen4-35b-a3b-fp8/);
  assert.doesNotMatch(prompt, /不要使用 ask_user_question/);
  const blocked = buildDeployAiPrompt({ url: "https://github.com/x/glm" });
  assert.match(blocked, /不要使用 ask_user_question/);
});

test("long deploy steps are asked to survive a session kill", () => {
  const prompt = buildDeployAiPrompt({ url: "https://github.com/x/glm" });
  assert.match(prompt, /nohup/);
  assert.match(prompt, /状态文件/);
});
