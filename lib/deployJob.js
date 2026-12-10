/**
 * Deploy jobs (REQ-050): a deploy is a task on disk with an independent runner,
 * not a chat session. Restarting DSH, reloading the plugin or closing the panel
 * no longer kills a build or a download: the runner keeps going and the panel
 * reads its state file.
 *
 * State lives in `<SPARK_DASH_HOME>/deploy-jobs/<id>.json`; the runner is a
 * detached Node process (ELECTRON_RUN_AS_NODE) so it survives the host.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { logDir, logEvent } from "./log.js";
import { resolveHost, sshExec } from "./spark.js";
import { shq } from "./shell.js";
import { slugFor } from "./recipe.js";

/** Ordered phases. Every phase is idempotent: a resumed job skips finished work. */
export const JOB_PHASES = ["plan", "sync", "build_image", "stop_old", "start_new", "verify", "done"];

export function jobsDir(env = process.env) {
  return path.join(logDir(env), "deploy-jobs");
}

export function jobPath(id, env = process.env) {
  return path.join(jobsDir(env), `${String(id)}.json`);
}

export function writeJob(job, env = process.env) {
  try {
    fs.mkdirSync(jobsDir(env), { recursive: true });
    const file = jobPath(job.id, env);
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(job, null, 2)}\n`);
    fs.renameSync(tmp, file);
  } catch {
    /* state is a diagnostic aid; a failed write must not break the job */
  }
}

export function readJob(id, env = process.env) {
  try {
    return JSON.parse(fs.readFileSync(jobPath(id, env), "utf8"));
  } catch {
    return null;
  }
}

export function listJobs(env = process.env) {
  try {
    return fs
      .readdirSync(jobsDir(env))
      .filter((name) => name.endsWith(".json"))
      .map((name) => readJob(name.slice(0, -5), env))
      .filter(Boolean)
      .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))
      .slice(0, 20);
  } catch {
    return [];
  }
}

export function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** A job whose runner vanished without finishing is "interrupted", never "running". */
export function jobView(job) {
  if (!job) return null;
  const state = job.status === "running" && !pidAlive(job.pid) ? "interrupted" : job.status;
  return { ...job, state };
}

function spawnRunner(job, env) {
  const runner = path.join(import.meta.dirname, "deployRunner.mjs");
  const child = spawn(process.execPath, [runner, jobPath(job.id, env)], {
    env: { ...env, ELECTRON_RUN_AS_NODE: "1" },
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return child.pid ?? null;
}

export function createDeployJob({ url, stopFirst = false, host = "spark", env = process.env } = {}) {
  const slug = slugFor(String(url ?? ""));
  if (!slug) throw new Error("只接受 https://github.com/<owner>/<repo> 链接");
  const id = `${slug}-${Date.now().toString(36)}`;
  const now = Date.now();
  const job = {
    id,
    url,
    slug,
    host,
    stopFirst: Boolean(stopFirst),
    status: "running",
    phase: "plan",
    pid: null,
    createdAt: now,
    updatedAt: now,
    error: null,
    plan: null,
    phases: JOB_PHASES.map((name) => ({ name, state: "pending", startedAt: null, finishedAt: null, detail: null })),
  };
  writeJob(job, env);
  job.pid = spawnRunner(job, env);
  writeJob(job, env);
  logEvent("info", "deploy-job-start", { id, url, pid: job.pid, stopFirst: job.stopFirst }, env);
  return jobView(job);
}

export function resumeDeployJob(id, env = process.env) {
  const job = readJob(id, env);
  if (!job) throw new Error("unknown deploy job");
  if (job.status === "running" && pidAlive(job.pid)) return jobView(job);
  // Reopen every unfinished phase so the runner re-checks the work instead of
  // blindly redoing a finished build.
  job.status = "running";
  job.error = null;
  job.phase = job.phases.find((phase) => phase.state !== "done" && phase.state !== "skipped")?.name ?? "plan";
  for (const phase of job.phases) {
    if (phase.state === "running" || phase.state === "failed") {
      phase.state = "pending";
      phase.startedAt = null;
      phase.finishedAt = null;
      phase.detail = null;
    }
  }
  writeJob(job, env);
  job.pid = spawnRunner(job, env);
  writeJob(job, env);
  logEvent("info", "deploy-job-resume", { id, pid: job.pid }, env);
  return jobView(job);
}

export async function cancelDeployJob(id, env = process.env) {
  const job = readJob(id, env);
  if (!job) throw new Error("unknown deploy job");
  if (pidAlive(job.pid)) {
    try {
      process.kill(job.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
  // Killing the local runner does not stop what it launched on the Spark: a
  // docker build or start.sh keeps running. Force-stop those too.
  const host = resolveHost(job.host || "spark", {});
  const root = env.SPARK_DASH_DEPLOY_ROOT || "/home/yxc168/spark-deploy";
  if (host) {
    await sshExec(host, `pkill -f ${shq(`${root}/${job.slug}`)} >/dev/null 2>&1 || true`, { timeoutMs: 30_000 }).catch(() => null);
  }
  job.status = "cancelled";
  job.error = "用户强制停止";
  writeJob(job, env);
  logEvent("info", "deploy-job-cancel", { id }, env);
  return jobView(job);
}

/**
 * Remove what a failed/cancelled deploy left on the Spark (recipe, logs and —
 * when it is this recipe's own — weights). Refuses while the job is running.
 */
export async function cleanDeployJob(id, env = process.env) {
  const job = readJob(id, env);
  if (!job) throw new Error("unknown deploy job");
  if (job.status === "running" && pidAlive(job.pid)) throw new Error("先强制停止部署，再清理残留文件");
  const host = resolveHost(job.host || "spark", {});
  if (!host) throw new Error("找不到 Spark SSH 主机");
  const root = env.SPARK_DASH_DEPLOY_ROOT || "/home/yxc168/spark-deploy";
  const res = await sshExec(host, `rm -rf ${shq(`${root}/${job.slug}`)} && echo cleaned`, { timeoutMs: 120_000 });
  if (!res.ok) throw new Error(`清理失败：${(res.stderr || res.stdout || "").slice(0, 200)}`);
  job.status = "cleaned";
  job.error = null;
  writeJob(job, env);
  logEvent("info", "deploy-job-clean", { id, slug: job.slug }, env);
  return jobView(job);
}
