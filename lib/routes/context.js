/**
 * Shared route context & helpers for panel API modules (REQ-011).
 * Centralizes host resolution, SSH/gateway mode helpers, job runner, and JSON I/O
 * so each domain route module stays small and self-contained.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { logEvent } from "../log.js";
import { bench128k } from "../bench.js";
import { deployFromGithub } from "../deploy.js";
import { agentPaths, dshHasValidAuth, inspectAgents, writeAgents } from "../agents.js";
import { switchModel } from "../catalog.js";
import { deleteModel, probeCapabilities, probeChatEndpoint } from "../manage.js";
import { updateRecipe } from "../update.js";
import { dshAutoConfigured, gatewayCall, gatewayConfig, gatewayDownload, readOp, sessionInfo } from "../gateway.js";
import { getDashboard } from "../dashboard.js";
import { probeHost, readSshHosts, sshExec } from "../spark.js";

const MAX_JOBS = 8;
const MAX_HISTORY = 20;

export const trim = (text, max = 300) => String(text ?? "").slice(0, max);

function historyFile(home) {
  return path.join(home, ".dsh", "spark-dash", "bench-history.json");
}

export function readHistory(home) {
  try {
    const parsed = JSON.parse(fs.readFileSync(historyFile(home), "utf8"));
    return Array.isArray(parsed?.runs) ? parsed.runs.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

export function appendHistory(home, run) {
  const runs = [run, ...readHistory(home)].slice(0, MAX_HISTORY);
  try {
    const file = historyFile(home);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ version: 1, runs }, null, 2)}\n`, "utf8");
  } catch {
    /* a read-only home still gets the in-memory answer */
  }
  return runs;
}

export function sendJson(res, status, value) {
  const payload = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
  });
  res.end(payload);
}

export async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new Error("body must be JSON");
  }
}

export function createRouteContext({ cfg, deps, cached, invalidate, dashCache }) {
  const home = cfg.home || os.homedir();
  const jobs = new Map();
  let reachable = null;

  const dashboardFor = (host) =>
    dashCache.get(host.alias, 1500, async () => ({ ok: true, host: host.alias, ...(await getDashboard(host, cfg)) }));

  const hostChoices = () =>
    [...(cfg.hosts ?? []), ...readSshHosts({ home })].map((h) => ({
      alias: h.alias,
      host: h.host,
      port: h.port,
      description: h.description ?? null,
    }));

  async function pickHost(alias) {
    const explicit = String(alias ?? "").trim();
    if (explicit) return deps.resolveHost(explicit, cfg);
    if (reachable && Date.now() - reachable.at < 60_000) {
      const hit = deps.resolveHost(reachable.alias, cfg);
      if (hit) return hit;
    }
    const order = [cfg.defaultHost, ...hostChoices().map((choice) => choice.alias)];
    for (const name of order) {
      const host = deps.resolveHost(name, cfg);
      if (!host) continue;
      if (await probeHost(host, { timeoutMs: 6000 })) {
        reachable = { alias: host.alias, at: Date.now() };
        return host;
      }
    }
    return deps.resolveHost(cfg.defaultHost, cfg) ?? null;
  }

  const memberMode = () => !gatewayConfig().admin && Boolean(sessionInfo());

  const todoGatewayCall = (target, payload = {}, opts = {}) => {
    if (sessionInfo()) return gatewayCall(target, payload, opts);
    if (gatewayConfig().admin) return gatewayCall(target, payload, { ...opts, admin: true });
    return Promise.resolve({ ok: false, status: 401, error: "sign in first" });
  };

  const todoGatewayDownload = (target) => {
    const hasSession = Boolean(sessionInfo());
    const useAdmin = !hasSession && Boolean(gatewayConfig().admin);
    if (!hasSession && !useAdmin) return Promise.resolve({ ok: false, status: 401, error: "sign in first" });
    return gatewayDownload(target, { admin: useAdmin });
  };

  async function status(hostAlias) {
    const host = await pickHost(hostAlias);
    if (!host) return { ok: false, error: `unknown host "${hostAlias ?? cfg.defaultHost}"`, hosts: hostChoices() };
    const spark = await deps.readSpark(host);
    const endpoint = spark.reachable ? await deps.discoverEndpoint({ host, config: cfg }) : { ok: false };
    let capabilities = null;
    if (endpoint.ok) {
      const probe = await probeCapabilities(endpoint.baseURL, endpoint.model, { apiKey: endpoint.apiKey });
      capabilities = probe.ok ? probe : null;
    }
    return {
      ok: spark.reachable,
      version: deps.version ?? null,
      host: { alias: host.alias, host: host.host, port: host.port },
      hosts: hostChoices(),
      reachable: spark.reachable,
      error: spark.error ?? null,
      engines: spark.engines,
      listening: spark.listening,
      endpoint: endpoint.ok
        ? { baseURL: endpoint.baseURL, model: endpoint.model, contextLength: endpoint.contextLength ?? null, via: endpoint.via ?? null }
        : null,
      endpointError: endpoint.ok ? null : endpoint.error ?? null,
      capabilities,
      agents: inspectAgents({ home }),
    };
  }

  async function memberStatus() {
    const [statusOp, caps, modelsOp] = await Promise.all([readOp("status"), readOp("capabilities"), readOp("models")]);
    const models = modelsOp?.models ?? [];
    const running = models.find((model) => model.running) ?? models[0] ?? null;
    let host = "gateway";
    try {
      host = new URL(gatewayConfig().baseURL).host;
    } catch {
      /* keep fallback */
    }
    return {
      ok: true,
      version: deps.version ?? null,
      host: { alias: "gateway", host },
      hosts: [{ alias: "gateway", host }],
      reachable: Boolean(modelsOp?.ok),
      endpoint: running
        ? {
            ok: true,
            baseURL: caps?.chatBaseURL ?? modelsOp?.chatBaseURL ?? "",
            model: running.servedModelName,
            contextLength: running.contextLength,
            port: running.port,
          }
        : { ok: false, error: statusOp?.error ?? "no engine reported" },
      capabilities: caps?.ok ? caps : null,
      agents: [],
      via: "gateway",
    };
  }

  async function usageViaSsh(alias) {
    const host = await pickHost(alias);
    if (!host) return { ok: false, error: "unknown host" };
    const res = await sshExec(host, "curl -s -m 6 http://127.0.0.1:8888/metrics | grep -vE '^#'", { timeoutMs: 20_000 });
    if (!res.ok) return { ok: false, error: res.stderr?.slice(0, 200) || "cannot read the engine metrics" };
    const counters = {};
    for (const line of String(res.stdout ?? "").split("\n")) {
      const [rawName, rawValue] = line.trim().split(/\s+/);
      if (!rawName || !rawValue) continue;
      const name = rawName.split("{")[0].replace("tensorfold:", "");
      const value = Number(rawValue);
      if (Number.isFinite(value)) counters[name] = value;
    }
    const prompt = counters.prompt_tokens_total ?? 0;
    const cachedTokens = counters.prompt_tokens_cached_total ?? 0;
    return {
      ok: true,
      engine: {
        promptTokens: Math.round(prompt),
        cachedPromptTokens: Math.round(cachedTokens),
        cacheHitRate: prompt ? Math.round((cachedTokens / prompt) * 10000) / 10000 : null,
        generationTokens: Math.round(counters.generation_tokens_total ?? 0),
        running: counters.requests_running ?? null,
        waiting: counters.requests_waiting ?? null,
        mtpDrafted: counters.mtp_drafted_total ?? null,
        mtpAccepted: counters.mtp_accepted_total ?? null,
        parked: Boolean(counters.engine_parked),
      },
      account: null,
    };
  }

  async function configureMemberDsh() {
    const config = gatewayConfig();
    const session = sessionInfo();
    if (!dshAutoConfigured(config, session)) return null;
    try {
      const caps = await readOp("capabilities");
      const baseURL = String(caps?.chatBaseURL ?? "").trim();
      const modelId = String(caps?.modelId ?? "").trim();
      if (!baseURL || !modelId) return { ok: false, error: caps?.error ?? "the gateway did not report a model" };
      const seen = inspectAgents({ home }).find((row) => row.agent === "dsh");
      const files = seen?.files?.length ? seen.files : agentPaths(home).dsh.slice(0, 1);
      const existing = files.map((file) => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "")).join("\n");
      if (existing.includes(baseURL) && dshHasValidAuth(existing)) return { ok: true, changed: false };
      const probe = await probeChatEndpoint(baseURL, { timeoutMs: 5000 });
      if (!probe.ok) return { ok: false, changed: false, error: `${probe.error} — nothing was written` };
      const out = writeAgents({
        baseURL,
        modelId,
        alias: modelId,
        context: caps?.contextLength ?? 262144,
        agents: ["dsh"],
        mode: "write",
        makeDefault: true,
        home,
      });
      const row = (out.results ?? []).find((result) => result.agent === "dsh");
      return { ok: row?.status === "written", changed: row?.status === "written", status: row?.status ?? "unknown", error: row?.error };
    } catch (error) {
      return { ok: false, error: error?.message ?? String(error) };
    }
  }

  function newJob(kind, meta) {
    const id = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const job = { id, kind, state: "running", startedAt: Date.now(), finishedAt: null, stages: [], result: null, error: null, ...meta };
    jobs.set(id, job);
    if (jobs.size > MAX_JOBS) {
      const oldest = [...jobs.values()].sort((a, b) => a.startedAt - b.startedAt)[0];
      jobs.delete(oldest.id);
    }
    return job;
  }

  async function runBench(input) {
    let baseURL = typeof input.baseURL === "string" ? input.baseURL.trim() : "";
    let model = typeof input.model === "string" ? input.model.trim() : "";
    let via = "explicit";
    if (!baseURL || !model) {
      const host = deps.resolveHost(input.host, cfg);
      const found = host ? await deps.discoverEndpoint({ host, config: cfg, prefer: model }) : { ok: false, error: "no host" };
      if (!found.ok) return { ok: false, error: found.error };
      baseURL = baseURL || found.baseURL;
      model = model || found.model;
      via = found.via ?? "discovered";
    }
    const contextTokens = Number.isInteger(input.contextTokens) && input.contextTokens > 0 ? input.contextTokens : cfg.benchContextTokens;
    const startedAt = Date.now();
    const out = await bench128k({
      baseURL,
      model,
      contextTokens,
      maxTokens: Number.isInteger(input.maxTokens) && input.maxTokens > 0 ? input.maxTokens : 400,
      concurrency: Number.isInteger(input.concurrency) && input.concurrency > 0 ? input.concurrency : 1,
    });
    const run = {
      at: startedAt,
      ms: Date.now() - startedAt,
      ok: Boolean(out.ok),
      baseURL,
      model,
      via,
      targetContextTokens: contextTokens,
      prefill: out.prefill ?? null,
      decode: out.decode ?? null,
      error: out.error ?? null,
    };
    return { ok: run.ok, run, history: appendHistory(home, run) };
  }

  async function startSwitch(input) {
    const host = await pickHost(input.host);
    const entry = (input.model ?? null) || null;
    const job = newJob("switch", { targetId: input.id ?? null, host: host?.alias ?? null });
    if (!host || !entry?.dir) {
      job.state = "failed";
      job.error = !host ? `unknown host "${input.host ?? cfg.defaultHost}"` : "the catalog did not find that model";
      job.finishedAt = Date.now();
      return job;
    }
    invalidate();
    void switchModel(
      { host, model: entry, timeoutMs: Number(input.timeoutMinutes) > 0 ? Number(input.timeoutMinutes) * 60_000 : 20 * 60_000 },
      { onStage: (stage) => job.stages.push({ ...stage, detail: trim(stage.detail, 400), at: Date.now() }) }
    )
      .then((result) => {
        job.state = result.ok ? "done" : "failed";
        job.result = result.ok ? { endpoint: result.endpoint } : null;
        job.error = result.error ?? null;
      })
      .catch((error) => {
        job.state = "failed";
        job.error = error?.message ?? String(error);
      })
      .finally(() => {
        job.finishedAt = Date.now();
      });
    return job;
  }

  async function startDeploy(input) {
    invalidate();
    const host = deps.resolveHost(input.host, cfg);
    const job = newJob("dep", { url: String(input.url ?? ""), host: host?.alias ?? null });
    if (!host) {
      job.state = "failed";
      job.error = `unknown host "${input.host ?? cfg.defaultHost}"`;
      job.finishedAt = Date.now();
      return job;
    }
    const minutes = Number(input.readyTimeoutMinutes);
    void deployFromGithub(
      {
        url: job.url,
        host,
        config: { ...cfg, readyTimeoutMs: Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 20 * 60_000 },
        kind: input.kind === "small" || input.kind === "llm" ? input.kind : null,
        stopFirst: input.stopFirst === true,
      },
      {
        onProgress: (stage) => {
          job.stages.push({ name: stage.name, ok: stage.ok, detail: trim(stage.detail, 400), at: Date.now() });
          logEvent(stage.ok ? "info" : "error", "deploy-stage", { stage: stage.name, ok: stage.ok, detail: trim(stage.detail, 300) });
        },
      }
    )
      .then((result) => {
        job.state = result.ok ? "done" : "failed";
        job.result = { slug: result.slug ?? null, planOnly: Boolean(result.planOnly), endpoint: result.endpoint ?? null, plan: result.plan ?? {} };
        job.error = result.error ?? null;
      })
      .catch((error) => {
        job.state = "failed";
        job.error = error?.message ?? String(error);
      })
      .finally(() => {
        job.finishedAt = Date.now();
      });
    return job;
  }

  async function startUpdate(input) {
    const host = await pickHost(input.host);
    const job = newJob("update", { host: host?.alias ?? null });
    if (!host || !input.model?.dir) {
      job.state = "failed";
      job.error = !host ? "unknown host" : "the catalog did not find that model";
      job.finishedAt = Date.now();
      return job;
    }
    void updateRecipe(
      { host, model: input.model, restart: Boolean(input.restart) },
      { onStage: (stage) => job.stages.push({ ...stage, detail: trim(stage.detail, 400), at: Date.now() }) }
    )
      .then((result) => {
        job.state = result.ok ? "done" : "failed";
        job.result = result;
        job.error = result.error ?? null;
      })
      .catch((error) => {
        job.state = "failed";
        job.error = error?.message ?? String(error);
      })
      .finally(() => {
        job.finishedAt = Date.now();
      });
    return job;
  }

  async function startDelete(input) {
    const host = await pickHost(input.host);
    const job = newJob("delete", { host: host?.alias ?? null });
    if (!host || !input.model?.dir) {
      job.state = "failed";
      job.error = !host ? "unknown host" : "the catalog did not find that model";
      job.finishedAt = Date.now();
      return job;
    }
    void deleteModel(host, input.model, { deleteWeights: Boolean(input.deleteWeights) })
      .then((result) => {
        job.state = result.ok ? "done" : "failed";
        job.result = result;
        job.error = result.error ?? null;
      })
      .catch((error) => {
        job.state = "failed";
        job.error = error?.message ?? String(error);
      })
      .finally(() => {
        job.finishedAt = Date.now();
      });
    return job;
  }

  return {
    cfg,
    deps,
    home,
    jobs,
    cached,
    invalidate,
    dashboardFor,
    hostChoices,
    pickHost,
    memberMode,
    todoGatewayCall,
    todoGatewayDownload,
    status,
    memberStatus,
    usageViaSsh,
    configureMemberDsh,
    runBench,
    startSwitch,
    startDeploy,
    startUpdate,
    startDelete,
    readHistory: () => readHistory(home),
    sendJson,
    body: readBody,
    trim,
  };
}
