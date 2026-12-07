import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { bench128k, buildPrompt, streamChat } from "../lib/bench.js";

/**
 * The benchmark math and its SSE parsing, against a fake OpenAI-compatible
 * server. What must hold: the reported rate comes from the post-first-token
 * window, usage tokens win over chunk counting, and a server error is reported
 * as an error instead of a fast-looking number.
 */

/**
 * Space the events out: a real engine takes measurable time per token, and a
 * zero-millisecond stream would make every rate either infinite or unmeasurable.
 */
async function sse(res, events, gapMs = 12) {
  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
  for (const event of events) {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
    await new Promise((resolve) => setTimeout(resolve, gapMs));
  }
  res.write("data: [DONE]\n\n");
  res.end();
}

async function fakeServer({ promptTokens = 128_000, deltas = 10, fail = false } = {}) {
  const server = http.createServer((req, res) => {
    if (req.url.endsWith("/models")) {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "Qwen4-35B-FP8", context_length: 262_144 }] }));
      return;
    }
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      if (fail) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "context too long" } }));
        return;
      }
      const parsed = JSON.parse(body || "{}");
      const stopEarly = (parsed.max_tokens ?? 400) <= 1;
      const events = [];
      events.push({ choices: [{ delta: { content: "R" } }] });
      if (!stopEarly) for (let i = 0; i < deltas; i += 1) events.push({ choices: [{ delta: { content: "x" } }] });
      events.push({ choices: [{ delta: {} }], usage: { prompt_tokens: promptTokens, completion_tokens: stopEarly ? 1 : deltas + 1 } });
      void sse(res, events);
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, baseURL: `http://127.0.0.1:${server.address().port}/v1` };
}

test("buildPrompt grows with the token target and stays unique", () => {
  const small = buildPrompt(1024, "seed-a");
  const big = buildPrompt(8192, "seed-a");
  assert.ok(small.length < big.length);
  assert.ok(big.length >= 8192 * 3, "roughly four characters per token");
  assert.match(small, /seed-a/);
  const lines = big.split("\n").filter(Boolean);
  assert.equal(new Set(lines).size, lines.length, "no repeated line, or the prefix cache would help");
});

test("streamChat reports usage, ttft and the reply", async () => {
  const { server, baseURL } = await fakeServer({ promptTokens: 64000, deltas: 20 });
  try {
    const run = await streamChat({ baseURL, model: "m", prompt: "hello", maxTokens: 32, timeoutMs: 10_000 });
    assert.equal(run.ok, true);
    assert.equal(run.promptTokens, 64000);
    assert.equal(run.completionTokens, 21);
    assert.ok(typeof run.ttftMs === "number");
    assert.ok(run.reply.length > 0);
  } finally {
    server.close();
  }
});

test("128K benchmark returns both rates and the counted prompt size", async () => {
  const { server, baseURL } = await fakeServer({ promptTokens: 128_000, deltas: 30 });
  try {
    const out = await bench128k({ baseURL, model: "Qwen4-35B-FP8", contextTokens: 4096, maxTokens: 32 });
    assert.equal(out.ok, true, JSON.stringify(out));
    assert.equal(out.prefill.promptTokens, 128_000);
    assert.ok(out.prefill.tokensPerSecond > 0);
    assert.ok(out.decode.tokensPerSecond > 0);
    assert.equal(out.decode.concurrency, 1);
    assert.equal(out.targetContextTokens, 4096, "the request aimed at the asked-for context");
  } finally {
    server.close();
  }
});

test("a server rejection is an error, never a fake rate", async () => {
  const { server, baseURL } = await fakeServer({ fail: true });
  try {
    const out = await bench128k({ baseURL, model: "m", contextTokens: 4096 });
    assert.equal(out.ok, false);
    assert.match(out.error, /context too long/);
    assert.equal(out.prefill, undefined);
  } finally {
    server.close();
  }
});

test("concurrency above 1 runs parallel streams and means their rates", async () => {
  const { server, baseURL } = await fakeServer({ promptTokens: 128_000, deltas: 8 });
  try {
    const out = await bench128k({ baseURL, model: "m", contextTokens: 2048, maxTokens: 16, concurrency: 2 });
    assert.equal(out.ok, true);
    assert.equal(out.decode.concurrency, 2);
    assert.equal(out.decode.perStream.length, 2);
  } finally {
    server.close();
  }
});
