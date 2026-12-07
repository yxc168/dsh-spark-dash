/**
 * JSON routes behind the management page.
 *
 * The page is a Client plugin and cannot touch ssh, docker or files; every piece
 * of state it renders comes from here. The routes reuse exactly the functions the
 * tools use, so the page and the conversation can never disagree.
 *
 * Long work is a job: `POST /deploy` returns an id immediately and the page polls
 * it, because a first start is minutes of weight loading and an HTTP handler that
 * sits on it would be dropped by any proxy in between.
 *
 * The paths deliberately avoid `/api/`: that prefix belongs to the harness's own
 * RPC connection and answers 401 to anything it does not recognise.
 *
 *   GET  /spark-dash/api/status?host=<alias>
 *   POST /spark-dash/api/agents       {action: dryRun|write|remove, ...}
 *   GET  /spark-dash/api/bench        history
 *   POST /spark-dash/api/bench        run a 128K measurement
 *   POST /spark-dash/api/deploy/plan  clone + sync, start nothing
 *   POST /spark-dash/api/deploy       start a deploy job
 *   GET  /spark-dash/api/deploy/status?id=…  job state
 *   GET  /spark-dash/api/models?host=<alias>       models already on the box
 *   POST /spark-dash/api/switch       {id} → start one, stopping what holds its port
 *   GET  /spark-dash/api/job?id=…     any job's state
 *   POST /spark-dash/api/capabilities  what the model itself accepts
 *   POST /spark-dash/api/delete/plan   what deleting a model would remove
 *   POST /spark-dash/api/delete       delete it (job)
 *   GET  /spark-dash/api/services     small services (OCR / ASR / embeddings)
 *   POST /spark-dash/api/services/action  start | stop | delete
 *   POST /spark-dash/api/update       pull upstream, re-sync (job)
 *   GET  /spark-dash/api/plugin       the plugin's own version and the channel's
 *   POST /spark-dash/api/plugin/apply install the channel's version over this one
 *   GET  /spark-dash/api/auth         who is signed in on this machine
 *   POST /spark-dash/api/auth         {action: login|register|logout|password}
 *   POST /spark-dash/api/admin        {op, args} account administration
 *   GET  /spark-dash/api/gateway      this machine's role: admin | member | unpaired
 *   POST /spark-dash/api/gateway/op        one read operation, through the gateway
 *   POST /spark-dash/api/gateway/admin     approve / reject / revoke / audit
 *   GET  /spark-dash/api/metrics      memory, disk, GPU, per-container size
 *   GET  /spark-dash/api/dashboard    the overview dashboard (sparkDash first)
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bench128k } from "./bench.js";
import { deployFromGithub } from "./deploy.js";
import { agentPaths, inspectAgents, writeAgents } from "./agents.js";
import { scanModels, switchModel } from "./catalog.js";
import { deleteModel, deletePlan, probeCapabilities, scanMetrics, scanServices, serviceAction } from "./manage.js";
import { updateRecipe } from "./update.js";
import { applyUpdate, checkUpdate, isInstalledCopy, isPluginCopy, newestBackup, readUpdateState, rollback } from "./update-channel.js";
import { adminApi, adminCall, changePassword, gatewayCall, gatewayConfig, login, logout, readOp, register, sessionInfo } from "./gateway.js";
import { getDashboard } from "./dashboard.js";
import { probeHost, readSshHosts, sshExec } from "./spark.js";

const MAX_JOBS = 8;
const MAX_HISTORY = 20;

/** Keep only what the page renders; a raw stage log can be megabytes. */
const trim = (text, max = 300) => String(text ?? "").slice(0, max);

function historyFile(home) {
  return path.join(home, ".dsh", "spark-dash", "bench-history.json");
}

function readHistory(home) {
  try {
    const parsed = JSON.parse(fs.readFileSync(historyFile(home), "utf8"));
    return Array.isArray(parsed?.runs) ? parsed.runs.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

function appendHistory(home, run) {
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


/**
 * A short-lived cache for the expensive scans (each one is an SSH round trip).
 *
 * The panel refreshes on every tab entry, and a scan takes seconds over the frp
 * tunnel, so a few seconds of reuse is what keeps the page responsive. Every
 * mutation clears it, so a switch or a delete is visible immediately instead of
 * hiding behind the TTL.
 *
 * @param {() => number} [now]
 */
export function createScanCache(now = Date.now) {
  const entries = new Map();
  const MAX_ENTRIES = 16;
  return {
    async cached(key, ttlMs, load) {
      const at = now();
      const hit = entries.get(key);
      if (hit && at - hit.at < ttlMs) return hit.value;
      const value = await load();
      entries.set(key, { at, value });
      if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
      return value;
    },
    invalidate(prefix) {
      for (const key of [...entries.keys()]) {
        if (!prefix || key.startsWith(prefix)) entries.delete(key);
      }
    },
    get size() {
      return entries.size;
    },
  };
}

/**
 * A one-slot cache for the overview dashboard: the panel polls it every 2 s and
 * every miss is an SSH round trip to the Spark, so a value inside its ttl is
 * reused and concurrent callers share one in-flight scrape instead of stacking
 * SSH executions. A failed load is never cached — the next poll retries.
 *
 * @param {() => number} [now]
 */
export function createDashboardCache(now = Date.now) {
  let state = { key: null, at: 0, value: null, inflight: null };
  return {
    /** @param {string} key @param {number} ttlMs @param {() => Promise<object>} load */
    async get(key, ttlMs, load) {
      if (state.key === key && state.value && now() - state.at < ttlMs) return state.value;
      if (state.key === key && state.inflight) return state.inflight;
      const inflight = (async () => {
        try {
          const value = await load();
          state = { key, at: now(), value, inflight: null };
          return value;
        } catch (error) {
          if (state.inflight === inflight) state = { key: null, at: 0, value: null, inflight: null };
          throw error;
        }
      })();
      state = { ...state, key, inflight };
      return inflight;
    },
  };
}

/**
 * @param {object} input
 * @param {object} input.cfg plugin config
 * @param {object} input.deps the same functions the tools call
 * @returns {(web: object) => (() => void)[]}  register(web) → disposers
 */
export function createPanelApi({ cfg, deps }) {
  const home = cfg.home || os.homedir();
  /** @type {Map<string, object>} */
  const jobs = new Map();
  /** Last host that answered, so an unreachable default costs one probe per minute. */
  let reachable = null;
  const { cached, invalidate } = createScanCache();

  /**
   * The overview polls every 2 s to match sparkDash's collection cadence, and
   * every refresh is an SSH round trip to the Spark. A short cache plus
   * in-flight de-duplication keeps at most one scrape running at a time, so
   * several open panels (or a fast poller) never stack SSH executions.
   */
  const dashCache = createDashboardCache();
  const dashboardFor = (host) =>
    dashCache.get(host.alias, 1500, async () => ({ ok: true, host: host.alias, ...(await getDashboard(host, cfg)) }));

  /**
   * The host a request means. An explicit alias wins; otherwise the configured
   * default is used only if it answers, and the first reachable alternative takes
   * over — the LAN alias is dead whenever this Mac is away from home, and a page
   * that silently scans the wrong host looks broken.
   */
  async function pickHost(alias) {
    const explicit = String(alias ?? "").trim();
    if (explicit) return deps.resolveHost(explicit, cfg);
    if (reachable && Date.now() - reachable.at < 60_000) {
      const cached = deps.resolveHost(reachable.alias, cfg);
      if (cached) return cached;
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

  const sendJson = (res, status, value) => {
    const body = JSON.stringify(value);
    res.writeHead(status, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
      "Cache-Control": "no-store",
    });
    res.end(body);
  };

  async function body(req) {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    if (chunks.length === 0) return {};
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      throw new Error("body must be JSON");
    }
  }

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

  function hostChoices() {
    return [...(cfg.hosts ?? []), ...readSshHosts({ home })].map((h) => ({
      alias: h.alias,
      host: h.host,
      port: h.port,
      description: h.description ?? null,
    }));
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

  function newJob(kind, meta) {
    const id = `${kind}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const job = {
      id,
      kind,
      state: "running",
      startedAt: Date.now(),
      finishedAt: null,
      stages: [],
      result: null,
      error: null,
      ...meta,
    };
    jobs.set(id, job);
    if (jobs.size > MAX_JOBS) {
      const oldest = [...jobs.values()].sort((a, b) => a.startedAt - b.startedAt)[0];
      jobs.delete(oldest.id);
    }
    return job;
  }

  /** Start one of the models the catalog found: stop what holds it, then launch. */
  async function startSwitch(input) {
    const host = await pickHost(input.host);
    const entry = (input.model ?? null) || null;
    const job = newJob("switch", { id: input.id ?? null, host: host?.alias ?? null });
    if (!host) {
      job.state = "failed";
      job.error = `unknown host "${input.host ?? cfg.defaultHost}"`;
      job.finishedAt = Date.now();
      return job;
    }
    if (!entry?.dir) {
      job.state = "failed";
      job.error = "the catalog did not find that model";
      job.finishedAt = Date.now();
      return job;
    }
    invalidate();
    void switchModel(
      { host, model: entry, timeoutMs: Number(input.timeoutMinutes) > 0 ? Number(input.timeoutMinutes) * 60_000 : 20 * 60_000 },
      {
        onStage: (stage) => job.stages.push({ ...stage, detail: trim(stage.detail, 400), at: Date.now() }),
      }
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
    const id = `dep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const host = deps.resolveHost(input.host, cfg);
    const job = {
      id,
      state: "running",
      url: String(input.url ?? ""),
      host: host?.alias ?? null,
      startedAt: Date.now(),
      finishedAt: null,
      stages: [],
      result: null,
      error: null,
    };
    jobs.set(id, job);
    // Oldest first out: the page only ever polls the newest few.
    if (jobs.size > MAX_JOBS) {
      const oldest = [...jobs.values()].sort((a, b) => a.startedAt - b.startedAt)[0];
      jobs.delete(oldest.id);
    }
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
        // Carried into the recipe's marker file, so the catalog keeps calling a
        // small model small after the sync.
        kind: input.kind === "small" || input.kind === "llm" ? input.kind : null,
      },
      {
        onProgress: (stage) => {
          job.stages.push({ name: stage.name, ok: stage.ok, detail: trim(stage.detail, 400), at: Date.now() });
        },
      }
    )
      .then((result) => {
        job.state = result.ok ? "done" : "failed";
        job.result = {
          slug: result.slug ?? null,
          planOnly: Boolean(result.planOnly),
          endpoint: result.endpoint ?? null,
          plan: result.plan ?? {},
        };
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

  /**
   * @param {object} web the `webServer` service
   * @returns {Array<() => void>} disposers
   */

  /**
   * A signed-in member has no SSH path to the Spark: every reading goes through the
   * authorisation gateway instead. The owner's machine (admin token) keeps the
   * direct path, which is faster and can also deploy and switch models.
   */
  const memberMode = () => !gatewayConfig().admin && Boolean(sessionInfo());

  /** A status document assembled from the gateway, shaped like the SSH one. */
  async function memberStatus() {
    const [statusOp, caps, modelsOp] = await Promise.all([readOp("status"), readOp("capabilities"), readOp("models")]);
    const models = modelsOp?.models ?? [];
    const running = models.find((model) => model.running) ?? models[0] ?? null;
    let host = "gateway";
    try {
      host = new URL(gatewayConfig().baseURL).host;
    } catch {
      /* keep the fallback label */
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
            // the chat API, so the Agent tab prefills something that actually answers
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

  /** Usage for the owner's machine without a session: read the engine counters directly. */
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
    const cached = counters.prompt_tokens_cached_total ?? 0;
    return {
      ok: true,
      engine: {
        promptTokens: Math.round(prompt),
        cachedPromptTokens: Math.round(cached),
        cacheHitRate: prompt ? Math.round((cached / prompt) * 10000) / 10000 : null,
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

  return function registerRoutes(web) {
    const disposers = [];
    const route = (path, handler) =>
      disposers.push(web.register({ kind: "exact", path, handler }));

    route("/spark-dash/api/status", async (req, res) => {
      try {
        if (memberMode()) return sendJson(res, 200, await memberStatus());
        const url = new URL(req.url ?? "/", "http://local");
        sendJson(res, 200, await status(url.searchParams.get("host") ?? undefined));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/agents", async (req, res) => {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const action = input.action === "write" || input.action === "remove" ? input.action : "dryRun";
        let baseURL = typeof input.baseURL === "string" ? input.baseURL.trim() : "";
        let modelId = typeof input.modelId === "string" ? input.modelId.trim() : "";
        if (action !== "dryRun" && (!baseURL || !modelId)) {
          // A member has no SSH path: the endpoint comes from the gateway.
          if (memberMode()) {
            const [discovered, models] = await Promise.all([readOp("capabilities"), readOp("models")]);
            baseURL = baseURL || discovered?.chatBaseURL || models?.chatBaseURL || "";
            modelId = modelId || discovered?.modelId || "";
            if (!baseURL) {
              return sendJson(res, 200, { ok: false, error: "the gateway did not report a chat API address; refusing to write a broken provider" });
            }
            if (!modelId) return sendJson(res, 200, { ok: false, error: "the gateway did not report a served model" });
          } else {
            const host = deps.resolveHost(input.host, cfg);
            const found = host ? await deps.discoverEndpoint({ host, config: cfg, prefer: modelId }) : { ok: false, error: "no host" };
            if (!found.ok) return sendJson(res, 200, { ok: false, error: found.error });
            baseURL = baseURL || found.baseURL;
            modelId = modelId || found.model;
          }
        }
        const agents = Array.isArray(input.agents) && input.agents.length > 0 ? input.agents : cfg.agents;
        const out = writeAgents({
          baseURL: baseURL || "http://127.0.0.1:1/v1",
          modelId: modelId || "unknown",
          alias: typeof input.alias === "string" ? input.alias : undefined,
          context: Number.isInteger(input.context) ? input.context : undefined,
          agents,
          mode: action === "remove" ? "remove" : "write",
          dryRun: action === "dryRun",
          home,
        });
        sendJson(res, 200, {
          ok: out.ok,
          action,
          baseURL: baseURL || null,
          modelId: modelId || null,
          results: out.results.map((row) => ({
            agent: row.agent,
            status: row.status,
            localEntries: row.localEntries ?? 0,
            residue: row.residue ?? 0,
            syntaxOk: row.syntaxOk !== false,
            syntax: row.syntax ?? null,
            reason: row.reason ?? null,
            error: row.error ?? null,
            files: row.files ?? [],
          })),
        });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/capabilities", async (req, res) => {
      if (memberMode()) return sendJson(res, 200, await readOp("capabilities"));
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        let baseURL = typeof input.baseURL === "string" ? input.baseURL.trim() : "";
        let modelId = typeof input.modelId === "string" ? input.modelId.trim() : "";
        if (!baseURL || !modelId) {
          const host = await pickHost(input.host);
          const found = host ? await deps.discoverEndpoint({ host, config: cfg, prefer: modelId }) : { ok: false, error: "no host" };
          if (!found.ok) return sendJson(res, 200, { ok: false, error: found.error });
          baseURL = baseURL || found.baseURL;
          modelId = modelId || found.model;
        }
        sendJson(res, 200, await probeCapabilities(baseURL, modelId));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/dashboard", async (req, res) => {
      if (memberMode()) return sendJson(res, 200, await readOp("dashboard"));
      try {
        const url = new URL(req.url ?? "/", "http://local");
        const host = await pickHost(url.searchParams.get("host") ?? undefined);
        if (!host) return sendJson(res, 200, { ok: false, error: "unknown host" });
        sendJson(res, 200, await dashboardFor(host));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/plugin", async (req, res) => {
      try {
        const info = await checkUpdate();
        const state = readUpdateState();
        // running: the version this process loaded; current: what is on disk now
        const running = deps.version ?? null;
        sendJson(res, 200, {
          ...info,
          running,
          // a workspace install has no profile but is still updatable
          installed: isPluginCopy(),
          backup: newestBackup()?.version ?? null,
          pendingRestart: Boolean(running && info.current && running !== info.current),
          autoUpdatedAt: state.lastAppliedAt ?? null,
          autoUpdatedTo: state.lastAppliedTo ?? null,
          autoError: state.lastError ?? null,
          autoCheckedAt: state.lastCheckAt ?? null,
        });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/plugin/rollback", async (req, res) => {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        sendJson(res, 200, rollback());
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/plugin/apply", async (req, res) => {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        sendJson(res, 200, await applyUpdate());
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/auth", async (req, res) => {
      try {
        if (req.method === "GET") {
          const session = sessionInfo();
          return sendJson(res, 200, {
            ok: Boolean(session),
            session: session ? { username: session.username, role: session.role, expiresAt: session.expiresAt } : null,
            config: gatewayConfig().baseURL,
          });
        }
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
        const input = await body(req);
        const action = String(input.action ?? "");
        if (action === "login") return sendJson(res, 200, await login(String(input.username ?? ""), String(input.password ?? "")));
        if (action === "register") return sendJson(res, 200, await register(String(input.invite ?? ""), String(input.username ?? ""), String(input.password ?? "")));
        if (action === "logout") return sendJson(res, 200, await logout());
        if (action === "password") return sendJson(res, 200, await changePassword(String(input.current ?? ""), String(input.next ?? "")));
        return sendJson(res, 400, { ok: false, error: `unknown action "${action}"` });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/admin", async (req, res) => {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const op = String(input.op ?? "");
        if (!["invites", "accounts", "sessions", "feedback"].includes(op)) {
          return sendJson(res, 400, { ok: false, error: `unknown admin operation "${op}"` });
        }
        sendJson(res, 200, await adminCall(op, input.args ?? {}));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/usage", async (req, res) => {
      try {
        if (sessionInfo()) return sendJson(res, 200, await readOp("usage"));
        const url = new URL(req.url ?? "/", "http://local");
        sendJson(res, 200, await usageViaSsh(url.searchParams.get("host") ?? undefined));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/gateway", async (req, res) => {
      try {
        const config = gatewayConfig();
        sendJson(res, 200, {
          ok: true,
          mode: config.mode,
          baseURL: config.baseURL,
        });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/gateway/op", async (req, res) => {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const op = String(input.op ?? "");
        if (!["status", "models", "capabilities", "metrics", "dashboard"].includes(op)) {
          return sendJson(res, 400, { ok: false, error: `unknown read operation "${op}"` });
        }
        sendJson(res, 200, await readOp(op, { body: input.body ?? {} }));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/gateway/admin", async (req, res) => {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const op = String(input.op ?? "");
        if (!["requests", "approve", "reject", "devices", "revoke", "audit"].includes(op)) {
          return sendJson(res, 400, { ok: false, error: `unknown admin operation "${op}"` });
        }
        if (!gatewayConfig().admin) {
          return sendJson(res, 200, { ok: false, error: "this machine is not the admin" });
        }
        const args = input.args ?? {};
        const out =
          op === "approve"
            ? await adminApi.approve(String(args.requestId ?? ""), Number(args.ttlDays) || undefined)
            : op === "reject"
              ? await adminApi.reject(String(args.requestId ?? ""))
              : op === "revoke"
                ? await adminApi.revoke(String(args.deviceId ?? ""))
                : op === "audit"
                  ? await adminApi.audit(Number(args.limit) || 50)
                  : await adminApi[op]();
        sendJson(res, 200, out);
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/metrics", async (req, res) => {
      if (memberMode()) return sendJson(res, 200, await readOp("metrics"));
      try {
        const url = new URL(req.url ?? "/", "http://local");
        const host = await pickHost(url.searchParams.get("host") ?? undefined);
        if (!host) return sendJson(res, 200, { ok: false, error: "unknown host" });
        sendJson(res, 200, { ...(await scanMetrics(host)), host: host.alias });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/feedback", async (req, res) => {
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const config = gatewayConfig();
        const session = sessionInfo();
        let agents = [];
        try {
          agents = inspectAgents({ home }).map((row) => ({
            agent: row.agent,
            configured: row.configured,
            providerPresent: row.providerPresent,
            files: row.files,
          }));
        } catch {
          agents = [];
        }
        // Everything below is diagnostic, and the gateway redacts anything that
        // looks like a credential before it is stored.
        // The actual file contents are what makes a report diagnosable: the last
        // attempt showed the write "succeeding" while the app listed nothing. Only
        // agent config files are read, capped, and the gateway redacts credentials.
        const configs = [];
        try {
          for (const [agent, files] of Object.entries(agentPaths(home))) {
            for (const file of files) {
              if (!fs.existsSync(file)) continue;
              let text = "";
              try {
                text = fs.readFileSync(file, "utf8");
              } catch {
                continue;
              }
              configs.push({ agent, file, excerpt: text.split("\n").slice(0, 120).join("\n").slice(0, 20000) });
            }
          }
        } catch {
          /* a missing file is not a report failure */
        }
        // Where a portable DSH keeps its configuration is not knowable in advance:
        // list the plausible roots so a single report answers "which file does the
        // app actually read?".
        const dshRoots = [];
        try {
          const roots = [path.join(home, ".dsh"), path.join(home, "Documents", "deepseek-harness"), path.join(home, "deepseek-harness")];
          let probe = process.cwd();
          for (let depth = 0; depth < 3 && probe; depth += 1) {
            roots.push(probe);
            const parent = path.dirname(probe);
            if (parent === probe) break;
            probe = parent;
          }
          for (const root of roots) {
            if (!fs.existsSync(root)) continue;
            const entries = [];
            const walk = (dir, depth) => {
              if (entries.length > 120 || depth > 3) return;
              let children = [];
              try {
                children = fs.readdirSync(dir, { withFileTypes: true });
              } catch {
                return;
              }
              for (const child of children) {
                if (child.name === "node_modules" || child.name.startsWith(".")) continue;
                const full = path.join(dir, child.name);
                if (child.isDirectory()) {
                  if (child.name === "profiles" || depth < 1) walk(full, depth + 1);
                  continue;
                }
                if (/^cordis.*\.ya?ml$/.test(child.name)) {
                  let size = 0;
                  let mtime = null;
                  try {
                    const stat = fs.statSync(full);
                    size = stat.size;
                    mtime = stat.mtime.toISOString();
                  } catch {
                    /* keep the name only */
                  }
                  entries.push({ file: full, size, mtime });
                }
              }
            };
            walk(root, 0);
            if (entries.length > 0) dshRoots.push({ root, entries });
          }
        } catch {
          /* diagnostics must never fail a report */
        }
        const report = {
          pluginVersion: deps.version ?? null,
          platform: process.platform,
          release: os.release(),
          mode: config.mode,
          gateway: config.baseURL,
          account: session?.username ?? null,
          role: session?.role ?? null,
          summary: String(input.summary ?? "").slice(0, 300),
          error: String(input.error ?? "").slice(0, 2000),
          userAgent: String(input.userAgent ?? "").slice(0, 300),
          agentResult: input.agentResult ?? null,
          pluginNote: input.pluginNote ?? null,
          pluginInfo: input.pluginInfo ?? null,
          agents,
          configs,
          dshRoots,
          home,
        };
        const sent = await gatewayCall("/v1/feedback", report, { admin: config.admin && !session });
        sendJson(res, 200, sent?.ok ? { ok: true, id: sent.id } : { ok: false, error: sent?.error ?? "the server rejected the report" });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/feedback/list", async (req, res) => {
      try {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能查看反馈" });
        sendJson(res, 200, await adminCall("feedback", {}));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/update", async (req, res) => {
      if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        invalidate();
        const job = await startUpdate(input);
        sendJson(res, 200, { ok: job.state === "running", job: { id: job.id, kind: job.kind, state: job.state, error: job.error } });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/delete/plan", async (req, res) => {
      if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const host = await pickHost(input.host);
        if (!host || !input.model?.dir) return sendJson(res, 200, { ok: false, error: "the catalog did not find that model" });
        const scan = await scanModels(host);
        const others = (scan.models ?? []).filter((m) => m.dir !== input.model.dir && m.hfCache).map((m) => m.hfCache);
        sendJson(res, 200, await deletePlan(host, input.model, { sharedWith: others }));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/delete", async (req, res) => {
      if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        invalidate();
        const job = await startDelete(input);
        sendJson(res, 200, { ok: job.state === "running", job: { id: job.id, kind: job.kind, state: job.state, error: job.error } });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/services", async (req, res) => {
      if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
      try {
        const url = new URL(req.url ?? "/", "http://local");
        const host = await pickHost(url.searchParams.get("host") ?? undefined);
        if (!host) return sendJson(res, 200, { ok: false, error: "unknown host", services: [] });
        const out = await cached(`services:${host.alias}`, 15_000, () => scanServices(host));
        sendJson(res, 200, { ok: out.ok, error: out.error, host: host.alias, services: out.services });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error), services: [] });
      }
    });

    route("/spark-dash/api/services/action", async (req, res) => {
      if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const host = await pickHost(input.host);
        if (!host) return sendJson(res, 200, { ok: false, error: "unknown host" });
        if (!["start", "stop", "delete"].includes(input.action)) return sendJson(res, 400, { ok: false, error: "action must be start, stop or delete" });
        const out = await serviceAction(host, input.service, input.action);
        invalidate();
        sendJson(res, 200, out);
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/bench", async (req, res) => {
      try {
        if (req.method === "GET") return sendJson(res, 200, { ok: true, history: readHistory(home) });
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
        sendJson(res, 200, await runBench(await body(req)));
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/deploy/plan", async (req, res) => {
      if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const host = await pickHost(input.host);
        if (!host) return sendJson(res, 200, { ok: false, error: "unknown host" });
        const out = await deployFromGithub({ url: String(input.url ?? ""), host, config: cfg, planOnly: true, kind: input.kind ?? null });
        sendJson(res, 200, {
          ok: out.ok,
          slug: out.slug ?? null,
          plan: out.plan ?? {},
          stages: (out.stages ?? []).map((stage) => ({ name: stage.name, ok: stage.ok, detail: trim(stage.detail, 300) })),
          error: out.error ?? null,
        });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/deploy", async (req, res) => {
      if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const job = await startDeploy(await body(req));
        invalidate();
        sendJson(res, 200, { ok: job.state === "running", job: { id: job.id, state: job.state, error: job.error } });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/models", async (req, res) => {
      try {
        if (memberMode()) {
          const out = await readOp("models");
          const models = (out.models ?? []).map((model) => ({ ...model, kind: model.kind ?? "llm" }));
          return sendJson(res, 200, { ...out, models, host: "gateway" });
        }
        const url = new URL(req.url ?? "/", "http://local");
        const host = await pickHost(url.searchParams.get("host") ?? undefined);
        if (!host) return sendJson(res, 200, { ok: false, error: "unknown host", models: [] });
        const out = await cached(`models:${host.alias}`, 10_000, () => scanModels(host));
        sendJson(res, 200, { ok: out.ok, error: out.error, host: host.alias, models: out.models });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error), models: [] });
      }
    });

    route("/spark-dash/api/switch", async (req, res) => {
      if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
      if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
      try {
        const input = await body(req);
        const job = await startSwitch(input);
        invalidate();
        sendJson(res, 200, { ok: job.state === "running", job: { id: job.id, kind: job.kind, state: job.state, error: job.error } });
      } catch (error) {
        sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
      }
    });

    route("/spark-dash/api/job", async (req, res) => {
      const url = new URL(req.url ?? "/", "http://local");
      const job = jobs.get(url.searchParams.get("id") ?? "");
      if (!job) return sendJson(res, 404, { ok: false, error: "unknown job" });
      sendJson(res, 200, { ok: true, job });
    });

    route("/spark-dash/api/deploy/status", async (req, res) => {
      const url = new URL(req.url ?? "/", "http://local");
      const id = url.searchParams.get("id") ?? "";
      const job = jobs.get(id);
      if (!job) return sendJson(res, 404, { ok: false, error: "unknown job" });
      sendJson(res, 200, { ok: true, job });
    });

    return disposers;
  };
}
