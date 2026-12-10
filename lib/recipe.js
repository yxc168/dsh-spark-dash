import fs from "node:fs";
import path from "node:path";
import { localExec } from "./spark.js";

export const GITHUB_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+(\.git)?$/;

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/;

/**
 * Paths a sync must never delete on the Spark, even with `--delete`: the weights
 * cache, the hand-managed `.env`, and runtime droppings.
 */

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

export function slugFor(url) {
  const name = url.replace(/\.git$/, "").split("/").pop();
  return SLUG_RE.test(name) ? name : null;
}

/**
 * Clone the recipe on this Mac. Direct first (with the proxy), then the mirrors.
 * @returns {Promise<{ok: boolean, dir: string, how: string, log: string}>}
 */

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
