import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { AI_TASK_MODEL, AI_TASK_PROVIDER, createAiTask, taskMessage } from "../lib/aiTask.js";

/**
 * REQ-038: a background deploy Session created by the Host, pinned to DeepSeek
 * so it survives the local Spark engine it is about to replace.
 */

function fakeCtx(overrides = {}) {
  const handlers = [];
  const created = [];
  const attached = [];
  const agent = { id: null, status: "running", session: { id: null }, followup: () => {} };
  const ctx = {
    workspaceRegistry: {
      create: async (cwd) => ({ path: cwd, attachSession: async (id) => attached.push(id) }),
    },
    agentPresets: { resolve: async () => ({ id: "default" }), mount: async () => {} },
    permissionPresets: { set: () => {} },
    sessionTitle: { rename: () => {} },
    agents: {
      create: async (options) => {
        created.push(options);
        agent.id = options.sessionId;
        agent.session.id = options.sessionId;
        return { agent, dispose: async () => {} };
      },
    },
    on: (name, fn) => {
      assert.equal(name, "agent/status");
      handlers.push(fn);
      return () => {};
    },
    ...overrides,
  };
  return { ctx, handlers, created, attached, agent };
}

test("a silent deploy creates a hidden DSH session pinned to DeepSeek", async () => {
  const { ctx, created, attached } = fakeCtx();
  const ai = createAiTask(ctx, { cwd: "/tmp/ws" });
  const out = await ai.start({ prompt: "deploy GLM", title: "部署 GLM", task: "deploy" });
  assert.equal(out.ok, true);
  assert.match(out.job.sessionId, /^spark-deploy-/);
  assert.equal(out.job.state, "running");
  assert.equal(out.job.task, "deploy");
  assert.equal(created.length, 1);
  assert.equal(created[0].agentOptions.provider, AI_TASK_PROVIDER);
  assert.equal(created[0].agentOptions.model, AI_TASK_MODEL);
  assert.deepEqual(attached, [out.job.sessionId]);
  const message = taskMessage("deploy GLM");
  assert.equal(message.role, "user");
  assert.deepEqual(message.content, [{ type: "text", text: "deploy GLM" }]);
});

test("the job settles when the session goes idle", async () => {
  const { ctx, handlers } = fakeCtx();
  const ai = createAiTask(ctx);
  const started = await ai.start({ prompt: "deploy" });
  assert.equal(handlers.length, 1);
  assert.equal(ai.status(started.job.id).job.state, "running");
  handlers[0]({ agent: { id: started.job.sessionId }, status: "idle" });
  assert.equal(ai.status(started.job.id).job.state, "done");
});

test("an empty prompt is refused before any session is created", async () => {
  const { ctx, created } = fakeCtx();
  const ai = createAiTask(ctx);
  await assert.rejects(() => ai.start({ prompt: "   " }), /prompt is required/);
  assert.equal(created.length, 0);
});

test("a job from a previous host is reported as interrupted", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ai-jobs-"));
  const previous = process.env.SPARK_DASH_HOME;
  process.env.SPARK_DASH_HOME = home;
  try {
    const { ctx } = fakeCtx();
    const ai = createAiTask(ctx);
    const started = await ai.start({ prompt: "deploy" });
    // A new instance stands in for a restarted host: its memory map is empty.
    const { ctx: ctx2 } = fakeCtx();
    const restarted = createAiTask(ctx2);
    const status = restarted.status(started.job.id);
    assert.equal(status.ok, true);
    assert.equal(status.job.state, "interrupted");
  } finally {
    if (previous === undefined) delete process.env.SPARK_DASH_HOME;
    else process.env.SPARK_DASH_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
