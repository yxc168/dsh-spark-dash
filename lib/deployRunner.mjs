/**
 * Deploy runner (REQ-050): the independent process that executes a deploy job.
 *
 * Started detached by `deployJob.createDeployJob`, it keeps running when DSH
 * restarts or the plugin reloads. Every phase is idempotent, so `resume` can
 * pick up exactly where the previous run stopped (finished phases are skipped).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadDeployProfile } from "./deployProfile.js";
import { stopPortHolder, preflightDeploy, waitForMemory } from "./preflight.js";
import { cloneRecipe, planFromRecipeFiles } from "./recipe.js";
import { shq } from "./shell.js";
import { resolveHost, sshExec } from "./spark.js";
import { ensureWeightsHome, rsyncRecipe, seedWeights } from "./sync.js";
import { smokeChat, waitForEngine } from "./verify.js";
import { writeJob } from "./deployJob.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const jobFile = process.argv[2];
if (!jobFile) {
  console.error("usage: deployRunner.mjs <job.json>");
  process.exit(2);
}
const job = JSON.parse(fs.readFileSync(jobFile, "utf8"));
const host = resolveHost(job.host || "spark", {});
const deployRoot = process.env.SPARK_DASH_DEPLOY_ROOT || "/home/yxc168/spark-deploy";
const proxy = process.env.SPARK_DASH_PROXY || "http://127.0.0.1:7897";
const profile = loadDeployProfile();

function save() {
  job.updatedAt = Date.now();
  writeJob(job);
}

function setPhase(name, state, detail) {
  const phase = job.phases.find((row) => row.name === name);
  if (!phase) return;
  phase.state = state;
  if (state === "running" && !phase.startedAt) phase.startedAt = Date.now();
  if (state === "done" || state === "skipped" || state === "failed") phase.finishedAt = Date.now();
  if (detail !== undefined) phase.detail = String(detail).slice(0, 500);
  job.phase = name;
  save();
}

/**
 * Recipes that compile TensorFold (and friends) fetch the source from GitHub in
 * the Dockerfile. The Spark cannot reach GitHub directly, so a configurable
 * proxy prefix rewrites the build arg (the recipe's own `TF_REPO` default).
 */
function proxiedSourceRepo(localDir) {
  try {
    const text = fs.readFileSync(path.join(localDir, "scripts", "config.sh"), "utf8");
    const match = /TF_REPO="?\$\{TF_REPO:-([^}"]+)\}?"?/.exec(text) ?? /TF_REPO=([^\s"]+)/.exec(text);
    const repo = match?.[1];
    if (!repo || !/^https:\/\/github\.com\//.test(repo)) return null;
    const proxy = process.env.SPARK_DASH_GH_PROXY || "https://gh-proxy.com/";
    return `${proxy}${repo}`;
  } catch {
    return null;
  }
}

async function dockerBuildRunning() {
  const res = await sshExec(host, "ps -eo cmd | grep -c '[d]ocker build'");
  return Number(String(res.stdout ?? "").trim() || 0) > 0;
}

async function imagePresent(image) {
  if (!image) return false;
  const res = await sshExec(host, `docker images --format '{{.Repository}}:{{.Tag}}' | grep -Fx ${shq(image)} >/dev/null && echo YES || echo NO`);
  return String(res.stdout ?? "").includes("YES");
}

async function waitBuild(limitMs = 3_600_000) {
  const deadline = Date.now() + limitMs;
  while (Date.now() < deadline) {
    if (!(await dockerBuildRunning())) return true;
    await sleep(30_000);
  }
  return false;
}

const phases = {
  async plan() {
    const localDir = path.join(os.homedir(), ".dsh", "spark-dash", "recipes", job.slug);
    const clone = await cloneRecipe({ url: job.url, dir: localDir, proxy });
    if (!clone.ok) throw new Error(clone.log);
    const { plan } = await planFromRecipeFiles(localDir);
    if (!plan.model && !plan.servedModelName) throw new Error("配方没有解析出模型信息（config.sh / .env / start.sh）");
    const pre = await preflightDeploy({ host, plan, stopFirst: job.stopFirst });
    if (!pre.ok) throw new Error(pre.blockers.join("；"));
    job.preflight = { port: pre.facts?.port ?? null, memory: pre.facts?.memory ?? null, requiredGiB: pre.requiredGiB ?? null };
    job.plan = { ...plan, stopper: pre.stopper ?? null, localDir };
    save();
    return `model=${plan.model ?? "?"} · served=${plan.servedModelName ?? "?"} · port=${plan.port ?? "?"} · preflight=ok`;
  },

  async sync() {
    const remoteDir = `${deployRoot}/${job.slug}/recipe`;
    const rsync = await rsyncRecipe({ host, localDir: job.plan.localDir, remoteDir });
    if (!rsync.ok) throw new Error(rsync.log);
    const weightsDir = `${deployRoot}/${job.slug}/weights`;
    const layout = await ensureWeightsHome(host, { recipeDir: remoteDir, weightsDir });
    const seed = await seedWeights(host, {
      recipeDir: remoteDir,
      repos: [job.plan.model, job.plan.dflashModel].filter(Boolean),
    });
    job.remoteDir = remoteDir;
    save();
    return `${remoteDir} · ${seed.detail}`;
  },

  async build_image() {
    const image = job.plan.image;
    if (await imagePresent(image)) return `image present: ${image}`;
    if (await dockerBuildRunning()) {
      if (!(await waitBuild())) throw new Error("已经有一个镜像构建在跑，但 60 分钟内没有结束");
      if (await imagePresent(image)) return `image present: ${image}`;
    }
    const prepare = `${job.remoteDir}/scripts/prepare.sh`;
    const hasPrepare = await sshExec(host, `test -x ${shq(prepare)} >/dev/null 2>&1 && echo YES || echo NO`);
    if (String(hasPrepare.stdout ?? "").includes("YES")) {
      const proxied = proxiedSourceRepo(job.plan.localDir);
      const envPrefix = proxied ? `TF_REPO=${shq(proxied)} ` : "";
      const res = await sshExec(
        host,
        `cd ${shq(job.remoteDir)} && ${envPrefix}LC_ALL=C HF_ENDPOINT=https://hf-mirror.com HF_HUB_DISABLE_XET=1 ./scripts/prepare.sh --image`,
        { timeoutMs: 3_600_000 }
      );
      if (!res.ok) throw new Error(`prepare.sh --image 失败：${String(res.stderr || res.stdout).slice(-300)}`);
      return "image built by prepare.sh";
    }
    return "no prepare.sh; start.sh will build/pull on its own";
  },

  async stop_old() {
    const port = Number(job.plan.port) || 8888;
    const facts = job.preflight ?? {};
    const required = Number(job.plan.minAvailGiB) || Number(profile.memory?.minAvailableGiB) || 100;
    const available = Number(facts.memory?.availableGiB ?? 0);
    const portUsed = Boolean(facts.port?.used);
    if (!portUsed && Number.isFinite(available) && available >= required) {
      return "端口空闲、内存充足，无需停旧引擎";
    }
    if (!job.stopFirst) throw new Error("需要先停掉旧引擎，但面板未确认（重新部署并勾选「停掉旧引擎」）");
    const stopped = await stopPortHolder({ host, port, stopper: job.plan.stopper });
    const memory = await waitForMemory(host, required, { timeoutMs: 300_000 });
    if (!memory.ok) throw new Error(memory.error);
    return `${stopped.detail} · 空闲 ${memory.availableGiB} GiB`;
  },

  async start_new() {
    const port = Number(job.plan.port) || 8888;
    // The launch ssh may hold the channel open while the detached script keeps
    // the pipe, so a timeout here does NOT mean the engine failed: waiting for
    // the port/model below is the real verdict.
    await sshExec(
      host,
      `cd ${shq(job.remoteDir)} && LC_ALL=C SKIP_PULL=1 HF_ENDPOINT=https://hf-mirror.com HF_HUB_DISABLE_XET=1 ` +
        `setsid nohup ./start.sh > ../start.log 2>&1 < /dev/null & echo started`,
      { timeoutMs: 30_000 }
    ).catch(() => null);
    const ready = await waitForEngine({
      host,
      port,
      containerName: job.plan.containerName || null,
      recipeDir: job.remoteDir,
      expectedModel: job.plan.servedModelName || null,
      timeoutMs: 3_600_000,
    });
    if (!ready.ok) throw new Error(ready.error);
    return `:${port} ready · model=${ready.model ?? job.plan.servedModelName ?? "?"}`;
  },

  async verify() {
    const port = Number(job.plan.port) || 8888;
    const smoke = await smokeChat({ host, port, model: job.plan.servedModelName || "default" });
    if (!smoke.ok) throw new Error(smoke.error || "smoke failed");
    if (job.plan.servedModelName && smoke.model && smoke.model !== job.plan.servedModelName) {
      throw new Error(`smoke 返回的 model 是「${smoke.model}」，不是配方的「${job.plan.servedModelName}」`);
    }
    return smoke.reply;
  },

  async done() {
    return "deploy finished";
  },
};

async function main() {
  if (!host) throw new Error("找不到 Spark SSH 主机");
  for (const phase of job.phases) {
    if (phase.state === "done" || phase.state === "skipped") continue;
    const run = phases[phase.name];
    if (!run) continue;
    setPhase(phase.name, "running");
    try {
      const detail = await run();
      setPhase(phase.name, "done", detail);
    } catch (error) {
      setPhase(phase.name, "failed", String(error?.message ?? error));
      throw error;
    }
  }
  job.status = "done";
  job.error = null;
  save();
}

main().catch((error) => {
  job.status = "failed";
  job.error = String(error?.message ?? error).slice(0, 500);
  save();
  process.exit(1);
});
