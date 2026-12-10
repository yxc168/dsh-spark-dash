/**
 * Spark host, overview aggregate, agents, models, services, deploy, bench, metrics, and job routes (REQ-011).
 */
import { writeAgents } from "../agents.js";
import { scanModels } from "../catalog.js";
import { deployFromGithub } from "../deploy.js";
import { readDefaultAgentModel } from "../aiRoute.js";
import { logFile, readLogTail } from "../log.js";
import { cancelDeployJob, cleanDeployJob, createDeployJob, jobView, listJobs, readJob, resumeDeployJob } from "../deployJob.js";
import { gatewayConfig, readOp, sessionInfo, whoami } from "../gateway.js";
import { gate as confirmGate, modelDisplayName, record as confirmRecord, repoNameFromUrl } from "../confirm.js";
import { deletePlan, probeCapabilities, probeChatEndpoint, scanMetrics, scanServices, serviceAction } from "../manage.js";

const safe = (promise, fallback = {}) =>
  Promise.resolve()
    .then(() => promise)
    .catch((error) => ({ ok: false, error: error?.message ?? String(error), ...fallback }));

// REQ-033: the server names the resource itself. A caller can only prove it read
// that name; it cannot supply one and confirm its own request.
async function resolveServiceName(cached, host, wanted) {
  if (!host) return "";
  const id = String(wanted?.id ?? "").trim();
  const dir = String(wanted?.dir ?? "").trim();
  if (!id && !dir) return "";
  const out = await safe(cached(`services:${host.alias}`, 15_000, () => scanServices(host)), { services: [] });
  const services = out?.services ?? [];
  const hit = services.find((svc) => (id && svc.id === id) || (dir && svc.dir === dir));
  return String(hit?.name ?? hit?.containerName ?? "").trim();
}

async function resolveModelName(cached, host, wanted) {
  if (!host) return "";
  const dir = String(wanted?.dir ?? "").trim();
  const id = String(wanted?.id ?? "").trim();
  if (!dir && !id) return "";
  const out = await safe(cached(`models:${host.alias}`, 10_000, () => scanModels(host)), { models: [] });
  const models = out?.models ?? [];
  const hit = models.find((model) => (dir && model.dir === dir) || (id && model.id === id));
  return modelDisplayName(hit);
}

export function sparkRoutes(ctx) {
  const {
    cfg,
    deps,
    home,
    jobs,
    cached,
    invalidate,
    dashboardFor,
    pickHost,
    memberMode,
    status,
    memberStatus,
    usageViaSsh,
    configureMemberDsh,
    runBench,
    startSwitch,
    startDeploy,
    startUpdate,
    startDelete,
    readHistory,
    sendJson,
    body,
    trim,
  } = ctx;

  return [
    {
      /**
       * REQ-011: Overview aggregate endpoint — collapses initial panel open from
       * 5~7 separate fetches into 1 concurrent round-trip with role-aware pruning
       * and partial-failure isolation.
       */
      path: "/spark-dash/api/overview",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "GET only" });
        try {
          const url = new URL(req.url ?? "/", "http://local");
          const hostAlias = url.searchParams.get("host") ?? undefined;
          const gwCfg = deps.gatewayConfig ? deps.gatewayConfig() : gatewayConfig();
          const session = deps.sessionInfo ? deps.sessionInfo() : sessionInfo();
          const isMember = !gwCfg.admin && Boolean(session);

          const gateway = { ok: true, mode: gwCfg.mode, baseURL: gwCfg.baseURL };

          const authPromise = safe(
            (async () => {
              const me = session ? await (deps.whoami ? deps.whoami() : whoami()) : null;
              const dsh = session ? await configureMemberDsh() : null;
              return {
                ok: Boolean(session),
                session: session ? { username: session.username, role: session.role, expiresAt: session.expiresAt } : null,
                menus: Array.isArray(me?.menus) ? me.menus : Array.isArray(session?.menus) ? session.menus : null,
                projects: Array.isArray(me?.projects) ? me.projects : Array.isArray(session?.projects) ? session.projects : [],
                config: gwCfg.baseURL,
                dsh,
              };
            })(),
            { ok: false, session: null, menus: null, projects: [] }
          );

          const statusPromise = safe(isMember ? memberStatus() : status(hostAlias), { ok: false });
          const usagePromise = safe(
            session ? (deps.readOp ? deps.readOp("usage") : readOp("usage")) : usageViaSsh(hostAlias),
            { ok: false }
          );

          const [auth, statusOut, usage] = await Promise.all([authPromise, statusPromise, usagePromise]);

          // Role-aware pruning: the machine dashboard lives inside menu.overview.
          const menus = auth?.menus;
          const canMetrics = Array.isArray(menus)
            ? menus.includes("*") || menus.includes("menu.overview")
            : !isMember;

          let dashboard = null;
          if (canMetrics) {
            dashboard = await safe(
              isMember
                ? (deps.readOp ? deps.readOp("dashboard") : readOp("dashboard"))
                : (async () => {
                    const host = await pickHost(hostAlias);
                    if (!host) return { ok: false, error: "unknown host" };
                    return dashboardFor(host);
                  })(),
              { ok: false }
            );
          }

          sendJson(res, 200, {
            ok: true,
            gateway,
            auth,
            status: statusOut,
            usage,
            dashboard,
            canMetrics,
          });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/status",
      needs: ["menu.overview", "menu.aiagent"],
      handler: async (req, res) => {
        try {
          if (memberMode()) return sendJson(res, 200, await memberStatus());
          const url = new URL(req.url ?? "/", "http://local");
          sendJson(res, 200, await status(url.searchParams.get("host") ?? undefined));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/agents",
      needs: "menu.aiagent",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const action = input.action === "write" || input.action === "remove" ? input.action : "dryRun";
          let baseURL = typeof input.baseURL === "string" ? input.baseURL.trim() : "";
          let modelId = typeof input.modelId === "string" ? input.modelId.trim() : "";
          if (action !== "dryRun" && (!baseURL || !modelId)) {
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
          if (action === "write") {
            const probe = await probeChatEndpoint(baseURL);
            if (!probe.ok) {
              return sendJson(res, 200, {
                ok: false,
                action,
                baseURL: baseURL || null,
                modelId: modelId || null,
                error: `${probe.error} — nothing was written`,
                results: [],
              });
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
              verified: row.verified ?? null,
              verifyNote: row.verifyNote ?? null,
              reason: row.reason ?? null,
              error: row.error ?? null,
              files: row.files ?? [],
            })),
          });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/capabilities",
      handler: async (req, res) => {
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
      },
    },
    {
      path: "/spark-dash/api/dashboard",
      needs: "menu.overview",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 200, await readOp("dashboard"));
        try {
          const url = new URL(req.url ?? "/", "http://local");
          const host = await pickHost(url.searchParams.get("host") ?? undefined);
          if (!host) return sendJson(res, 200, { ok: false, error: "unknown host" });
          sendJson(res, 200, await dashboardFor(host));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/usage",
      handler: async (req, res) => {
        try {
          if (sessionInfo()) return sendJson(res, 200, await readOp("usage"));
          const url = new URL(req.url ?? "/", "http://local");
          sendJson(res, 200, await usageViaSsh(url.searchParams.get("host") ?? undefined));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/metrics",
      needs: "menu.overview",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 200, await readOp("metrics"));
        try {
          const url = new URL(req.url ?? "/", "http://local");
          const host = await pickHost(url.searchParams.get("host") ?? undefined);
          if (!host) return sendJson(res, 200, { ok: false, error: "unknown host" });
          sendJson(res, 200, { ...(await scanMetrics(host)), host: host.alias });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/update",
      handler: async (req, res) => {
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
      },
    },
    {
      path: "/spark-dash/api/delete/plan",
      needs: "menu.models",
      handler: async (req, res) => {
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
      },
    },
    {
      path: "/spark-dash/api/delete",
      needs: "menu.models",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const host = await pickHost(input.host);
          const expected = await resolveModelName(cached, host, input.model);
          const verdict = await confirmGate("modelDelete", input, expected, { model: expected, deleteWeights: Boolean(input.deleteWeights) });
          if (!verdict.ok) return sendJson(res, verdict.status, { ok: false, error: verdict.error, needConfirm: verdict.needConfirm, expected: verdict.expected });
          invalidate();
          const job = await startDelete(input);
          sendJson(res, 200, { ok: job.state === "running", job: { id: job.id, kind: job.kind, state: job.state, error: job.error } });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/services",
      needs: "menu.models",
      handler: async (req, res) => {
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
      },
    },
    {
      path: "/spark-dash/api/services/action",
      needs: "menu.models",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const host = await pickHost(input.host);
          if (!host) return sendJson(res, 200, { ok: false, error: "unknown host" });
          if (!["start", "stop", "delete"].includes(input.action)) return sendJson(res, 400, { ok: false, error: "action must be start, stop or delete" });
          if (input.action === "delete") {
            // 0.53.0 L2: removing a small recipe asks for its name.
            const expected = await resolveServiceName(cached, host, input.service);
            const verdict = await confirmGate("modelDelete", input, expected, { service: expected });
            if (!verdict.ok) return sendJson(res, verdict.status, { ok: false, error: verdict.error, needConfirm: verdict.needConfirm, expected: verdict.expected });
          }
          const out = await serviceAction(host, input.service, input.action);
          invalidate();
          sendJson(res, 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/bench",
      needs: "menu.overview",
      handler: async (req, res) => {
        try {
          if (req.method === "GET") return sendJson(res, 200, { ok: true, history: readHistory() });
          if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
          sendJson(res, 200, await runBench(await body(req)));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/deploy/job",
      needs: "menu.models",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能部署模型" });
        try {
          const url = new URL(req.url ?? "/", "http://local");
          if (req.method === "GET") {
            const job = readJob(url.searchParams.get("id"));
            return sendJson(res, job ? 200 : 404, job ? { ok: true, job: jobView(job) } : { ok: false, error: "unknown job" });
          }
          if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
          const input = await body(req);
          if (input.action === "resume") return sendJson(res, 200, { ok: true, job: resumeDeployJob(String(input.id ?? "")) });
          if (input.action === "cancel") return sendJson(res, 200, { ok: true, job: await cancelDeployJob(String(input.id ?? "")) });
          if (input.action === "clean") return sendJson(res, 200, { ok: true, job: await cleanDeployJob(String(input.id ?? "")) });
          const expected = repoNameFromUrl(input.url);
          const verdict = await confirmGate("modelDeploy", input, expected, { repo: expected, url: input.url ?? null });
          if (!verdict.ok) return sendJson(res, verdict.status, { ok: false, error: verdict.error, needConfirm: verdict.needConfirm, expected: verdict.expected });
          const host = (await pickHost(input.host))?.alias ?? "spark";
          const job = createDeployJob({ url: String(input.url ?? ""), stopFirst: input.stopFirst === true, host });
          sendJson(res, 200, { ok: true, job });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/deploy/jobs",
      needs: "menu.models",
      handler: async (_req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能部署模型" });
        sendJson(res, 200, { ok: true, jobs: listJobs().map(jobView) });
      },
    },
    {
      path: "/spark-dash/api/logs",
      needs: "menu.models",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能查看运行日志" });
        try {
          const url = new URL(req.url ?? "/", "http://local");
          const tail = Number(url.searchParams.get("tail")) || 200;
          sendJson(res, 200, { ok: true, file: logFile(), lines: readLogTail(tail) });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/ai/task",
      needs: "menu.models",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const ai = deps.aiTask?.();
          if (!ai) return sendJson(res, 501, { ok: false, error: "后台 AI 任务未激活（宿主缺少 Session 服务）" });
          const out = await ai.start({ prompt: String(input.prompt ?? ""), title: String(input.title ?? "AI 静默任务"), task: String(input.task ?? "deploy") });
          sendJson(res, 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/ai/task/status",
      needs: "menu.models",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
        try {
          const url = new URL(req.url ?? "/", "http://local");
          const ai = deps.aiTask?.();
          if (!ai) return sendJson(res, 501, { ok: false, error: "后台 AI 任务未激活" });
          sendJson(res, 200, ai.status(url.searchParams.get("id")));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/deploy/ai-route",
      needs: "menu.models",
      handler: async (_req, res) => {
        try {
          sendJson(res, 200, readDefaultAgentModel());
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/deploy/plan",
      needs: "menu.models",
      handler: async (req, res) => {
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
            preflight: out.preflight ?? null,
            stages: (out.stages ?? []).map((stage) => ({ name: stage.name, ok: stage.ok, detail: trim(stage.detail, 300) })),
            error: out.error ?? null,
          });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/deploy",
      needs: "menu.models",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const expected = repoNameFromUrl(input.url);
          const verdict = await confirmGate("modelDeploy", input, expected, { repo: expected, url: input.url ?? null });
          if (!verdict.ok) return sendJson(res, verdict.status, { ok: false, error: verdict.error, needConfirm: verdict.needConfirm, expected: verdict.expected });
          const job = await startDeploy(input);
          invalidate();
          sendJson(res, 200, { ok: job.state === "running", job: { id: job.id, state: job.state, error: job.error } });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/models",
      needs: ["menu.models", "menu.aiagent"],
      handler: async (req, res) => {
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
      },
    },
    {
      path: "/spark-dash/api/switch",
      needs: "menu.models",
      handler: async (req, res) => {
        if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能执行这个操作" });
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const host = await pickHost(input.host);
          const expected = await resolveModelName(cached, host, input.model);
          const verdict = await confirmGate("modelSwitch", input, expected, { model: expected, dir: input.model?.dir ?? null });
          if (!verdict.ok) return sendJson(res, verdict.status, { ok: false, error: verdict.error, needConfirm: verdict.needConfirm, expected: verdict.expected });
          const job = await startSwitch(input);
          invalidate();
          sendJson(res, 200, { ok: job.state === "running", job: { id: job.id, kind: job.kind, state: job.state, error: job.error } });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/job",
      needs: "menu.models",
      handler: async (req, res) => {
        const url = new URL(req.url ?? "/", "http://local");
        const job = jobs.get(url.searchParams.get("id") ?? "");
        if (!job) return sendJson(res, 404, { ok: false, error: "unknown job" });
        sendJson(res, 200, { ok: true, job });
      },
    },
    {
      path: "/spark-dash/api/deploy/status",
      needs: "menu.models",
      handler: async (req, res) => {
        const url = new URL(req.url ?? "/", "http://local");
        const job = jobs.get(url.searchParams.get("id") ?? "");
        if (!job) return sendJson(res, 404, { ok: false, error: "unknown job" });
        sendJson(res, 200, { ok: true, job });
      },
    },
  ];
}
