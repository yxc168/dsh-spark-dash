import assert from "node:assert/strict";
import { test } from "node:test";
import { parseDefaultAgentModel } from "../lib/aiRoute.js";

/**
 * REQ-037 follow-up: the deploy assistant must not depend on the Spark it is
 * about to stop. The panel reads the default model and refuses to open a deploy
 * session on a local provider.
 */

test("a cloud default model is not local", () => {
  const text = `- id: llm-pi-ai
  config:
    provider: deepseek-account
- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: deepseek-account
    model: deepseek-flash
- id: permission
  config: {}
`;
  const route = parseDefaultAgentModel(text);
  assert.equal(route.ok, true);
  assert.equal(route.provider, "deepseek-account");
  assert.equal(route.model, "deepseek-flash");
  assert.equal(route.local, false);
});

test("a Spark provider is local even when it is the default", () => {
  const text = `- id: agent-default-model
  config:
    provider: dgx-spark-local
    model: Qwen4-35B-FP8
`;
  const route = parseDefaultAgentModel(text);
  assert.equal(route.ok, true);
  assert.equal(route.provider, "dgx-spark-local");
  assert.equal(route.local, true);
});

test("a profile without the block reports why", () => {
  const route = parseDefaultAgentModel("- id: other\n");
  assert.equal(route.ok, false);
  assert.match(route.error, /agent-default-model/);
});
