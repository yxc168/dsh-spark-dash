/**
 * dsh-spark-dash — manage a DGX Spark from DeepSeek Harness.
 *
 * Four tools, one story:
 *   spark_deploy        GitHub recipe link → a model running on the Spark
 *   spark_write_agents  that model → the agent configs on this Mac
 *   spark_bench_128k    how fast is it with a 128K prompt
 *   spark_status        what is running, what is wired, what is reachable
 *
 * The Spark is reached over SSH (`~/.dsh/dsh-ssh.json`), the model over its
 * OpenAI-compatible API, and the agent configs are edited in place on this Mac
 * with a backup each. No daemon, no extra service.
 */
import fs from "node:fs";
import os from "node:os";
import { bench128k, DEFAULT_CONTEXT_TOKENS } from "./lib/bench.js";
import { createPanelApi } from "./lib/panelApi.js";
import { gatewayConfig, sessionInfo } from "./lib/gateway.js";
import { registerTeamTools } from "./lib/teamTools.js";
import { scanModels, switchModel } from "./lib/catalog.js";
import { probeCapabilities, probeChatEndpoint } from "./lib/manage.js";
import { autoUpdateOnBoot } from "./lib/update-channel.js";
import { getDashboard } from "./lib/dashboard.js";
import { deployFromGithub } from "./lib/deploy.js";
import { createAiDeploy } from "./lib/aiDeploy.js";
import { AGENT_NAMES, inspectAgents, writeAgents } from "./lib/agents.js";
import { candidateEndpoints, probeHost, probeModels, publicFrpEndpoints, resolveHost, sshExec } from "./lib/spark.js";

export const name = "spark-dash";

/** Shown on the management page, so a stale in-memory module is visible. */
let pluginVersion = null;
try {
  pluginVersion = JSON.parse(fs.readFileSync(new URL("./package.json", import.meta.url), "utf8")).version ?? null;
} catch {
  pluginVersion = null;
}
export const inject = ["tools"];

const DEFAULTS = {
  defaultHost: "spark",
  deployRoot: "/home/yxc168/spark-deploy",
  proxy: "http://127.0.0.1:7897",
  agents: AGENT_NAMES,
  llmPorts: [8888, 8090],
  benchContextTokens: DEFAULT_CONTEXT_TOKENS,
};

const text = (value) => [{ type: "text", text: String(value) }];
/** Output schemas declare concrete types, so a missing reading is omitted, not null. */
const dropNulls = (object) => Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined));
const f1 = (value) => (typeof value === "number" && Number.isFinite(value) ? value.toFixed(1) : "—");

/** Container + endpoint picture of one Spark, in one round trip each. */
async function readSpark(host) {
  const [docker, ports] = await Promise.all([
    sshExec(host, "docker ps --format '{{.Names}}\\t{{.Image}}\\t{{.Status}}' 2>/dev/null | head -20", { timeoutMs: 25_000 }),
    sshExec(host, "ss -tlnp 2>/dev/null | awk '{print $4}' | grep -oE ':(8[0-9]{3}|[0-9]{4})$' | sort -u | head -20", {
      timeoutMs: 20_000,
    }),
  ]);
  const engines = docker.ok
    ? docker.stdout
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .map((line) => {
          const [containerName, image, ...rest] = line.split("\t");
          return { containerName, image, status: rest.join(" ") };
        })
    : [];
  return {
    reachable: docker.ok,
    error: docker.ok ? null : docker.stderr?.trim().slice(0, 200) || "ssh failed",
    engines,
    listening: ports.ok
      ? ports.stdout
          .split("\n")
          .map((line) => Number(String(line).replace(":", "")))
          .filter((port) => Number.isInteger(port))
      : [],
  };
}

/**
 * Find the model endpoint that answers: the plugin's own entries first, then
 * the conventional ports on the Spark's LAN address.
 */
/**
 * Which URL actually answers, and with which model.
 *
 * Candidates are probed *in parallel* with a short timeout: a dead LAN address
 * used to cost a full five seconds each, sequentially, which made opening the
 * panel take twelve seconds whenever the Mac was away from home. The answer is
 * cached briefly, because every tab asks for the status again.
 */
const endpointCache = new Map();
const ENDPOINT_TTL_MS = 60_000;

async function discoverEndpoint({ host, config, prefer }) {
  const cacheKey = `${host?.alias ?? host?.host}:${prefer ?? ""}`;
  const hit = endpointCache.get(cacheKey);
  if (hit && Date.now() - hit.at < ENDPOINT_TTL_MS) return hit.value;

  const isLan = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(String(host?.host ?? ""));
  const lan = candidateEndpoints({ ...host, lanIp: host?.lanIp ?? host?.host }, config);
  // Reading the box's frp mapping needs one SSH call; everything else is HTTP.
  const frp = await publicFrpEndpoints(host, config.llmPorts ?? [8888]).catch(() => []);
  const ordered = isLan ? [...lan, ...frp] : [...frp, ...lan];
  const candidates = [];
  for (const endpoint of ordered) {
    if (!endpoint?.baseURL) continue;
    if (candidates.some((c) => c.baseURL === endpoint.baseURL)) continue;
    candidates.push(endpoint);
  }

  // First answer wins: waiting for every candidate would mean waiting out the
  // slowest dead address even though a good endpoint replied in 300 ms.
  const winner = await new Promise((resolve) => {
    let remaining = candidates.length;
    let settled = false;
    const settle = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    if (remaining === 0) return settle(null);
    for (const endpoint of candidates) {
      probeModels(endpoint.baseURL, { apiKey: endpoint.apiKey, timeoutMs: 2500 })
        .then((probe) => {
          if (probe.ok && probe.models.length > 0) return settle({ endpoint, probe });
          if (--remaining === 0) settle(null);
        })
        .catch(() => {
          if (--remaining === 0) settle(null);
        });
    }
  });
  if (winner) {
    const { endpoint, probe } = winner;
    const model = prefer && probe.models.some((m) => m.id === prefer) ? prefer : probe.models[0].id;
    const value = {
      ok: true,
      baseURL: endpoint.baseURL,
      model,
      contextLength: probe.models.find((m) => m.id === model)?.contextLength ?? null,
      models: probe.models.map((m) => m.id),
      via: endpoint.label ?? "lan",
    };
    endpointCache.set(cacheKey, { at: Date.now(), value });
    return value;
  }
  return { ok: false, error: `no model endpoint answered (tried ${candidates.map((e) => e.baseURL).join(", ") || "none"})` };
}

function settings(config) {
  return { ...DEFAULTS, ...(config ?? {}) };
}

export function apply(ctx, config = {}) {
  const cfg = settings(config);

  // Stay current without asking: the colleagues never open the panel just to
  // update, so every Host start checks our channel and stages a newer version.
  // It never restarts anything; the new code is picked up on the next start, and
  // a failure backs off for an hour instead of retrying on every launch.
  if (cfg.autoUpdate !== false) {
    const timer = setTimeout(() => {
      void autoUpdateOnBoot().catch(() => {});
    }, 8000);
    if (typeof timer.unref === "function") timer.unref();
  }

  // ── spark_status ──────────────────────────────────────────────────────────
  ctx.tools.register({
    name: "spark_status",
    description:
      "Report the state of the DGX Spark: which engine containers run on it, which OpenAI-compatible endpoints answer and with which model id, and which local AI agents (dsh, zcode, hermes, mimo) already point at a Spark model. Call this before deploying or benchmarking, and after writing agent configs.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        host: { type: "string", description: "SSH alias from ~/.dsh/dsh-ssh.json. Omit for the configured default host." },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          host: { type: "string" },
          reachable: { type: "boolean" },
          engines: { type: "array", items: { type: "object", properties: { containerName: { type: "string" }, image: { type: "string" }, status: { type: "string" } } } },
          listening: { type: "array", items: { type: "integer" } },
          endpoint: { type: "object", properties: { baseURL: { type: "string" }, model: { type: "string" }, contextLength: { type: "integer" } } },
          agents: {
            type: "array",
            items: {
              type: "object",
              properties: {
                agent: { type: "string" },
                configured: { type: "boolean" },
                providerPresent: { type: "boolean" },
                models: { type: "array", items: { type: "string" } },
                localEndpoints: {
                  type: "array",
                  items: { type: "object", properties: { baseURL: { type: "string" }, provider: { type: "string" } } },
                },
              },
            },
          },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        if (!value.reachable) return text(`Spark ${value.host} is unreachable: ${value.error ?? "ssh failed"}`);
        const lines = [`Spark ${value.host} — ${value.engines.length} container(s)`];
        for (const engine of value.engines) lines.push(`  ${engine.containerName}  ${engine.image}  ${engine.status}`);
        if (value.endpoint?.baseURL) {
          lines.push(`Endpoint ${value.endpoint.baseURL} → ${value.endpoint.model ?? "?"}${value.endpoint.contextLength ? ` (${value.endpoint.contextLength} ctx)` : ""}`);
        } else {
          lines.push("No model endpoint is answering.");
        }
        const rows = (value.agents ?? []).filter((a) => a.configured);
        if (rows.length === 0) {
          lines.push("No AI agent config found on this Mac.");
        } else {
          lines.push("Agents on this Mac:");
          for (const row of rows) {
            const endpoints = row.localEndpoints ?? [];
            if (endpoints.length === 0) {
              lines.push(`  ${row.agent.padEnd(7)} no local endpoint configured`);
              continue;
            }
            for (const endpoint of endpoints) {
              const ours = row.providerPresent && row.models.length > 0 ? ` [ours: ${row.models.join("/")}]` : "";
              lines.push(`  ${row.agent.padEnd(7)} ${endpoint.provider} → ${endpoint.baseURL}${ours}`);
            }
          }
        }
        return text(lines.join("\n"));
      },
    },
    timeoutMs: 60_000,
    async execute(args) {
      const host = resolveHost(args?.host, cfg);
      if (!host) return { ok: false, host: String(args?.host ?? cfg.defaultHost ?? ""), reachable: false, engines: [], listening: [], endpoint: null, agents: [], error: "no such SSH host; check ~/.dsh/dsh-ssh.json" };
      const spark = await readSpark(host);
      const endpoint = spark.reachable ? await discoverEndpoint({ host, config: cfg }) : { ok: false };
      return {
        ok: spark.reachable,
        host: host.alias,
        reachable: spark.reachable,
        engines: spark.engines,
        listening: spark.listening,
        endpoint: endpoint.ok
          ? { baseURL: endpoint.baseURL, model: endpoint.model, ...(endpoint.contextLength ? { contextLength: endpoint.contextLength } : {}) }
          : {},
        agents: inspectAgents({ home: cfg.home || os.homedir() }),
        error: spark.error ?? "",
      };
    },
  });

  // ── spark_deploy ──────────────────────────────────────────────────────────
  ctx.tools.register({
    name: "spark_deploy",
    description:
      "Deploy a model onto the DGX Spark from a GitHub deployment-recipe link. Clones the recipe on this Mac (the Spark cannot reach GitHub), syncs it to the Spark, runs its start.sh, then waits for the engine to answer /v1/models and sends one real completion. Takes minutes: the first start may download tens of GB of weights.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["url"],
      properties: {
        url: { type: "string", description: "https://github.com/<owner>/<repo> — the recipe repository." },
        host: { type: "string", description: "SSH alias. Omit for the configured default host." },
        readyTimeoutMinutes: { type: "integer", description: "How long to wait for the engine to answer. Defaults to 20." },
        planOnly: {
          type: "boolean",
          description: "Clone the recipe and sync it to the Spark, then stop before starting anything. Use it to see the model, image and port a deploy would use without interrupting the engine that is already running.",
        },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          planOnly: { type: "boolean" },
          slug: { type: "string" },
          endpoint: { type: "object", properties: { baseURL: { type: "string" }, model: { type: "string" }, port: { type: "integer" } } },
          plan: { type: "object" },
          stages: { type: "array", items: { type: "object", properties: { name: { type: "string" }, ok: { type: "boolean" }, detail: { type: "string" } } } },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        const headline = value.planOnly ? "Recipe ready to deploy (nothing started)" : value.ok ? "Deployed" : "Deploy failed";
        const lines = [`${headline}: ${value.slug ?? ""}`];
        for (const stage of value.stages ?? []) lines.push(`  ${stage.ok ? "ok  " : "FAIL"} ${stage.name}: ${stage.detail.slice(0, 200)}`);
        if (value.endpoint?.baseURL) lines.push(`Endpoint: ${value.endpoint.baseURL} (model ${value.endpoint.model ?? "unknown"})`);
        if (value.error) lines.push(`Error: ${value.error}`);
        return text(lines.join("\n"));
      },
    },
    timeoutMs: 2_400_000,
    async execute(args, exec) {
      const host = resolveHost(args?.host, cfg);
      if (!host) return { ok: false, slug: null, endpoint: null, plan: {}, stages: [], error: "no such SSH host" };
      const minutes = Number(args?.readyTimeoutMinutes);
      const result = await deployFromGithub(
        {
          url: String(args?.url ?? "").trim(),
          host,
          config: { ...cfg, readyTimeoutMs: Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 20 * 60_000 },
          planOnly: Boolean(args?.planOnly),
        },
        { signal: exec?.signal }
      );
      return {
        ok: Boolean(result.ok),
        planOnly: Boolean(result.planOnly),
        slug: result.slug ?? "",
        endpoint: result.endpoint
          ? {
              baseURL: result.endpoint.baseURL,
              ...(result.endpoint.model ? { model: result.endpoint.model } : {}),
              ...(result.endpoint.port ? { port: result.endpoint.port } : {}),
            }
          : {},
        plan: result.plan ?? {},
        stages: result.stages ?? [],
        error: result.error ?? "",
      };
    },
  });

  // ── spark_dashboard ───────────────────────────────────────────────────────
  ctx.tools.register({
    name: "spark_dashboard",
    description:
      "Read the Spark's live dashboard: GPU usage, temperature and power draw, CPU, unified memory with its OOM risk, storage, and the serving numbers (live decode tokens/s, prefill rate, slots in use, queue depth, TTFT, cumulative tokens). Reads sparkDash's own snapshot over SSH when it is running, and the engine counters directly when it is not.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        host: { type: "string", description: "SSH alias. Omit for the configured default host." },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          source: { type: "string" },
          gpu: { type: "object", properties: { usagePct: { type: "number" }, temperatureC: { type: "number" }, powerW: { type: "number" }, systemPowerW: { type: "number" }, throttle: { type: "string" } } },
          memory: { type: "object", properties: { usedMb: { type: "number" }, totalMb: { type: "number" }, percentage: { type: "number" }, oomRisk: { type: "string" } } },
          storage: { type: "array", items: { type: "object", properties: { label: { type: "string" }, usedGb: { type: "number" }, totalGb: { type: "number" }, percentage: { type: "number" } } } },
          llm: {
            type: "object",
            properties: {
              modelId: { type: "string" },
              contextLength: { type: "integer" },
              generationTps: { type: "number" },
              perStreamTps: { type: "number" },
              slotsActive: { type: "integer" },
              slotsTotal: { type: "integer" },
              requestsRunning: { type: "integer" },
              ttftP95Seconds: { type: "number" },
            },
          },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        if (!value.ok) return text(`Dashboard unavailable: ${value.error ?? "unknown error"}`);
        const gpu = value.gpu ?? {};
        const mem = value.memory ?? {};
        const llm = value.llm ?? {};
        const disk = (value.storage ?? [])[0] ?? {};
        // Idle engines publish 0 as the live rate; the single-stream ceiling is a
        // different number and must be labelled as one, not shown as "current".
        const rate = llm.decodeActive
          ? `${llm.generationTps ?? "—"} tok/s (decoding)`
          : `${llm.perStreamTps ?? llm.generationTps ?? "—"} tok/s (single-stream ceiling, idle)`;
        return text(
          [
            `Spark dashboard (${value.source === "sparkdash" ? "sparkDash snapshot" : "engine counters"})`,
            `  GPU      ${gpu.usagePct ?? "—"} % · ${gpu.temperatureC ?? "—"} °C · ${gpu.powerW ?? "—"} W${gpu.systemPowerW ? ` (system ${gpu.systemPowerW} W)` : ""}${gpu.throttle ? ` · throttled: ${gpu.throttle}` : ""}`,
            `  memory   ${mem.usedMb ? Math.round(mem.usedMb / 1024) : "—"} / ${mem.totalMb ? Math.round(mem.totalMb / 1024) : "—"} GB (${mem.percentage ?? "—"} %)${mem.oomRisk ? ` · OOM risk ${mem.oomRisk}` : ""}`,
            `  disk     ${disk.usedGb ?? "—"} / ${disk.totalGb ?? "—"} GB (${disk.percentage ?? "—"} %)`,
            `  serving  ${llm.modelId ?? "—"} · ${rate} · slots ${llm.slotsActive ?? "—"}/${llm.slotsTotal ?? "—"} · queue ${llm.requestsRunning ?? "—"}`,
            `  context  ${llm.contextLength ? `${llm.contextLength} tokens` : "—"}${llm.ttftP95Seconds ? ` · TTFT p95 ${llm.ttftP95Seconds}s` : ""}`,
          ].join("\n")
        );
      },
    },
    timeoutMs: 90_000,
    async execute(args) {
      const host = resolveHost(args?.host, cfg);
      if (!host) return { ok: false, source: "", gpu: {}, memory: {}, storage: [], llm: {}, error: "no such SSH host" };
      const snap = await getDashboard(host, cfg);
      const clean = (object) => Object.fromEntries(Object.entries(object ?? {}).filter(([, v]) => v !== null && v !== undefined && typeof v !== "object"));
      return {
        ok: true,
        source: snap.source ?? "",
        gpu: clean(snap.gpu),
        memory: clean(snap.memory),
        storage: (snap.storage ?? []).filter((d) => d?.label).map((d) => clean(d)),
        llm: clean(snap.llm),
        error: snap.fallbackError ?? "",
      };
    },
  });

  // ── spark_models ──────────────────────────────────────────────────────────
  ctx.tools.register({
    name: "spark_models",
    description:
      "List the models that are already on the Spark and can start right now — the recipe directory, its served model id, port and context, whether its image and weights are present, and whether it is the one currently serving. Pass switchTo to start one of them: the model holding its port is stopped first, then the recipe is launched and waited on.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        host: { type: "string", description: "SSH alias. Omit for the configured default host." },
        switchTo: {
          type: "string",
          description: "Served model id (for example Qwen4-35B-FP8) or the recipe directory to start. Omit to only list.",
        },
        timeoutMinutes: { type: "integer", description: "How long to wait for the switched-to engine to answer. Defaults to 20." },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          host: { type: "string" },
          models: {
            type: "array",
            items: {
              type: "object",
              properties: {
                id: { type: "string" },
                servedModelName: { type: "string" },
                dir: { type: "string" },
                port: { type: "integer" },
                contextLength: { type: "integer" },
                containerName: { type: "string" },
                image: { type: "string" },
                weightsSize: { type: "string" },
                ready: { type: "boolean" },
                running: { type: "boolean" },
                blocker: { type: "string" },
              },
            },
          },
          switched: { type: "boolean" },
          endpoint: { type: "object", properties: { baseURL: { type: "string" }, model: { type: "string" }, port: { type: "integer" } } },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        if (!value.models?.length) return text(`No model recipe found on ${value.host ?? "the Spark"}${value.error ? ` — ${value.error}` : ""}`);
        const lines = [`Models on ${value.host} (${value.models.filter((m) => m.ready).length} ready)`];
        for (const model of value.models) {
          const state = model.running ? "RUNNING" : model.ready ? "ready  " : "blocked";
          const detail = model.running || model.ready
            ? `${model.servedModelName ?? "?"} · :${model.port ?? "?"} · ${model.contextLength ? `${Math.round(model.contextLength / 1024)}K` : "?"} ctx · ${model.weightsSize ?? "?"}`
            : `${model.servedModelName ?? "?"} — ${model.blocker ?? "not ready"}`;
          lines.push(`  ${state} ${detail}`);
        }
        if (value.switched) {
          lines.push(`Switched to ${value.endpoint?.model ?? "?"} at ${value.endpoint?.baseURL ?? "?"}`);
        } else if (value.error) {
          lines.push(`Switch failed: ${value.error}`);
        }
        return text(lines.join("\n"));
      },
    },
    timeoutMs: 1_500_000,
    async execute(args) {
      const host = resolveHost(args?.host, cfg);
      if (!host) return { ok: false, host: String(args?.host ?? cfg.defaultHost ?? ""), models: [], switched: false, endpoint: {}, error: "no such SSH host" };
      const scan = await scanModels(host);
      const shape = (model) => ({
        id: model.id,
        servedModelName: model.servedModelName ?? "",
        dir: model.dir,
        ...(model.port ? { port: model.port } : {}),
        ...(model.contextLength ? { contextLength: model.contextLength } : {}),
        containerName: model.containerName ?? "",
        image: model.image ?? "",
        weightsSize: model.weightsSize ?? "",
        ready: Boolean(model.ready),
        running: Boolean(model.running),
        ...(model.blocker ? { blocker: model.blocker } : {}),
      });
      const models = (scan.models ?? []).map(shape);
      if (!scan.ok) return { ok: false, host: host.alias, models: [], switched: false, endpoint: {}, error: scan.error ?? "scan failed" };
      const wanted = String(args?.switchTo ?? "").trim();
      if (!wanted) return { ok: true, host: host.alias, models, switched: false, endpoint: {} };

      const target = (scan.models ?? []).find(
        (model) => model.servedModelName === wanted || model.id === wanted || model.dir === wanted || (model.containerName && model.containerName === wanted)
      );
      if (!target) return { ok: true, host: host.alias, models, switched: false, endpoint: {}, error: `no model matches "${wanted}"` };
      if (!target.ready) return { ok: true, host: host.alias, models, switched: false, endpoint: {}, error: target.blocker ?? "not ready" };
      if (target.running) {
        return { ok: true, host: host.alias, models, switched: true, endpoint: { baseURL: `http://${host.host}:${target.port}/v1`, model: target.servedModelName ?? "", ...(target.port ? { port: target.port } : {}) } };
      }
      const minutes = Number(args?.timeoutMinutes);
      const result = await switchModel({
        host,
        model: target,
        timeoutMs: Number.isFinite(minutes) && minutes > 0 ? minutes * 60_000 : 20 * 60_000,
      });
      return {
        ok: Boolean(result.ok),
        host: host.alias,
        models,
        switched: Boolean(result.ok),
        endpoint: result.ok
          ? { baseURL: result.endpoint.baseURL, model: result.endpoint.model ?? "", ...(result.endpoint.port ? { port: result.endpoint.port } : {}) }
          : {},
        error: result.error ?? "",
      };
    },
  });

  // ── spark_write_agents ────────────────────────────────────────────────────
  ctx.tools.register({
    name: "spark_write_agents",
    description:
      "Point the local AI agents (dsh, zcode, hermes, mimo) at a Spark model by replacing their local provider entry. Each editing agent keeps exactly one entry for the Spark: old ones are removed, every touched file is backed up, and the result is audited for leftovers and syntax. Use dryRun to see the current state without writing.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        baseURL: { type: "string", description: "OpenAI-compatible base URL, e.g. http://192.168.31.150:8888/v1. Omit to use the endpoint that answers." },
        modelId: { type: "string", description: "The engine's served model id. Omit to take the one the endpoint reports." },
        alias: { type: "string", description: "Display name inside the agents. Defaults to the model id." },
        context: { type: "integer", description: "Context window to declare, in tokens. Defaults to 262144." },
        agents: { type: "array", items: { type: "string", enum: ["dsh", "zcode", "hermes", "mimo"] }, description: "Which agents to write. Defaults to all four." },
        mode: { type: "string", enum: ["write", "remove"], description: "remove drops the Spark entries this plugin-style writer added." },
        dryRun: { type: "boolean", description: "Report the current state without touching any file." },
        host: { type: "string", description: "SSH alias used only when the endpoint has to be discovered." },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          baseURL: { type: "string" },
          modelId: { type: "string" },
          modalities: {
            type: "object",
            properties: { text: { type: "boolean" }, image: { type: "boolean" }, video: { type: "boolean" }, audio: { type: "boolean" }, pdf: { type: "boolean" } },
          },
          results: {
            type: "array",
            items: {
              type: "object",
              properties: {
                agent: { type: "string" },
                status: { type: "string" },
                localEntries: { type: "integer" },
                residue: { type: "integer" },
                syntaxOk: { type: "boolean" },
                reason: { type: "string" },
                error: { type: "string" },
              },
            },
          },
        },
      },
      render: (_args, value) => {
        const target = [value.baseURL, value.modelId].filter(Boolean).join(" · ");
        const lines = [`${value.ok ? "ok" : "FAILED"}${target ? ` · ${target}` : " · (current state only)"}`];
        const caps = value.modalities;
        if (caps) {
          const on = ["image", "video", "audio", "pdf"].filter((k) => caps[k]);
          lines.push(`  capabilities (from the engine): ${on.length ? on.join(", ") : "text only"}`);
        }
        for (const row of value.results ?? []) {
          lines.push(`  ${row.agent}: ${row.status}${row.reason ? ` (${row.reason})` : ""}${row.error ? ` — ${row.error}` : ""} · entries ${row.localEntries} · residue ${row.residue}`);
        }
        return text(lines.join("\n"));
      },
    },
    timeoutMs: 120_000,
    async execute(args) {
      const home = cfg.home || os.homedir();
      let baseURL = args?.baseURL;
      let modelId = args?.modelId;
      if (!args?.dryRun && (!baseURL || !modelId)) {
        const host = resolveHost(args?.host, cfg);
        if (!host) return { ok: false, baseURL: baseURL ?? "", modelId: modelId ?? "", results: [{ agent: "-", status: "error", localEntries: 0, residue: 0, syntaxOk: false, error: "no host to discover the endpoint from" }] };
        const found = await discoverEndpoint({ host, config: cfg, prefer: modelId });
        if (!found.ok) return { ok: false, baseURL: baseURL ?? "", modelId: modelId ?? "", results: [{ agent: "-", status: "error", localEntries: 0, residue: 0, syntaxOk: false, error: found.error }] };
        baseURL = baseURL || found.baseURL;
        modelId = modelId || found.model;
      }
      // Never write a provider pointing at an address this machine cannot open:
      // it looks configured and fails at the first message. Refuse instead.
      if (!args?.dryRun && args?.mode !== "remove") {
        const probe = await probeChatEndpoint(baseURL);
        if (!probe.ok) {
          return {
            ok: false,
            baseURL: baseURL ?? "",
            modelId: modelId ?? "",
            modalities: null,
            results: [
              { agent: "-", status: "error", localEntries: 0, residue: 0, syntaxOk: false, error: `${probe.error} — nothing was written` },
            ],
          };
        }
      }
      const agents = Array.isArray(args?.agents) && args.agents.length > 0 ? args.agents : cfg.agents;
      // The agents declare what the model accepts, read from the engine itself.
      const caps = await probeCapabilities(baseURL || "http://127.0.0.1:1/v1", modelId || "unknown");
      const out = writeAgents({
        modalities: caps.ok ? caps.modalities : undefined,
        baseURL: baseURL || "http://127.0.0.1:1/v1",
        modelId: modelId || "unknown",
        alias: args?.alias,
        context: args?.context,
        agents,
        mode: args?.mode === "remove" ? "remove" : "write",
        dryRun: Boolean(args?.dryRun),
        home,
      });
      return {
        ok: out.ok,
        baseURL: baseURL ?? "",
        modelId: modelId ?? "",
        modalities: caps.ok ? caps.modalities : null,
        results: out.results.map((row) => ({
          agent: row.agent,
          status: row.status,
          localEntries: row.localEntries ?? 0,
          residue: row.residue ?? 0,
          syntaxOk: row.syntaxOk !== false,
          ...(row.reason ? { reason: row.reason } : {}),
          ...(row.error ? { error: row.error } : {}),
        })),
      };
    },
  });

  // ── team collaboration tools (REQ-016) ────────────────────────────────────
  registerTeamTools(ctx);

  // Silent AI deploy (REQ-038): the Host owns the Session registry, so it can
  // create a background Session without the browser. Kept in its own injection
  // so a profile without agents (headless template) simply reports it inactive.
  let aiDeploy = null;
  ctx.inject(["agents", "workspaceRegistry", "permissionPresets", "agentPresets", "sessionTitle"], (hostCtx) => {
    aiDeploy = createAiDeploy(hostCtx, { cwd: cfg.aiDeployCwd || process.cwd() });
    return () => {
      aiDeploy = null;
    };
  });

  // ── management page routes ────────────────────────────────────────────────
  // The page is a Client plugin: it renders in the browser and asks these routes
  // for everything. Registered through `ctx.inject` so a profile without a web
  // server simply has no page instead of a plugin that fails to load.
  ctx.inject(["webServer"], (webCtx) => {
    const register = createPanelApi({
      cfg,
      // The menu guard decides whether this machine is the owner's; it needs the
      // real gateway state, so pass it rather than letting the guard guess.
      deps: { resolveHost, probeHost, readSpark, discoverEndpoint, version: pluginVersion, gatewayConfig, sessionInfo, aiDeploy: () => aiDeploy },
    });
    const disposers = register(webCtx.webServer);
    return () => {
      for (const dispose of disposers) dispose();
    };
  });

  // ── spark_bench_128k ──────────────────────────────────────────────────────
  ctx.tools.register({
    name: "spark_bench_128k",
    description:
      "Benchmark a Spark model at 128K context: prefill throughput (prompt tokens per second to first token) and decode throughput (generated tokens per second after the first token), each measured on a fresh 128K prompt so a prefix cache cannot flatter the result.",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: {
        baseURL: { type: "string", description: "OpenAI-compatible base URL. Omit to use the endpoint that answers." },
        model: { type: "string", description: "Served model id. Omit to use the one the endpoint reports." },
        contextTokens: { type: "integer", description: "Prompt size to measure at. Defaults to 131072 (128K)." },
        maxTokens: { type: "integer", description: "Reply budget for the decode pass. Defaults to 400." },
        concurrency: { type: "integer", description: "Parallel streams for the decode pass, 1-4. Defaults to 1." },
        host: { type: "string", description: "SSH alias used only when the endpoint has to be discovered." },
      },
    },
    output: {
      schema: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
          endpoint: { type: "string" },
          model: { type: "string" },
          targetContextTokens: { type: "integer" },
          prefill: { type: "object", properties: { promptTokens: { type: "integer" }, ttftMs: { type: "number" }, tokensPerSecond: { type: "number" } } },
          decode: { type: "object", properties: { concurrency: { type: "integer" }, ttftMs: { type: "number" }, tokensPerSecond: { type: "number" } } },
          error: { type: "string" },
        },
      },
      render: (_args, value) => {
        const label = value.targetContextTokens ? `${Math.round(value.targetContextTokens / 1024)}K benchmark` : "Benchmark";
        if (!value.ok) return text(`${label} failed on ${value.endpoint ?? "?"} · ${value.error ?? "unknown error"}`);
        return text(
          [
            `${label} · ${value.model} @ ${value.endpoint}`,
            `  prefill ${f1(value.prefill?.tokensPerSecond)} tok/s (${value.prefill?.promptTokens ?? "?"} prompt tokens of ${value.targetContextTokens ?? "?"} requested, TTFT ${f1((value.prefill?.ttftMs ?? 0) / 1000)}s)`,
            `  decode  ${f1(value.decode?.tokensPerSecond)} tok/s (concurrency ${value.decode?.concurrency ?? 1})`,
          ].join("\n")
        );
      },
    },
    timeoutMs: 1_800_000,
    async execute(args, exec) {
      let baseURL = args?.baseURL;
      let model = args?.model;
      if (!baseURL || !model) {
        const host = resolveHost(args?.host, cfg);
        const found = host ? await discoverEndpoint({ host, config: cfg, prefer: model }) : { ok: false, error: "no SSH host" };
        if (!found.ok) return { ok: false, endpoint: baseURL ?? "", model: model ?? "", targetContextTokens: 0, prefill: {}, decode: {}, error: found.error };
        baseURL = baseURL || found.baseURL;
        model = model || found.model;
      }
      const contextTokens = Number.isInteger(args?.contextTokens) && args.contextTokens > 0 ? args.contextTokens : cfg.benchContextTokens;
      const out = await bench128k({
        baseURL,
        model,
        contextTokens,
        maxTokens: Number.isInteger(args?.maxTokens) && args.maxTokens > 0 ? args.maxTokens : 400,
        concurrency: Number.isInteger(args?.concurrency) && args.concurrency > 0 ? args.concurrency : 1,
        signal: exec?.signal,
      });
      return {
        ok: Boolean(out.ok),
        endpoint: out.endpoint ?? baseURL,
        model: out.model ?? model,
        targetContextTokens: out.targetContextTokens ?? contextTokens,
        prefill: dropNulls(out.prefill ?? {}),
        decode: dropNulls(out.decode ?? {}),
        error: out.error ?? "",
      };
    },
  });

}
