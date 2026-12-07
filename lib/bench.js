/**
 * The 128K benchmark: how fast does a model *start* and *keep going* when the
 * prompt already fills 128K of context.
 *
 * Two passes, both against the OpenAI-compatible chat endpoint:
 *
 *   prefill  one fresh 128K prompt, measure time-to-first-token → prompt tokens/s
 *   decode   a fresh 128K prompt, then measure the streamed reply → tokens/s
 *
 * Each pass uses unique filler text, so a prefix cache cannot make a pass look
 * faster than the model really is — the whole point of benchmarking at a large
 * context. Numbers are reported with the prompt size the server itself counted.
 */

export const DEFAULT_CONTEXT_TOKENS = 131_072;
/**
 * Characters per token for the filler text below. Measured against the Spark's
 * tokenizer (~3.4), and only used to size the prompt: every reported rate uses
 * the token count the server itself returned.
 */
const CHARS_PER_TOKEN = 3.4;

const NONCE_WORDS = ["aurora", "basalt", "cinder", "dahlia", "ember", "fable", "garnet", "harbor"];

function nonce() {
  const tail = Math.random().toString(36).slice(2, 10);
  return `${NONCE_WORDS[Math.floor(Math.random() * NONCE_WORDS.length)]}${tail}`;
}

/**
 * Filler text long enough to fill `targetTokens`, built from unique lines.
 * Uniqueness matters: repeated text is exactly what a prefix cache loves.
 */
export function buildPrompt(targetTokens, seed = nonce()) {
  const targetChars = Math.max(64, Math.round(targetTokens * CHARS_PER_TOKEN));
  const lines = [];
  let chars = 0;
  for (let i = 0; chars < targetChars; i += 1) {
    const line = `record ${seed}-${i}: the quick brown fox jumps over the lazy dog while the pager rings twice.`;
    lines.push(line);
    chars += line.length + 1;
  }
  const body = lines.join("\n");
  return `Context for a throughput measurement (${seed}). Read it, then answer.\n\n${body}\n\nQuestion: reply with the single word READY.`;
}

function parseSseChunk(payload) {
  let tokens = 0;
  let text = "";
  let usage = null;
  for (const line of payload.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let json;
    try {
      json = JSON.parse(data);
    } catch {
      continue;
    }
    if (json.usage) usage = json.usage;
    const choice = json.choices?.[0];
    if (!choice) continue;
    const delta = choice.delta ?? choice.message ?? {};
    const piece = typeof delta.content === "string" ? delta.content : "";
    const reasoning = typeof delta.reasoning_content === "string" ? delta.reasoning_content : "";
    if (piece || reasoning) {
      tokens += 1;
      text += piece || reasoning;
    }
  }
  return { tokens, text, usage };
}

/**
 * One streamed completion.
 * @returns {Promise<{ok: boolean, status: number|null, error: string|null, ttftMs: number|null,
 *   wallMs: number, promptTokens: number|null, completionTokens: number|null, reply: string}>}
 */
export async function streamChat({ baseURL, apiKey, model, prompt, maxTokens, timeoutMs = 600_000, signal }) {
  const url = `${String(baseURL).replace(/\/$/, "")}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  if (signal) signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  const started = Date.now();
  let ttftMs = null;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: maxTokens,
        temperature: 0,
        stream: true,
        stream_options: { include_usage: true },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        status: res.status,
        error: text.slice(0, 400) || `HTTP ${res.status}`,
        ttftMs: null,
        wallMs: Date.now() - started,
        promptTokens: null,
        completionTokens: null,
        reply: "",
      };
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let tokens = 0;
    let text = "";
    let usage = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      // Chunks are separated by a blank line; keep the trailing partial one.
      const parts = buffer.split("\n\n");
      buffer = parts.pop() ?? "";
      for (const part of parts) {
        const parsed = parseSseChunk(part);
        if (parsed.tokens > 0 && ttftMs === null) ttftMs = Date.now() - started;
        tokens += parsed.tokens;
        text += parsed.text;
        if (parsed.usage) usage = parsed.usage;
      }
    }
    if (buffer.trim()) {
      const parsed = parseSseChunk(buffer);
      if (parsed.tokens > 0 && ttftMs === null) ttftMs = Date.now() - started;
      tokens += parsed.tokens;
      text += parsed.text;
      if (parsed.usage) usage = parsed.usage;
    }
    return {
      ok: true,
      status: res.status,
      error: null,
      ttftMs,
      wallMs: Date.now() - started,
      promptTokens: Number(usage?.prompt_tokens ?? 0) || null,
      // Usage is authoritative; the chunk count is a floor when a server omits it.
      completionTokens: Number(usage?.completion_tokens ?? 0) || tokens || null,
      reply: text.trim().slice(0, 120),
    };
  } catch (error) {
    return {
      ok: false,
      status: null,
      error: error?.message ?? String(error),
      ttftMs,
      wallMs: Date.now() - started,
      promptTokens: null,
      completionTokens: null,
      reply: "",
    };
  } finally {
    clearTimeout(timer);
  }
}

const round = (value, digits = 1) => (value == null || !Number.isFinite(value) ? null : Number(value.toFixed(digits)));

/**
 * Run both passes.
 * @param {object} input
 * @param {string} input.baseURL
 * @param {string} input.model
 * @param {string} [input.apiKey]
 * @param {number} [input.contextTokens] target prompt size (default 131072)
 * @param {number} [input.maxTokens] reply budget for the decode pass
 * @param {number} [input.concurrency] parallel streams for the decode pass (1-4)
 * @param {number} [input.timeoutMs]
 * @param {AbortSignal} [input.signal]
 */
export async function bench128k(input) {
  const {
    baseURL,
    model,
    apiKey = null,
    contextTokens = DEFAULT_CONTEXT_TOKENS,
    maxTokens = 400,
    concurrency = 1,
    timeoutMs = 900_000,
    signal,
  } = input ?? {};
  if (!baseURL || !model) throw new Error("bench128k needs baseURL and model");
  const streams = Math.min(4, Math.max(1, Math.trunc(concurrency) || 1));

  // Pass 1 — prefill: one fresh prompt, stop at the first token.
  const prefillRun = await streamChat({
    baseURL,
    apiKey,
    model,
    prompt: buildPrompt(contextTokens, nonce()),
    maxTokens: 1,
    timeoutMs,
    signal,
  });
  if (!prefillRun.ok) {
    return { ok: false, endpoint: baseURL, model, contextTokens, error: prefillRun.error, status: prefillRun.status };
  }
  const prefillPromptTokens = prefillRun.promptTokens;
  const prefillTps =
    prefillPromptTokens && prefillRun.ttftMs ? (prefillPromptTokens * 1000) / prefillRun.ttftMs : null;

  // Pass 2 — decode: `streams` fresh prompts in parallel, each measured on its own.
  const decodeRuns = await Promise.all(
    Array.from({ length: streams }, () =>
      streamChat({ baseURL, apiKey, model, prompt: buildPrompt(contextTokens, nonce()), maxTokens, timeoutMs, signal })
    )
  );
  const failed = decodeRuns.find((run) => !run.ok);
  if (failed) {
    return { ok: false, endpoint: baseURL, model, contextTokens, error: failed.error, status: failed.status };
  }
  const rates = [];
  for (const run of decodeRuns) {
    if (!run.ttftMs || !run.wallMs) continue;
    const decodeMs = run.wallMs - run.ttftMs;
    const tokens = run.completionTokens ?? 0;
    if (decodeMs > 0 && tokens > 1) rates.push(((tokens - 1) * 1000) / decodeMs);
  }
  const mean = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
  const decodeTtfts = decodeRuns.map((run) => run.ttftMs).filter((v) => typeof v === "number");

  return {
    ok: true,
    endpoint: baseURL,
    model,
    targetContextTokens: contextTokens,
    prefill: {
      promptTokens: prefillPromptTokens,
      ttftMs: prefillRun.ttftMs,
      tokensPerSecond: round(prefillTps),
      method: "prompt tokens / time to first token",
    },
    decode: {
      concurrency: streams,
      promptTokens: decodeRuns.map((run) => run.promptTokens),
      ttftMs: round(mean(decodeTtfts)),
      completionTokens: decodeRuns.map((run) => run.completionTokens),
      tokensPerSecond: round(mean(rates)),
      perStream: rates.map((rate) => round(rate)),
      method: "completion tokens / post-first-token window",
    },
    reply: decodeRuns[0]?.reply ?? "",
  };
}
