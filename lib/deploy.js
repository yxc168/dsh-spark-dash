import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { localExec, sshExec } from "./spark.js";
import { cloneRecipe, planFromRecipeFiles, slugFor } from "./recipe.js";
import { ensureWeightsHome, rsyncRecipe, seedWeights } from "./sync.js";
import { preflightDeploy, readServedModel, stopPortHolder, waitForMemory } from "./preflight.js";
import { smokeChat, waitForEngine } from "./verify.js";
import { loadDeployProfile } from "./deployProfile.js";

/**
 * The whole pipeline.
 * @returns {Promise<object>} stages + the endpoint to use afterwards
 */
export async function deployFromGithub(input, { onProgress = () => {} } = {}) {
  const { url, host, config = {}, planOnly = false, kind = null, stopFirst = false } = input ?? {};
  const slug = slugFor(String(url ?? ""));
  if (!slug) return { ok: false, error: "url must be an https://github.com/<owner>/<repo> link" };
  const deployRoot = config.deployRoot || "/home/yxc168/spark-deploy";
  const localRoot = config.localDeployRoot || path.join(os.homedir(), ".dsh", "spark-dash", "recipes");
  const localDir = path.join(localRoot, slug);
  const remoteDir = `${deployRoot}/${slug}/recipe`;
  const stages = [];
  const stage = (name, ok, detail) => {
    const entry = { name, ok, detail: String(detail ?? "").slice(-600) };
    stages.push(entry);
    onProgress(entry);
    return entry;
  };

  stage("clone", true, "starting");
  const clone = await cloneRecipe({ url, dir: localDir, proxy: config.proxy });
  stage("clone", clone.ok, clone.ok ? `via ${clone.how} → ${localDir}` : clone.log);
  if (!clone.ok) return { ok: false, slug, stages, error: clone.log };

  let plan = {};
  let planSources = [];
  try {
    const read = await planFromRecipeFiles(localDir);
    plan = read.plan;
    planSources = read.sources;
    // Recipes that only read a `.env` need one to exist before start.sh runs.
    const envExample = path.join(localDir, ".env.example");
    const envFile = path.join(localDir, ".env");
    if (!fs.existsSync(envFile) && fs.existsSync(envExample)) fs.copyFileSync(envExample, envFile);
  } catch (error) {
    stage("plan", false, error.message);
    return { ok: false, slug, stages, error: `cannot read the recipe's plan: ${error.message}` };
  }
  stage("plan", true, `${planSources.join(", ") || "no config file found"} → ${JSON.stringify(plan)}`);

  // REQ-036: the preset gate. Read-only; it stops the run before start.sh
  // touches the engine that is already serving this port.
  const pre = await preflightDeploy({ host, plan, stopFirst, profile: config.deployProfile ?? loadDeployProfile() });
  stage("preflight", pre.ok, pre.detail);
  if (!pre.ok) {
    return {
      ok: false,
      slug,
      stages,
      error: pre.blockers.join("；"),
      preflight: { blockers: pre.blockers, warnings: pre.warnings, facts: pre.facts ?? null, requiredGiB: pre.requiredGiB ?? null, stopper: pre.stopper ?? null },
    };
  }

  // Remember what the caller said this recipe is: the Spark copy has no `.git`,
  // so a marker file is the only way the catalog can keep telling small models
  // from chat models after the fact.
  if (kind === "small" || kind === "llm") {
    try {
      fs.writeFileSync(path.join(localDir, ".sparkdash-kind"), `${kind}\n`, "utf8");
    } catch {
      /* a read-only checkout is not fatal */
    }
  }

  const rsync = await rsyncRecipe({ host, localDir, remoteDir });
  stage("rsync", rsync.ok, rsync.ok ? remoteDir : rsync.log);
  if (!rsync.ok) return { ok: false, slug, stages, error: rsync.log };

  if (planOnly) {
    // Stop before anything starts: the caller wants to see what a deploy would
    // download and where it would land, without touching the running engine.
    stage("planned", true, `nothing started; recipe synced to ${remoteDir}`);
    return {
      ok: true,
      planOnly: true,
      slug,
      remoteDir,
      localDir,
      plan,
      stages,
      endpoint: null,
      preflight: { blockers: pre.blockers, warnings: pre.warnings, facts: pre.facts ?? null, requiredGiB: pre.requiredGiB ?? null, stopper: pre.stopper ?? null },
    };
  }

  // One recipe, one folder: its own weights live beside the recipe, not in a
  // shared home cache.
  const weightsDir = `${deployRoot}/${slug}/weights`;
  const layout = await ensureWeightsHome(host, { recipeDir: remoteDir, weightsDir });
  stage("layout", layout.ok, layout.ok ? `${weightsDir} · ${layout.detail}` : layout.detail);

  // Reuse an existing cache by copying it in, never by pointing this recipe at
  // another recipe's directory.
  const seed = await seedWeights(host, { recipeDir: remoteDir, repos: [plan.model, plan.dflashModel].filter(Boolean) });
  stage("weights", seed.ok, seed.detail);

  const port = Number(plan.port) || 8888;
  // `setsid` + `< /dev/null` detach the recipe from the ssh session. Without
  // them sshd keeps the channel open for the background child and the launch call
  // looks like a 60-second timeout even though the engine started fine.
  // The owner confirmed the trade-off: stop the engine on the port first, wait
  // for its memory to come back, then start the new one. A blocker that is only
  // "not enough memory" is exactly what this step exists for.
  if (stopFirst && pre.stopper) {
    const stopped = await stopPortHolder({ host, port: Number(plan.port) || 8888, stopper: pre.stopper });
    stage("stop", stopped.ok, stopped.detail);
    const memory = await waitForMemory(host, pre.requiredGiB || 100);
    stage("memory", memory.ok, memory.ok ? `${memory.availableGiB} GiB free` : memory.error);
    if (!memory.ok) return { ok: false, slug, stages, error: memory.error };
  }

  const start = await sshExec(
    host,
    `mkdir -p ${shq(`${deployRoot}/${slug}`)} && cd ${shq(remoteDir)} && ` +
      `LC_ALL=C SKIP_PULL=1 HF_ENDPOINT=https://hf-mirror.com HF_HUB_DISABLE_XET=1 ` +
      `setsid nohup ./start.sh > ../start.log 2>&1 < /dev/null & echo $! > ../start.pid; echo started`,
    { timeoutMs: 60_000 }
  );
  stage("start", start.ok, start.ok ? `start.sh launched (port ${port})` : start.stderr);
  if (!start.ok) return { ok: false, slug, stages, error: start.stderr };

  const plannedModel = plan.servedModelName || null;
  const ready = await waitForEngine({
    host,
    port,
    containerName: plan.containerName || null,
    recipeDir: remoteDir,
    expectedModel: plannedModel,
    timeoutMs: config.readyTimeoutMs ?? 20 * 60_000,
  });
  const logTail = await sshExec(host, `tail -c 1200 ${shq(`${deployRoot}/${slug}/start.log`)} 2>/dev/null || true`);
  const tailText = String(logTail.stdout ?? "").trim().slice(-600);
  stage("ready", ready.ok, ready.ok ? `:${port} → 200` : `${ready.error}${tailText ? ` | ${tailText}` : ""}`);
  if (!ready.ok) {
    // The recipe's own last words explain most failures (missing weights, taken
    // port, bad image); return them instead of only our timeout text.
    return { ok: false, slug, stages, error: tailText ? `${ready.error} — ${tailText}` : ready.error };
  }

  let servedModel = plannedModel;
  if (!servedModel) {
    servedModel = await readServedModel(host, port);
  }
  const smoke = await smokeChat({ host, port, model: servedModel ?? "default" });
  // The answer must come from the model the recipe declares, not from whatever
  // the port happened to serve (REQ-035).
  const smokeMismatch = Boolean(smoke.ok && servedModel && smoke.model && smoke.model !== servedModel);
  stage("smoke", smoke.ok && !smokeMismatch, smoke.ok
    ? (smokeMismatch ? `smoke 返回的 model 是「${smoke.model}」，不是配方要求的「${servedModel}」` : smoke.reply)
    : smoke.error ?? "no reply");

  const baseURL = config.publicBaseURL || `http://${host.publicHost || host.host}:${port}/v1`;
  return {
    ok: smoke.ok,
    slug,
    remoteDir,
    localDir,
    plan: { ...plan, servedModelName: servedModel, port },
    endpoint: { baseURL, model: servedModel, port },
    stages,
  };
}

function dropEmpty(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value !== null && value !== undefined && value !== ""));
}

export { GITHUB_URL_RE, CLONE_MIRRORS, planFromEnv, planFromConfigScript, planFromRecipeFiles, planFromStartScript, cloneRecipe } from "./recipe.js";
export { RSRYNC_KEEP_ON_SPARK, rsyncRecipe, ensureWeightsHome, seedWeights } from "./sync.js";
export { readServedModel, readPreflight, preflightDeploy, stopPortHolder, waitForMemory } from "./preflight.js";
export { waitForEngine, smokeChat, parseSmokeOutput } from "./verify.js";

