/**
 * Silent AI tasks (REQ-038/040/041): create a background DSH Session that runs a
 * prompt (deploy, update, health check, service repair), without opening any UI.
 *
 * This is a Host-side capability: the panel is a browser page and cannot start
 * an Agent. The Host plugin lives in the same process as the Session registry,
 * so it can create a Session the way the webhook bundle does — a real Session
 * with tools and permissions, pinned to DeepSeek so it keeps working when the
 * local Spark engine is the thing being replaced.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { logDir, logEvent } from "./log.js";

const jobsFile = () => path.join(logDir(), "ai-jobs.json");

/** Persist the last few jobs so a restarted host can answer "what happened". */
function saveJob(job) {
  try {
    let all = {};
    try {
      all = JSON.parse(fs.readFileSync(jobsFile(), "utf8"));
    } catch {
      all = {};
    }
    all[job.sessionId] = {
      id: job.id,
      sessionId: job.sessionId,
      task: job.task,
      title: job.title,
      state: job.state,
      startedAt: job.startedAt,
      finishedAt: job.finishedAt ?? null,
      error: job.error ?? null,
    };
    const keys = Object.keys(all)
      .sort((a, b) => Number(all[b]?.startedAt ?? 0) - Number(all[a]?.startedAt ?? 0))
      .slice(0, 20);
    fs.mkdirSync(path.dirname(jobsFile()), { recursive: true });
    fs.writeFileSync(jobsFile(), `${JSON.stringify(Object.fromEntries(keys.map((key) => [key, all[key]])), null, 2)}\n`);
  } catch {
    /* persistence is best-effort */
  }
}

function loadJob(id) {
  try {
    return JSON.parse(fs.readFileSync(jobsFile(), "utf8"))[String(id ?? "")] ?? null;
  } catch {
    return null;
  }
}

export const AI_TASK_PROVIDER = "deepseek-account";
export const AI_TASK_MODEL = "deepseek-flash";

/** A user message shaped the way `followup()` expects one. */
export function taskMessage(prompt) {
  return {
    id: `spark-deploy-${randomUUID()}`,
    role: "user",
    source: { kind: "user" },
    content: [{ type: "text", text: String(prompt ?? "") }],
  };
}

/**
 * @param {object} ctx Host context with agents/workspaceRegistry/permissionPresets/
 *   agentPresets/sessionTitle injected.
 * @param {{cwd?: string, provider?: string, model?: string}} [options]
 */
export function createAiTask(ctx, { cwd = process.cwd(), provider = AI_TASK_PROVIDER, model = AI_TASK_MODEL } = {}) {
  const jobs = new Map();

  function snapshot(job) {
    return { ok: true, job: { id: job.id, sessionId: job.sessionId, task: job.task, state: job.state, startedAt: job.startedAt, finishedAt: job.finishedAt ?? null, error: job.error ?? null } };
  }

  async function start({ prompt, title = "AI 静默任务", task = "deploy" } = {}) {
    const text = String(prompt ?? "").trim();
    if (!text) throw new Error("prompt is required");
    const workspace = await ctx.workspaceRegistry.create(cwd);
    const preset = await ctx.agentPresets.resolve();
    const sessionId = `spark-deploy-${randomUUID()}`;
    const handle = await ctx.agents.create({
      sessionId,
      meta: { cwd: workspace.path, agentPreset: preset.id },
      agentOptions: { provider, model },
      setup: async (agentCtx) => {
        await ctx.agentPresets.mount(agentCtx, preset.id);
      },
    });
    try {
      await workspace.attachSession(sessionId);
      ctx.permissionPresets.set(handle.agent.session, "danger-full-access");
      ctx.sessionTitle.rename(handle.agent.session, title);
      handle.agent.followup(taskMessage(text));
    } catch (error) {
      await workspace.detachSession?.(sessionId).catch(() => {});
      await handle.dispose?.().catch(() => {});
      throw error;
    }
    const job = {
      id: sessionId,
      sessionId,
      task,
      title,
      state: "running",
      startedAt: Date.now(),
      handle,
      // `agent/status` fires on every transition; the first idle after our
      // followup means the turn finished.
      off: null,
    };
    job.off = ctx.on("agent/status", (payload) => {
      if (payload?.agent?.id !== sessionId) return;
      if (payload.status === "running") return;
      if (job.state !== "running") return;
      job.state = "done";
      job.finishedAt = Date.now();
      saveJob(job);
      logEvent("info", "ai-task-done", { task: job.task, sessionId });
      job.off?.();
    });
    jobs.set(sessionId, job);
    saveJob(job);
    logEvent("info", "ai-task-start", { task, title, sessionId, prompt: text.slice(0, 200) });
    return snapshot(job);
  }

  function status(id) {
    const job = jobs.get(String(id ?? ""));
    if (!job) {
      // Not in memory: either an unknown id, or a job whose host was restarted.
      const saved = loadJob(id);
      if (!saved) return { ok: false, error: "unknown deploy job" };
      const state = saved.state === "running" ? "interrupted" : saved.state;
      return { ok: true, job: { ...saved, state, note: state === "interrupted" ? "宿主重启导致任务中断" : null } };
    }
    // A process restart loses the listener but not the Session; re-read the live
    // agent so the answer is still truthful.
    if (job.state === "running") {
      const statusNow = job.handle?.agent?.status;
      if (statusNow === "idle") {
        job.state = "done";
        job.finishedAt = job.finishedAt ?? Date.now();
        logEvent("info", "ai-task-done", { task: job.task, sessionId: job.sessionId });
      }
    }
    return snapshot(job);
  }

  return { start, status };
}
