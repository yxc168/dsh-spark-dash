import assert from "node:assert/strict";
import { test } from "node:test";
import { imagePresent, parseScan, publishedPorts } from "../lib/catalog.js";

/**
 * The catalog: which models can start right now.
 *
 * The scan output is a tab-separated contract between a remote bash loop and
 * this parser, so it is pinned here with a fixture. Getting it wrong means the
 * page offers a switch that cannot work, or hides one that can.
 */

const SCAN = [
  [
    "REC",
    "/home/yxc168/spark-deploy/Qwen4-35B-FP8-DGX-Spark/recipe",
    "Qwen4-35B-FP8",
    "8888",
    "524288",
    "qwen4-35b-a3b-fp8",
    "tensorfold:source",
    "/home/yxc168/recipes/Qwen4-35B-FP8-DGX-Spark/.cache/huggingface",
    "Qwen/Qwen4-35B-A3B-FP8",
    "2",
    "57G",
  ].join("\t"),
  [
    "REC",
    "/home/yxc168/recipes/Qwen4-35B-Single-DGX-Spark",
    "Qwen4-35B-A3B",
    "8888",
    "262144",
    "qwen4-35b-vllm",
    "vllm/vllm-openai:qwen4-arm64-cu132",
    "/home/yxc168/recipes/Qwen4-35B-Single-DGX-Spark/.cache/huggingface",
    "RadixArk/Qwen4-35B-A3B-NVFP4",
    "2",
    "45G",
  ].join("\t"),
  [
    "REC",
    "/home/yxc168/recipes/Missing-Images",
    "Some-Model",
    "8899",
    "131072",
    "some-container",
    "ghcr.io/example/not-pulled:1",
    "",
    "org/model",
    "0",
    "",
  ].join("\t"),
  "__IMAGES__",
  "tensorfold:source",
  "vllm/vllm-openai:qwen4-arm64-cu132",
  "docker.m.daocloud.io/ollama/ollama:latest",
  "__RUNNING__",
  "qwen4-35b-a3b-fp8\t0.0.0.0:8888->8888/tcp",
  "songshu-billing\t127.0.0.1:3000->3000/tcp",
  "",
].join("\n");

test("the scan fixture yields one entry per recipe with its real state", () => {
  const models = parseScan(SCAN);
  assert.equal(models.length, 3);
  const byName = Object.fromEntries(models.map((model) => [model.servedModelName, model]));

  assert.equal(byName["Qwen4-35B-FP8"].ready, true);
  assert.equal(byName["Qwen4-35B-FP8"].running, true, "the running container is recognised");
  assert.equal(byName["Qwen4-35B-FP8"].contextLength, 524288);
  assert.equal(byName["Qwen4-35B-FP8"].weightsSize, "57G");

  assert.equal(byName["Qwen4-35B-A3B"].ready, true);
  assert.equal(byName["Qwen4-35B-A3B"].running, false);

  const missing = byName["Some-Model"];
  assert.equal(missing.ready, false, "a model whose image is absent must not look ready");
  assert.match(missing.blocker, /image not on the box/);
});

test("a missing weights cache is reported as the blocker, not hidden", () => {
  const models = parseScan(
    ["REC\t/r\tServed\t8888\t131072\tc\ttensorfold:source\t\torg/m\t0\t", "__IMAGES__", "tensorfold:source", "__RUNNING__", ""].join(
      "\n"
    )
  );
  assert.equal(models.length, 1);
  assert.equal(models[0].ready, false);
  assert.match(models[0].blocker, /weights/);
});

test("the same container from two directories is listed once, preferring spark-deploy", () => {
  const row = (dir) =>
    ["REC", dir, "Same", "8888", "262144", "same-container", "tensorfold:source", "/cache", "org/m", "1", "1G"].join("\t");
  const models = parseScan(
    [row("/home/yxc168/recipes/Copy"), row("/home/yxc168/spark-deploy/Copy/recipe"), "__IMAGES__", "tensorfold:source", "__RUNNING__", ""].join("\n")
  );
  assert.equal(models.length, 1);
  assert.match(models[0].dir, /spark-deploy/);
});

test("an image counts as present through its mirror alias", () => {
  const images = ["docker.m.daocloud.io/vllm/vllm-openai:qwen4-arm64-cu132"];
  assert.equal(imagePresent("vllm/vllm-openai:qwen4-arm64-cu132", images), true);
  assert.equal(imagePresent("docker.m.daocloud.io/vllm/vllm-openai:qwen4-arm64-cu132", images), true);
  assert.equal(imagePresent("ghcr.io/example/other:1", images), false);
  assert.equal(imagePresent("", images), false);
});

test("published ports are read from docker's port strings", () => {
  assert.deepEqual(publishedPorts("0.0.0.0:8888->8888/tcp"), [8888]);
  assert.deepEqual(publishedPorts("127.0.0.1:3000->3000/tcp, 0.0.0.0:9090->9090/tcp"), [3000, 9090]);
  assert.deepEqual(publishedPorts("8888/tcp"), [8888]);
  assert.deepEqual(publishedPorts(""), []);
});

/**
 * A recipe the user filed as a small model keeps that classification: the Spark
 * copy has no `.git`, so a marker file is the only durable record of intent.
 */
test("the kind marker outranks the name heuristic", () => {
  // Distinct containers and ports: two rows describing one container are deduped.
  const row = (name, marker, container) =>
    ["REC", `/home/u/spark-deploy/${container}/recipe`, name, "8010", "16384", container, "tensorfold:source", "/cache", "org/m", "1", "1G", marker].join("\t");
  const models = parseScan(
    [row("plain-chat-name", "small", "c1"), row("paddle-ocr-thing", "", "c2"), "__IMAGES__", "tensorfold:source", "__RUNNING__", ""].join("\n")
  );
  const byName = Object.fromEntries(models.map((m) => [m.servedModelName, m]));
  assert.equal(byName["plain-chat-name"].kind, "small", "the marker wins");
  assert.equal(byName["paddle-ocr-thing"].kind, "small", "the name heuristic still applies without one");
});
