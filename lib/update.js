/**
 * Aligning a deployed recipe with its upstream.
 *
 * The Spark copy is not a git checkout on purpose — `.git` is excluded from the
 * sync — so upstream only exists on the Mac side. An update therefore runs the
 * same two steps a deploy does: pull the Mac clone, then re-sync it. The Spark's
 * own `.env` and weights cache are excluded from the sync, so an update never
 * touches them.
 *
 * Nothing is restarted implicitly: a changed `start.sh` is reported and the
 * caller decides (the page asks, the tool takes a flag).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cloneRecipe, rsyncRecipe, waitForEngine } from "./deploy.js";
import { localExec, sshExec } from "./spark.js";

const shq = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

/** Files whose change means the running engine is serving stale code. */
const RESTART_SENSITIVE = /(^|\/)(start\.sh|stop\.sh|docker-compose\.ya?ml|compose\.ya?ml|Dockerfile.*|scripts\/.*)$/;

/**
 * Does this set of upstream changes require a restart to take effect?
 * A README or a test file does not; the start script or a compose file does.
 */
export function needsRestart(files) {
  return (files ?? []).some((file) => RESTART_SENSITIVE.test(String(file)));
}

function gitEnv(proxy) {
  return {
    GIT_TERMINAL_PROMPT: "0",
    ...(proxy ? { http_proxy: proxy, https_proxy: proxy, ALL_PROXY: proxy } : {}),
  };
}

/** Where this recipe's Mac-side checkout lives. */
export function cloneDirFor(model) {
  const dir = String(model?.dir ?? "");
  const leaf = path.basename(dir);
  const repo = leaf === "recipe" ? path.basename(path.dirname(dir)) : leaf;
  return path.join(os.homedir(), ".dsh", "spark-dash", "recipes", repo);
}

/**
 * What upstream has that this deployment does not.
 * @returns {Promise<{ok: boolean, error?: string, behind: number, commits: string[], files: string[],
 *   needsRestart: boolean, macDir: string, cloned: boolean}>}
 */
export async function checkUpstream(host, model, { proxy, timeoutMs = 300_000 } = {}) {
  void host;
  const macDir = cloneDirFor(model);
  let cloned = false;
  if (!fs.existsSync(path.join(macDir, ".git"))) {
    // Deployed before this Mac ever had a checkout: clone now, change nothing.
    const clone = await cloneRecipe({ url: model.url, dir: macDir, proxy, timeoutMs });
    if (!clone.ok) return { ok: false, error: clone.log, behind: 0, commits: [], files: [], needsRestart: false, macDir, cloned: false };
    cloned = true;
  }
  const fetch = await localExec("git", ["-C", macDir, "-c", "http.version=HTTP/1.1", "fetch", "origin", "--prune"], {
    timeoutMs,
    env: gitEnv(proxy),
  });
  if (!fetch.ok) {
    return { ok: false, error: (fetch.stderr || fetch.stdout).trim().slice(-400) || "git fetch failed", behind: 0, commits: [], files: [], needsRestart: false, macDir, cloned };
  }
  const remoteRef = ((await localExec("git", ["-C", macDir, "rev-parse", "--abbrev-ref", "origin/HEAD"], { timeoutMs: 30_000 })).stdout || "").trim() || "origin/main";
  const count = await localExec("git", ["-C", macDir, "rev-list", "--count", `HEAD..${remoteRef}`], { timeoutMs: 30_000 });
  const behind = Number((count.stdout || "").trim()) || 0;
  const log = await localExec("git", ["-C", macDir, "log", `HEAD..${remoteRef}`, "--oneline", "-8"], { timeoutMs: 30_000 });
  const names = await localExec("git", ["-C", macDir, "diff", "--name-only", `HEAD..${remoteRef}`], { timeoutMs: 30_000 });
  const files = String(names.stdout ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  return {
    ok: true,
    behind,
    commits: String(log.stdout ?? "").split("\n").map((line) => line.trim()).filter(Boolean),
    files,
    needsRestart: needsRestart(files),
    macDir,
    cloned,
  };
}

/**
 * Pull the Mac clone to upstream and re-sync it to the Spark.
 *
 * @param {object} input {host, model, restart?, proxy?}
 * @param {{onStage?: Function}} hooks
 */
export async function updateRecipe(input, { onStage = () => {} } = {}) {
  const { host, model, restart = false, proxy } = input ?? {};
  if (!host?.host) return { ok: false, error: "no host" };
  if (!model?.dir) return { ok: false, error: "no recipe directory on record" };

  const before = await checkUpstream(host, model, { proxy });
  onStage({
    name: "compare",
    ok: before.ok,
    detail: before.ok ? `${before.behind} commit(s) behind${before.cloned ? " (clone created)" : ""}` : before.error,
  });
  if (!before.ok) return { ok: false, error: before.error };

  if (before.behind > 0) {
    const pull = await localExec("git", ["-C", before.macDir, "-c", "http.version=HTTP/1.1", "pull", "--ff-only"], {
      timeoutMs: 300_000,
      env: gitEnv(proxy),
    });
    onStage({ name: "pull", ok: pull.ok, detail: pull.ok ? "fast-forwarded the Mac checkout" : (pull.stderr || pull.stdout).slice(-300) });
    if (!pull.ok) return { ok: false, error: (pull.stderr || pull.stdout).trim().slice(-400) };
  }

  // Keep the recipe's own classification across the sync.
  if (model.kind) {
    try {
      fs.writeFileSync(path.join(before.macDir, ".sparkdash-kind"), `${model.kind}\n`, "utf8");
    } catch {
      /* a read-only checkout is not fatal */
    }
  }

  const rsync = await rsyncRecipe({ host, localDir: before.macDir, remoteDir: model.dir });
  onStage({ name: "sync", ok: rsync.ok, detail: rsync.ok ? model.dir : rsync.log });
  if (!rsync.ok) return { ok: false, error: rsync.log, behind: before.behind, needsRestart: before.needsRestart };

  const summary = {
    behind: before.behind,
    commits: before.commits,
    files: before.files,
    needsRestart: before.needsRestart,
    synced: true,
  };
  if (!restart) return { ok: true, ...summary, restarted: false };

  const launch = await sshExec(
    host,
    `cd ${shq(model.dir)} && LC_ALL=C HF_ENDPOINT=https://hf-mirror.com HF_HUB_DISABLE_XET=1 ` +
      `setsid nohup ./start.sh restart > start.log 2>&1 < /dev/null & echo $! > .start.pid; echo started`,
    { timeoutMs: 60_000 }
  );
  onStage({ name: "restart", ok: launch.ok, detail: launch.ok ? "start.sh restart launched" : (launch.stderr ?? "").slice(-200) });
  if (!launch.ok) return { ok: false, error: launch.stderr?.slice(-300) || "restart failed", ...summary };

  const ready = await waitForEngine({
    host,
    port: Number(model.port) || 8888,
    containerName: model.containerName || null,
    recipeDir: model.dir,
    timeoutMs: 20 * 60_000,
  });
  onStage({ name: "ready", ok: ready.ok, detail: ready.ok ? `:${model.port} → 200` : `${ready.error}${ready.logTail ? ` | ${ready.logTail}` : ""}` });
  return { ok: ready.ok, ...summary, restarted: ready.ok, error: ready.ok ? undefined : ready.error };
}
