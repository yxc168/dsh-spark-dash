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
import { loadDeployProfile, preflightVerdict } from "./deployProfile.js";

export const GITHUB_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\.git)?$/;
const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;

/**
 * Paths a sync must never delete on the Spark, even with `--delete`: the weights
 * cache, the hand-managed `.env`, and runtime droppings.
 */
export const RSRYNC_KEEP_ON_SPARK = Object.freeze([
  ".git",
  ".DS_Store",
  ".env",
  ".cache",
  "*.log",
  ".state",
  ".spark-recipe.json",
  ".build",
]);

/** GitHub mirrors tried only after a direct clone fails. */
export const CLONE_MIRRORS = ["https://gh-proxy.com/", "https://ghfast.top/", "https://ghproxy.net/"];

const KEY_ALIASES = {
  model: ["MODEL", "MODEL_ID", "HF_MODEL", "MODEL_NAME"],
  revision: ["MODEL_REVISION", "REVISION"],
  dflashModel: ["DFLASH_MODEL", "DRAFTER_MODEL"],
  image: ["IMAGE", "DOCKER_IMAGE", "CONTAINER_IMAGE"],
  servedModelName: ["SERVED_MODEL_NAME", "SERVED_NAME", "SERVED_NAME_ID"],
  contextLength: ["MAX_MODEL_LEN", "CONTEXT_LENGTH", "CONTEXT", "MAX_CONTEXT", "MAX_CONTEXT_LEN"],
  port: ["PORT", "HOST_PORT", "SERVED_PORT", "API_PORT", "LISTEN_PORT"],
  containerName: ["CONTAINER_NAME", "NAME"],
  minAvailGiB: ["MIN_AVAIL_GIB", "MIN_MEM_GIB", "MIN_MEMORY_GIB"],
  kvDtype: ["KV_CACHE_DTYPE", "KV_DTYPE"],
  kv: ["KV"],
  quantization: ["QUANTIZATION", "QUANT"],
  modelPrecision: ["MODEL_PRECISION"],
  dtype: ["DTYPE"],
};

/** `${VAR:-default}` / `${VAR-default}` → the default, so config.sh is readable too. */
function unwrapShellDefault(raw) {
  const value = String(raw ?? "").trim().replace(/^["']|["']$/g, "");
  const shellDefault = /^\$\{[A-Za-z0-9_]+:?-([^}]*)\}$/.exec(value);
  return (shellDefault ? shellDefault[1] : value).trim().replace(/^["']|["']$/g, "");
}

/**
 * Read one env-style file. Handles both `KEY=value` and the `${VAR:-default}`
 * form that recipe `scripts/config.sh` files use.
 */
export function planFromEnv(text) {
  const read = (keys) => {
    for (const key of keys) {
      const match = new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=\\s*(.*)$`, "m").exec(text);
      if (!match) continue;
      const value = unwrapShellDefault(match[1]);
      if (value !== "") return value;
    }
    return null;
  };
  const port = Number(read(KEY_ALIASES.port));
  const context = Number(read(KEY_ALIASES.contextLength));
  const minAvail = Number(read(KEY_ALIASES.minAvailGiB));
  return {
    model: read(KEY_ALIASES.model),
    dflashModel: read(KEY_ALIASES.dflashModel),
    revision: read(KEY_ALIASES.revision),
    image: read(KEY_ALIASES.image),
    servedModelName: read(KEY_ALIASES.servedModelName),
    contextLength: Number.isFinite(context) && context > 0 ? context : null,
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : null,
    containerName: read(KEY_ALIASES.containerName),
    minAvailGiB: Number.isFinite(minAvail) && minAvail > 0 ? minAvail : null,
    kvDtype: read(KEY_ALIASES.kvDtype),
    kv: read(KEY_ALIASES.kv),
    quantization: read(KEY_ALIASES.quantization),
    modelPrecision: read(KEY_ALIASES.modelPrecision),
    dtype: read(KEY_ALIASES.dtype),
  };
}

/**
 * Merge the plan hints a recipe ships. Recipes disagree on where they keep them:
 * a `.env.example`, a `scripts/config.sh` of `${VAR:-default}` lines, or nothing
 * but the `docker run` flags inside `start.sh`.
 * @returns {{plan: object, sources: string[]}}
 */
/**
 * Ask the recipe itself what it would serve. `scripts/config.sh` resolves its
 * defaults in shell (`${VAR:-default}`, `if CYBER=1`, `case $MODEL_PRECISION`),
 * so text matching picks the wrong branch; sourcing the file is the only reading
 * that matches what `start.sh` will actually do.
 * @returns {{plan: object|null, error: string|null}}
 */
export async function planFromConfigScript(dir) {
  const candidates = ["scripts/config.sh", "config.sh", "env.sh"];
  const file = candidates.map((name) => path.join(dir, name)).find((candidate) => fs.existsSync(candidate));
  if (!file) return { plan: null, error: null };
  const rel = path.relative(dir, file);
  const program =
    `set -a; . ./${rel} >/dev/null 2>&1 || exit 3; set +a; ` +
    `printf '%s\\n' "$MODEL_ID" "$MODEL" "$SERVED_NAME" "$SERVED_MODEL_NAME" "$PORT" "$CONTEXT" "$MAX_MODEL_LEN" "$IMAGE" "$CONTAINER_NAME" ` +
    `"$MIN_AVAIL_GIB" "$KV_CACHE_DTYPE" "$KV" "$QUANTIZATION" "$MODEL_PRECISION" "$DTYPE"`;
  const res = await localExec("bash", ["--noprofile", "--norc", "-c", program], { cwd: dir, timeoutMs: 15_000 });
  if (!res.ok) return { plan: null, error: (res.stderr || res.stdout).trim().slice(-300) || "config.sh failed" };
  const [
    modelId, model, servedName, servedModel, port, context, maxModelLen, image, containerName,
    minAvail, kvDtype, kv, quantization, modelPrecision, dtype,
  ] = res.stdout.split("\n").map((line) => line.trim());
  const portNumber = Number(port);
  const contextNumber = Number(context || maxModelLen);
  const minAvailNumber = Number(minAvail);
  return {
    plan: {
      model: modelId || model || null,
      revision: null,
      image: image || null,
      servedModelName: servedName || servedModel || null,
      contextLength: Number.isFinite(contextNumber) && contextNumber > 0 ? contextNumber : null,
      port: Number.isInteger(portNumber) && portNumber > 0 && portNumber < 65536 ? portNumber : null,
      containerName: containerName || null,
      minAvailGiB: Number.isFinite(minAvailNumber) && minAvailNumber > 0 ? minAvailNumber : null,
      kvDtype: kvDtype || null,
      kv: kv || null,
      quantization: quantization || null,
      modelPrecision: modelPrecision || null,
      dtype: dtype || null,
    },
    error: null,
  };
}

/**
 * Merge the plan hints a recipe ships: the recipe's own config.sh first (it
 * resolves conditional defaults in shell), then plain env files, then the docker
 * flags in start.sh.
 * @returns {Promise<{plan: object, sources: string[]}>}
 */
export async function planFromRecipeFiles(dir) {
  const candidates = [".env.example", ".env"];
  const found = [];
  let plan = {
    model: null,
    dflashModel: null,
    revision: null,
    image: null,
    servedModelName: null,
    contextLength: null,
    port: null,
    containerName: null,
    minAvailGiB: null,
    kvDtype: null,
    kv: null,
    quantization: null,
    modelPrecision: null,
    dtype: null,
  };
  // 1. The recipe's own shell config wins: it knows which branch is the default.
  const evaluated = await planFromConfigScript(dir);
  if (evaluated.plan) {
    for (const key of Object.keys(plan)) if (evaluated.plan[key] != null) plan[key] = evaluated.plan[key];
    found.push("config.sh");
  }

  // 2. Then the plain env files.
  for (const name of candidates) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    const parsed = planFromEnv(fs.readFileSync(file, "utf8"));
    let used = false;
    for (const key of Object.keys(plan)) {
      if (plan[key] == null && parsed[key] != null) {
        plan[key] = parsed[key];
        used = true;
      }
    }
    if (used) found.push(name);
  }
  if (plan.servedModelName == null || plan.port == null) {
    const startScript = path.join(dir, "start.sh");
    if (fs.existsSync(startScript)) {
      const flags = planFromStartScript(fs.readFileSync(startScript, "utf8"));
      for (const key of Object.keys(plan)) {
        if (plan[key] == null && flags[key] != null) plan[key] = flags[key];
      }
      found.push("start.sh");
    }
  }
  return { plan, sources: [...new Set(found)] };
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
  // `--delete` keeps the remote copy equal to the checkout, so anything the Spark
  // owns must be excluded: without `.cache` a re-sync would delete tens of GB of
  // weights, and without `.env` it would wipe the hand-managed port/context pins.
  const KEEP_ON_SPARK = RSRYNC_KEEP_ON_SPARK;
  const args = [
    "-a",
    "--delete",
    ...KEEP_ON_SPARK.flatMap((pattern) => ["--exclude", pattern]),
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

/**
 * Poll the engine on the Spark until /v1/models answers 200.
 *
 * `containerName` turns a twenty-minute wait into a fast, honest failure: a
 * recipe that dies in its own preflight (weights missing, bad image, port taken)
 * never creates the container, so after two quiet ticks we stop instead of
 * waiting for an engine that was never launched.
 */
/** GET /v1/models → the first served model id, or null. */
async function readServedModel(host, port) {
  const res = await sshExec(host, `curl -fsS -m 8 http://127.0.0.1:${port}/v1/models 2>/dev/null`, { timeoutMs: 20_000 });
  if (!res.ok) return null;
  try {
    return JSON.parse(String(res.stdout ?? "")).data?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Facts the deploy gate needs (REQ-036): memory headroom, the port's current
 * occupant, disk, image presence and the biggest memory holders. Read-only.
 */
export async function readPreflight({ host, plan = {} }) {
  const port = Number(plan.port) || 8888;
  const image = plan.image ? shq(plan.image) : "''";
  const script = `
P=${port}
IMG=${image}
MEM=$(awk '/^MemAvailable:/{printf "%.1f", $2/1048576}' /proc/meminfo 2>/dev/null)
DISK=$(df -Pk "$HOME" 2>/dev/null | awk 'NR==2{printf "%.1f", $4/1048576}')
IMG_PRESENT=0
[ -n "$IMG" ] && docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -Fx "$IMG" >/dev/null && IMG_PRESENT=1
PORT_USED=0
ss -ltn 2>/dev/null | grep -q ":$P " && PORT_USED=1
SERVED=""
if [ "$PORT_USED" = "1" ]; then
  SERVED=$(curl -fsS -m 5 "http://127.0.0.1:$P/v1/models" 2>/dev/null | sed -n 's/.*"id": *"\\([^"]*\\)".*/\\1/p' | head -1)
fi
HOLDERS=$(docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' 2>/dev/null | head -3 | tr '\n' '|')
printf 'MEM_GIB=%s\nDISK_FREE_GIB=%s\nIMAGE_PRESENT=%s\nPORT=%s\nPORT_USED=%s\nSERVED=%s\nHOLDERS=%s\n' "$MEM" "$DISK" "$IMG_PRESENT" "$P" "$PORT_USED" "$SERVED" "$HOLDERS"
`;
  const res = await sshExec(host, script, { timeoutMs: 60_000 });
  const kv = {};
  for (const line of String(res.stdout ?? "").split("\n")) {
    const idx = line.indexOf("=");
    if (idx > 0) kv[line.slice(0, idx)] = line.slice(idx + 1);
  }
  return {
    ok: res.ok,
    error: res.ok ? null : String(res.stderr ?? "").trim().slice(0, 300) || "ssh failed",
    memory: {
      availableGiB: Number(kv.MEM_GIB),
      holders: String(kv.HOLDERS ?? "").split("|").map((value) => value.trim()).filter(Boolean),
    },
    disk: { freeGiB: Number(kv.DISK_FREE_GIB) },
    image: { name: plan.image ?? null, present: kv.IMAGE_PRESENT === "1" },
    port: { number: Number(kv.PORT) || port, used: kv.PORT_USED === "1", servedModel: kv.SERVED || null },
  };
}

/** preflight facts + the preset verdict, in one call the panel and an LLM both use. */
export async function preflightDeploy({ host, plan = {}, profile = loadDeployProfile(), stopFirst = false }) {
  const facts = await readPreflight({ host, plan });
  if (!facts.ok) {
    return { ok: false, blockers: [`preflight 读取失败：${facts.error}`], warnings: [], detail: `preflight 读取失败：${facts.error}`, facts };
  }
  // Who is serving this port right now? The catalog knows each recipe's
  // container name, including host-network containers whose `docker ps` port
  // column is empty.
  let stopper = null;
  if (facts.port.used) {
    try {
      const { scanModels } = await import("./catalog.js");
      const scan = await scanModels(host);
      const match = (scan.models ?? []).find(
        (model) => Number(model.port) === Number(facts.port.number) && model.running && model.containerName
      );
      if (match) stopper = { container: match.containerName, model: match.servedModelName || match.containerName };
    } catch {
      stopper = null;
    }
  }
  const verdict = preflightVerdict({ plan, ...facts, profile, stopper, stopFirst });
  const holders = facts.memory.holders.length ? `（占用：${facts.memory.holders.join("、")}）` : "";
  const stopping = stopFirst && stopper ? ` · 将先停掉「${stopper.model}」` : "";
  const detail = verdict.ok
    ? `可部署 · 内存 ${Number(facts.memory.availableGiB || 0).toFixed(1)} GiB / 需 ${verdict.requiredGiB} GiB${holders} · 端口 ${facts.port.number} ${facts.port.used ? `被「${facts.port.servedModel || "未知引擎"}」占用` : "空闲"}${stopping}${verdict.warnings.length ? ` · 注意：${verdict.warnings.join("；")}` : ""}`
    : verdict.blockers.join("；");
  return { ...verdict, facts, stopper, detail };
}

/**
 * Stop whatever serves the port so a bigger recipe can take the memory and the
 * port. Only called after the owner confirmed "stop the old one, deploy the new".
 */
export async function stopPortHolder({ host, port, stopper = null }) {
  const parts = [];
  if (stopper?.container) {
    parts.push(
      `docker stop ${shq(stopper.container)} >/dev/null 2>&1; docker rm ${shq(stopper.container)} >/dev/null 2>&1; echo stopped ${shq(stopper.container)}`
    );
  }
  if (port) {
    parts.push(
      `for C in $(docker ps --format '{{.Names}}\t{{.Ports}}' 2>/dev/null | awk -F'\t' 'index($2, ":${port}->")>0 {print $1}'); do docker stop "$C" >/dev/null 2>&1; echo "evicted $C"; done`
    );
  }
  if (parts.length === 0) return { ok: false, detail: "no engine identified on the port" };
  const res = await sshExec(host, parts.join("; "), { timeoutMs: 90_000 });
  return { ok: res.ok, detail: String(res.stdout ?? res.stderr ?? "").trim().slice(0, 300) || "stopped" };
}

/** Wait until stopping the old engine actually frees the memory the recipe needs. */
export async function waitForMemory(host, requiredGiB, { timeoutMs = 180_000, intervalMs = 5_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await sshExec(host, "awk '/^MemAvailable:/{printf \"%.1f\", $2/1048576}' /proc/meminfo", { timeoutMs: 15_000 });
    last = Number(String(res.stdout ?? "").trim());
    if (Number.isFinite(last) && last >= Number(requiredGiB)) return { ok: true, availableGiB: last };
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return { ok: false, availableGiB: last, error: `停掉旧引擎后内存仍只有 ${last ?? "?"} GiB，需 ${requiredGiB} GiB` };
}

/**
 * Wait for the engine this recipe started -- not merely for *an* engine on the
 * port. A 200 from the previous engine (REQ-035) used to count as success.
 */
export async function waitForEngine({
  host,
  port,
  containerName = null,
  recipeDir = null,
  expectedModel = null,
  timeoutMs = 20 * 60_000,
  intervalMs = 10_000,
  onTick,
}) {
  const deadline = Date.now() + timeoutMs;
  let last = "not started";
  let lastWrongModel = null;
  let ticks = 0;
  while (Date.now() < deadline) {
    const res = await sshExec(
      host,
      `curl -fsS -m 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:${port}/v1/models 2>/dev/null || echo 000`,
      { timeoutMs: 20_000 }
    );
    last = (res.stdout || "").trim() || "000";
    ticks += 1;
    onTick?.(last);
    if (last === "200") {
      if (!expectedModel) return { ok: true, code: 200, model: null };
      // A 200 alone is not proof: the previous engine still on this port answers
      // too. Only the recipe's own served name counts (REQ-035).
      const served = await readServedModel(host, port);
      if (served === expectedModel) return { ok: true, code: 200, model: served };
      lastWrongModel = served;
    }

    if (containerName && ticks >= 2) {
      const probe = await sshExec(
        host,
        `docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fx ${shq(containerName)} >/dev/null && echo C1 || echo C0; ` +
          (recipeDir
          ? `P=${shq(`${recipeDir}/../start.pid`)}; [ -f "$P" ] && kill -0 "$(cat "$P")" 2>/dev/null && echo P1 || echo P0; `
          : "echo P0; ") +
          (recipeDir ? `tail -c 300 ${shq(`${recipeDir}/../start.log`)} 2>/dev/null | tr '\n' ' '` : "true"),
        { timeoutMs: 25_000 }
      );
      const out = String(probe.stdout ?? "");
      const containerPresent = /^C1$/m.test(out);
      const scriptAlive = /^P1$/m.test(out);
      const logTail = out.split("\n").slice(2).join(" ").trim().slice(-400);
      // No container and no script: either the script died in its preflight or it
      // was never launched — waiting for an engine that does not exist helps nobody.
      if (!containerPresent && !scriptAlive) {
        return {
          ok: false,
          code: null,
          early: true,
          logTail,
          error: `start.sh finished before creating container "${containerName}" — no engine was launched${logTail ? `: ${logTail}` : ""}`,
        };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  const wrong = lastWrongModel ? `；端口返回的模型是「${lastWrongModel}」，不是配方要求的「${expectedModel}」` : "";
  return { ok: false, code: last === "200" ? 200 : null, error: `engine did not answer on :${port} within ${Math.round(timeoutMs / 60_000)} min${wrong}` };
}

/**
 * One real completion — the cheapest proof the deployment works.
 *
 * The body goes to a temp file and the status code is printed on its own line:
 * embedding `%{http_code}` in a `-w` format would glue it to the JSON body, and a
 * quoted `\n` reaches curl literally rather than as a newline.
 */
export async function smokeChat({ host, port, model, timeoutMs = 180_000 }) {
  const body = JSON.stringify({
    model,
    messages: [{ role: "user", content: "In one short sentence, what is a large language model?" }],
    max_tokens: 256,
    temperature: 0,
  });
  const cmd =
    `T=$(mktemp) || exit 1; ` +
    `C=$(curl -sS -m 150 -o "$T" -w '%{http_code}' -H 'Content-Type: application/json' ` +
    `-d ${shq(body)} http://127.0.0.1:${port}/v1/chat/completions 2>/dev/null || echo 000); ` +
    `printf '%s\\n' "$C"; cat "$T" 2>/dev/null; rm -f "$T"`;
  const res = await sshExec(host, cmd, { timeoutMs });
  const parsed = parseSmokeOutput(String(res.stdout ?? ""));
  if (!parsed.ok && parsed.code === null && parsed.error === "no HTTP code") {
    return { ...parsed, error: `engine did not answer (${res.stderr?.trim().slice(0, 200) || "no HTTP code"})` };
  }
  return parsed;
}

/**
 * Parse the smoke output: first line the HTTP status, every line after it the
 * response body. Pure, so the shape is pinned by a test rather than by a live
 * engine.
 * @param {string} text
 */
export function parseSmokeOutput(text) {
  const newline = text.indexOf("\n");
  const codeText = (newline < 0 ? text : text.slice(0, newline)).trim();
  const payload = newline < 0 ? "" : text.slice(newline + 1);
  const code = Number(codeText);
  if (!/^\d{3}$/.test(codeText)) {
    return { ok: false, code: null, error: "no HTTP code" };
  }
  if (code !== 200) return { ok: false, code, error: payload.slice(0, 300) || `HTTP ${code}` };
  try {
    const json = JSON.parse(payload);
    const message = json.choices?.[0]?.message ?? {};
    const content = message.content ?? message.reasoning_content ?? "";
    const reply = String(content).trim();
    return reply
      ? { ok: true, code, reply: reply.slice(0, 160), model: json.model ?? null }
      : { ok: false, code, error: "empty reply" };
  } catch {
    return { ok: false, code, error: `response is not JSON: ${payload.slice(0, 200)}` };
  }
}



/**
 * Give a recipe its own weights home: `<deployRoot>/<slug>/weights`, written into
 * the recipe's `.env` as `HF_CACHE`.
 *
 * One recipe, one folder: the weights sit next to the recipe instead of inside a
 * shared `~/.cache`, so deleting the recipe deletes exactly its own tree, and the
 * recipe checkout stays a pure git copy that a sync may prune.
 */
export async function ensureWeightsHome(host, { recipeDir, weightsDir }) {
  const script = `
D=${shq(recipeDir)}
W=${shq(weightsDir)}
mkdir -p "$W" || exit 1
cd "$D" || exit 1
if [ ! -f ./.env ] && [ -f ./.env.example ]; then cp ./.env.example ./.env; fi
touch ./.env
if grep -q '^HF_CACHE=' ./.env 2>/dev/null; then
  sed -i "s#^HF_CACHE=.*#HF_CACHE=$W#" ./.env
else
  printf 'HF_CACHE=%s\\n' "$W" >> ./.env
fi
grep -q '^HF_HUB_OFFLINE=' ./.env 2>/dev/null || printf 'HF_HUB_OFFLINE=1\\n' >> ./.env
grep -E '^(HF_CACHE|HF_HUB_OFFLINE)=' ./.env | tr '\\n' ' '
`;
  const res = await sshExec(host, script, { timeoutMs: 120_000 });
  return { ok: res.ok, weightsDir, detail: String(res.stdout ?? res.stderr ?? "").trim().slice(0, 200) };
}

/**
 * Seed a recipe's weights cache from a cache that already holds the same model.
 *
 * One recipe, one folder: the copy lands in this recipe's own `HF_CACHE`, so
 * deleting the recipe deletes exactly its own tree. The copy is a hardlink copy
 * when the filesystem allows it (instant, no extra space, and unlinking one side
 * leaves the other intact), falling back to a real byte copy.
 *
 * @param {object} host
 * @param {{recipeDir: string, repos: string[]}} input
 */
export async function seedWeights(host, { recipeDir, repos }) {
  const list = [...new Set((repos ?? []).map((r) => String(r ?? "").trim()).filter((r) => /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(r)))];
  if (list.length === 0) return { ok: true, seeded: [], present: [], missing: [], detail: "no model repo to seed" };
  const script = `
D=${shq(recipeDir)}
(
  cd "$D" 2>/dev/null || exit 0
  set -a
  [ -f ./.env ] && . ./.env >/dev/null 2>&1
  [ -f ./scripts/config.sh ] && . ./scripts/config.sh >/dev/null 2>&1
  set +a
  HK="\${HF_CACHE:-$HOME/.cache/huggingface}"
  mkdir -p "$HK/hub" 2>/dev/null
  for REPO in ${list.map((r) => shq(r)).join(" ")}; do
    NAME=models--$(printf '%s' "$REPO" | sed 's#/#--#g')
    if [ -e "$HK/hub/$NAME" ]; then echo "PRESENT\t$REPO"; continue; fi
    SRC=""
    for C in "$HOME"/.cache/huggingface/hub "$HOME"/recipes/*/.cache/huggingface/hub "$HOME"/spark-deploy/*/recipe/.cache/huggingface/hub; do
      if [ -e "$C/$NAME" ]; then SRC="$C/$NAME"; break; fi
    done
    if [ -z "$SRC" ]; then echo "MISSING\t$REPO"; continue; fi
    cp -al "$SRC" "$HK/hub/$NAME" 2>/dev/null || cp -a "$SRC" "$HK/hub/$NAME" 2>/dev/null
    if [ -e "$HK/hub/$NAME" ]; then echo "SEEDED\t$REPO\t$SRC"; else echo "FAILED\t$REPO"; fi
  done
)
`;
  const res = await sshExec(host, script, { timeoutMs: 1_800_000 });
  const rows = String(res.stdout ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const pick = (tag) => rows.filter((line) => line.startsWith(tag + "\t")).map((line) => line.split("\t"));
  const seeded = pick("SEEDED").map(([, repo, from]) => ({ repo, from }));
  const present = pick("PRESENT").map(([, repo]) => repo);
  const missing = pick("MISSING").map(([, repo]) => repo);
  const detail = [
    seeded.length ? `${seeded.length} seeded from an existing cache` : null,
    present.length ? `${present.length} already in place` : null,
    missing.length ? `${missing.length} not on the box (the recipe will download)` : null,
  ].filter(Boolean).join(" · ") || "nothing to do";
  return { ok: res.ok, seeded, present, missing, detail };
}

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
      preflight: { blockers: pre.blockers, warnings: pre.warnings, facts: pre.facts ?? null, requiredGiB: pre.requiredGiB ?? null },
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
      preflight: { blockers: pre.blockers, warnings: pre.warnings, facts: pre.facts ?? null, requiredGiB: pre.requiredGiB ?? null },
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
