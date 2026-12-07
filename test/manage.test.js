import assert from "node:assert/strict";
import { test } from "node:test";
import { capabilitiesFromModels, isSmallService, sameImage } from "../lib/manage.js";

/**
 * Capabilities are read from the engine, in whatever shape it publishes them.
 * These fixtures are the real answers from the two engines on this box plus the
 * degenerate cases, because "assume it supports images" is how agents end up
 * sending an image to a text-only model.
 */

// TensorFold's answer (the Qwen4 engine), trimmed.
const TENSORFOLD = {
  object: "list",
  data: [
    {
      id: "Qwen4-35B-FP8",
      context_length: 524288,
      input_types: ["text", "image"],
      capabilities: {
        vision: true,
        speech: false,
        limits: { max_images_per_request: 50, max_videos_per_request: null, context_window: 524288, tools: true },
      },
    },
  ],
};

// A plain vLLM answer: no capabilities object, no input_types.
const VLLM = { object: "list", data: [{ id: "Qwen4-35B-A3B", max_model_len: 262144, owned_by: "vllm" }] };

test("the engine's own input_types and limits decide the modalities", () => {
  const caps = capabilitiesFromModels(TENSORFOLD, "Qwen4-35B-FP8");
  assert.equal(caps.modelId, "Qwen4-35B-FP8");
  assert.equal(caps.contextLength, 524288);
  assert.deepEqual(caps.modalities, { text: true, image: true, video: false, audio: false, pdf: false });
  assert.equal(caps.limits.max_images_per_request, 50);
  assert.deepEqual(caps.evidence.inputTypes, ["text", "image"]);
});

test("a vLLM answer with no capability fields declares text only", () => {
  const caps = capabilitiesFromModels(VLLM, "Qwen4-35B-A3B");
  assert.deepEqual(caps.modalities, { text: true, image: false, video: false, audio: false, pdf: false });
  assert.equal(caps.contextLength, 262144);
});

test("a video limit implies video, an audio input type implies audio", () => {
  const caps = capabilitiesFromModels(
    {
      data: [
        {
          id: "m",
          input_types: ["text", "audio"],
          capabilities: { limits: { max_videos_per_request: 4 } },
        },
      ],
    },
    "m"
  );
  assert.equal(caps.modalities.audio, true);
  assert.equal(caps.modalities.video, true);
  assert.equal(caps.modalities.image, false);
});

test("an unnamed model falls back to the first listed one, and an empty list is null", () => {
  assert.equal(capabilitiesFromModels(TENSORFOLD, "nope").modelId, "Qwen4-35B-FP8");
  assert.equal(capabilitiesFromModels({ data: [] }, "x"), null);
  assert.equal(capabilitiesFromModels(null, "x"), null);
});

test("small services are recognised by name or image", () => {
  assert.equal(isSmallService("paddleocr-vl"), true);
  assert.equal(isSmallService("whisper-asr"), true);
  assert.equal(isSmallService("vllm-fn-tp1", "vllm/vllm-openai:latest"), false);
  assert.equal(isSmallService("x", "paddleocr-vl-api:test"), true);
  assert.equal(isSmallService("qwen4-35b-a3b-fp8", "tensorfold:source"), false);
});

/**
 * A mirror pull leaves the same image under two references. Deleting by ID takes
 * every alias with it, so "another recipe names it" has to count as shared — a
 * busybox image only survived one test because it was tagged twice.
 */
test("mirror aliases of one image are recognised as the same image", () => {
  assert.equal(sameImage("vllm/vllm-openai:qwen4-arm64-cu132", "docker.m.daocloud.io/vllm/vllm-openai:qwen4-arm64-cu132"), true);
  assert.equal(sameImage("tensorfold:source", "tensorfold:source"), true);
  assert.equal(sameImage("tensorfold:source", "vllm/vllm-openai:latest"), false);
  assert.equal(sameImage("", ""), false);
});
