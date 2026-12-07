/**
 * Deploy a model recipe onto the Spark, from a GitHub link.
 *
 * The Spark cannot reach GitHub on this network, so the recipe is cloned here on
 * the Mac (through the configured proxy, with GitHub mirrors as the fallback)
 * and rsynced over SSH. The recipe's own `start.sh` then pulls weights from the
 * hf-mirror and starts the engine; this module only drives it and proves the
 * result: a port that answers `/v1/models` and one real completion.
 *
 * Everything is idempotent enough to re-run: an existing checkout is reused, an
 * already-running engine is detected instead of started twice.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { localExec, sshExec } from "./spark.js";

export const GITHUB_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\.git)?$/;
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;

/** GitHub mirrors tried only after a direct clone fails. */
export const CLONE_MIRRORS = ["https://gh-proxy.com/", "https://ghfast.top/", "https://ghproxy.net/"];

export function planFromEnv(text) {
  const get = (key) => {
    const match = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*)$`, "m").exec(text);
    if (!match) return null;
    return match[1].trim().replace(/^["']|["']$/g, "");
  };
  const port = Number(get("PORT") ?? get("HOST_PORT") ?? get("SERVED_PORT") ?? get("API_PORT"));
  return {
    model: get("MODEL") ?? get("MODEL_ID") ?? get("HF_MODEL"),
    revision: get("MODEL_REVISION") ?? get("REVISION"),
    image: get("IMAGE") ?? get("DOCKER_IMAGE"),
    servedModelName: get("SERVED_MODEL_NAME") ?? get("SERVED_NAME"),
    contextLength: Number(get("MAX_MODEL_LEN") ?? get("CONTEXT_LENGTH") ?? get("MAX_CONTEXT")) || null,
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : null,
    containerName: get("CONTAINER_NAME"),
  };
}

/** start.sh is the fallback plan source when a recipe has no .env.example. */
export function planFromStartScript(text) {
  const model = /--served-model-name[= ]+["']?([A-Za-z0-9._:/-]+)/.exec(text);
  const port = /(?:-p|--port)[= ]+["']?(?:[0-9.:]+:)?(\d{2,5})/.exec(text);
  const ctx = /--max-model-len[= ]+(\d+)/.exec(text);
  return {
    model: null,
    revision: null,
    image: null,
    servedModelName: model ? model[1] : null,
    contextLength: ctx ? Number(ctx[1]) : null,
    port: port ? Number(port[1]) : null,
    containerName: null,
  };
}

function slugFor(url) {
  const name = url.replace(/\.git$/, "").split("/").pop();
  return SLUG_RE.test(name) ? name : null;
}

/**
 * Clone the recipe on this Mac. Direct first (with the proxy), then the mirrors.
 * @returns {Promise<{ok: boolean, dir: string, how: string, log: string}>}
 */
export async function cloneRecipe({ url, dir, proxy, timeoutMs = 300_000 }) {
  if (!GITHUB_URL_RE.test(url)) return { ok: false, dir, how: "none", log: "only https://github.com/<owner>/<repo> links are accepted" };
  if (fs.existsSync(path.join(dir, ".git"))) {
    const pull = await localExec("git", ["-C", dir, "pull", "--ff-only"], {
      timeoutMs,
      env: proxy ? { http_proxy: proxy, https_proxy: proxy, ALL_PROXY: proxy } : {},
    });
    return { ok: pull.ok, dir, how: "pull", log: (pull.stdout + pull.stderr).slice(-800) };
  }
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const attempts = [{ label: "direct", target: url }];
  for (const mirror of CLONE_MIRRORS) attempts.push({ label: mirror, target: mirror + url });
  const notes = [];
  for (const attempt of attempts) {
    const args = ["-c", "http.version=HTTP/1.1", "clone", "--depth", "1", attempt.target, dir];
    const res = await localExec("git", args, {
      timeoutMs,
      env: {
        GIT_TERMINAL_PROMPT: "0",
        ...(proxy ? { http_proxy: proxy, https_proxy: proxy, ALL_PROXY: proxy } : {}),
      },
    });
    if (res.ok) return { ok: true, dir, how: attempt.label, log: (res.stdout + res.stderr).slice(-800) };
    notes.push(`${attempt.label}: ${(res.stderr || res.stdout).trim().split("\n").pop()}`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return {
    ok: false,
    dir,
    how: "none",
    log: `clone failed. ${notes.join(" | ")} — a private or misspelled repository also looks like this.`,
  };
}

function shq(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/** Push the checkout to the Spark through rsync (same host it will run on). */
export async function rsyncRecipe({ host, localDir, remoteDir, timeoutMs = 600_000 }) {
  const target = `${host.user}@${host.host}:${remoteDir.replace(/\/$/, "")}/`;
  const sshCmd = ["ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new"];
  if (host.port) sshCmd.push("-p", String(host.port));
  if (host.keyPath) sshCmd.push("-i", host.keyPath);
  const args = [
    "-a",
    "--delete",
    "--exclude",
    ".git",
    "--exclude",
    ".DS_Store",
    "-e",
    sshCmd.join(" "),
    `${localDir.replace(/\/$/, "")}/`,
    target,
  ];
  const mk = await sshExec(host, `mkdir -p ${shq(remoteDir)}`);
  if (!mk.ok) return { ok: false, log: mk.stderr || "cannot create the remote directory" };
  const res = await localExec("rsync", args, { timeoutMs });
  return { ok: res.ok, log: (res.stdout + res.stderr).slice(-800) };
}

/** Poll the engine on the Spark until /v1/models answers 200. */
export async function waitForEngine({ host, port, timeoutMs = 20 * 60_000, intervalMs = 10_000, onTick }) {
  const deadline = Date.now() + timeoutMs;
  let last = "not started";
  while (Date.now() < deadline) {
    const res = await sshExec(
      host,
      `curl -fsS -m 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:${port}/v1/models 2>/dev/null || echo 000`,
      { timeoutMs: 20_000 }
    );
    last = (res.stdout || "").trim() || "000";
    onTick?.(last);
    if (last === "200") return { ok: true, code: 200 };
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return { ok: false, code: last === "200" ? 200 : null, error: `engine did not answer on :${port} within ${Math.round(timeoutMs / 60_000)} min` };
}

/** One real completion — the cheapest proof the deployment works. */
export async function smokeChat({ host, port, model, timeoutMs = 180_000 }) {
  const body = JSON.stringify({
    model,
    messages: [{ role: "user", content: "In one short sentence, what is a large language model?" }],
    max_tokens: 256,
    temperature: 0,
  });
  const cmd =
    `curl -sS -m 150 -H 'Content-Type: application/json' -d ${shq(body)} ` +
    `-w '\\n%{http_code}' http://127.0.0.1:${port}/v1/chat/completions 2>/dev/null || true`;
  const res = await sshExec(host, cmd, { timeoutMs });
  const lines = String(res.stdout ?? "").trimEnd().split("\n");
  const code = Number(lines.at(-1));
  const payload = lines.slice(0, -1).join("\n");
  if (code !== 200) return { ok: false, code: Number.isFinite(code) ? code : null, error: payload.slice(0, 300) || "no HTTP code" };
  try {
    const json = JSON.parse(payload);
    const content = json.choices?.[0]?.message?.content ?? json.choices?.[0]?.message?.reasoning_content ?? "";
    return { ok: Boolean(content), code, reply: String(content).slice(0, 160) };
  } catch {
    return { ok: false, code, error: `response is not JSON: ${payload.slice(0, 200)}` };
  }
}

/**
 * The whole pipeline.
 * @returns {Promise<object>} stages + the endpoint to use afterwards
 */
export async function deployFromGithub(input, { onProgress = () => {} } = {}) {
  const { url, host, config = {} } = input ?? {};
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
  try {
    const envExample = path.join(localDir, ".env.example");
    plan = fs.existsSync(envExample) ? planFromEnv(fs.readFileSync(envExample, "utf8")) : {};
    if (!plan.servedModelName || !plan.port) {
      const startScript = path.join(localDir, "start.sh");
      if (fs.existsSync(startScript)) plan = { ...planFromStartScript(fs.readFileSync(startScript, "utf8")), ...dropEmpty(plan) };
    }
    const envFile = path.join(localDir, ".env");
    if (!fs.existsSync(envFile) && fs.existsSync(path.join(localDir, ".env.example"))) {
      fs.copyFileSync(path.join(localDir, ".env.example"), envFile);
    }
  } catch (error) {
    stage("plan", false, error.message);
    return { ok: false, slug, stages, error: `cannot read the recipe's plan: ${error.message}` };
  }
  stage("plan", true, JSON.stringify(plan));

  const rsync = await rsyncRecipe({ host, localDir, remoteDir });
  stage("rsync", rsync.ok, rsync.ok ? remoteDir : rsync.log);
  if (!rsync.ok) return { ok: false, slug, stages, error: rsync.log };

  const port = Number(plan.port) || 8888;
  const start = await sshExec(
    host,
    `mkdir -p ${shq(`${deployRoot}/${slug}`)} && cd ${shq(remoteDir)} && ` +
      `LC_ALL=C SKIP_PULL=1 HF_ENDPOINT=https://hf-mirror.com HF_HUB_DISABLE_XET=1 ` +
      `nohup ./start.sh > ../start.log 2>&1 & echo started`,
    { timeoutMs: 60_000 }
  );
  stage("start", start.ok, start.ok ? `start.sh launched (port ${port})` : start.stderr);
  if (!start.ok) return { ok: false, slug, stages, error: start.stderr };

  const ready = await waitForEngine({ host, port, timeoutMs: config.readyTimeoutMs ?? 20 * 60_000 });
  const logTail = await sshExec(host, `tail -c 1200 ${shq(`${deployRoot}/${slug}/start.log`)} 2>/dev/null || true`);
  stage("ready", ready.ok, ready.ok ? `:${port} → 200` : `${ready.error} | ${logTail.stdout.trim().slice(-500)}`);
  if (!ready.ok) return { ok: false, slug, stages, error: ready.error };

  let servedModel = plan.servedModelName;
  if (!servedModel) {
    const models = await sshExec(host, `curl -fsS -m 8 http://127.0.0.1:${port}/v1/models`);
    try {
      servedModel = JSON.parse(models.stdout).data?.[0]?.id ?? null;
    } catch {
      servedModel = null;
    }
  }
  const smoke = await smokeChat({ host, port, model: servedModel ?? "default" });
  stage("smoke", smoke.ok, smoke.ok ? smoke.reply : smoke.error ?? "no reply");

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
