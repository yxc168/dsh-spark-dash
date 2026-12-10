/**
 * Deployment preset (REQ-036): the owner's standing rules for putting a recipe
 * on the Spark, plus the pure decisions that enforce them.
 *
 * The preset is read from `~/.dsh/spark-deploy/profile.json`. Everything in it
 * is a default: a recipe's own `MIN_AVAIL_GIB`, port or precision declaration
 * wins when it has one, so the panel never overrides a recipe with our opinion.
 *
 * The rules are pure functions on purpose: a deploy may be driven by the panel
 * or by an LLM session, and both must reach the same verdict from the same data.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const DEFAULT_DEPLOY_PROFILE = Object.freeze({
  /** A recipe may raise this with MIN_AVAIL_GIB; the profile is only the floor. */
  memory: { minAvailableGiB: 100 },
  /**
   * Lossy quantization is refused; fp8/int8 KV is the same precision tier the
   * owner already accepted (2026-12-09 decision: "不压精度", int4/GGUF refused).
   */
  precision: {
    reject: ["int4", "q4_0", "q4_k", "q4", "q3", "q2", "2bit", "3bit", "4bit", "awq", "gptq", "gguf"],
    allow: ["fp8", "int8", "bf16", "fp16", "auto"],
  },
  network: {
    hfEndpoint: "https://hf-mirror.com",
    dockerMirror: "docker.m.daocloud.io",
  },
  serving: { port: 8888, tensorParallel: 1 },
  providers: ["dsh", "zcode", "hermes", "mimo"],
});

export function deployProfilePath(home = os.homedir()) {
  return path.join(home, ".dsh", "spark-deploy", "profile.json");
}

/** The preset for this machine; a missing or broken file falls back to defaults. */
export function loadDeployProfile(home = os.homedir()) {
  const file = deployProfilePath(home);
  let saved = {};
  try {
    saved = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    saved = {};
  }
  const clone = (value) => JSON.parse(JSON.stringify(value));
  return {
    memory: { ...clone(DEFAULT_DEPLOY_PROFILE.memory), ...(saved.memory ?? {}) },
    precision: {
      reject: Array.isArray(saved.precision?.reject) ? saved.precision.reject : clone(DEFAULT_DEPLOY_PROFILE.precision.reject),
      allow: Array.isArray(saved.precision?.allow) ? saved.precision.allow : clone(DEFAULT_DEPLOY_PROFILE.precision.allow),
    },
    network: { ...clone(DEFAULT_DEPLOY_PROFILE.network), ...(saved.network ?? {}) },
    serving: { ...clone(DEFAULT_DEPLOY_PROFILE.serving), ...(saved.serving ?? {}) },
    providers: Array.isArray(saved.providers) ? saved.providers : clone(DEFAULT_DEPLOY_PROFILE.providers),
  };
}

/**
 * A recipe's declared precision, normalized to one lowercase string.
 * Recipes put it in different variables (`KV`, `KV_CACHE_DTYPE`, `QUANTIZATION`,
 * `MODEL_PRECISION`); all of them are searched.
 */
export function precisionHaystack(plan = {}) {
  return [plan.kvDtype, plan.kv, plan.quantization, plan.modelPrecision, plan.dtype]
    .filter((value) => value != null && String(value).trim() !== "")
    .join(" ")
    .toLowerCase();
}

/**
 * REFUSE a lossy quantization; fp8/int8/bf16 pass.
 * @returns {{ok: boolean, lossy: boolean, detail: string}}
 */
export function precisionVerdict(plan = {}, profile = DEFAULT_DEPLOY_PROFILE) {
  const hay = precisionHaystack(plan);
  if (!hay) return { ok: true, lossy: false, detail: "配方未声明量化档位" };
  const reject = (profile.precision?.reject ?? []).filter((word) => hay.includes(word.toLowerCase()));
  if (reject.length > 0) {
    return {
      ok: false,
      lossy: true,
      detail: `配方使用有损量化（${[...new Set(reject)].join(" / ")}），按「不压精度」口径拒绝；请改用 fp8/int8/bf16 配方`,
    };
  }
  return { ok: true, lossy: false, detail: `量化档位：${hay.slice(0, 120)}` };
}

/**
 * Decide whether a deploy may start from the facts preflight collected.
 *
 * Blockers stop the deploy before start.sh touches the running engine; warnings
 * are shown but do not block (a recipe pulling its own image is normal).
 *
 * @param {{
 *   plan?: object,
 *   memory?: {availableGiB?: number, holders?: string[]},
 *   port?: {number?: number, used?: boolean, servedModel?: string|null},
 *   disk?: {freeGiB?: number},
 *   image?: {name?: string|null, present?: boolean},
 *   profile?: object,
 * }} facts
 */
export function preflightVerdict(facts = {}) {
  const { plan = {}, memory = {}, port = {}, disk = {}, image = {}, profile = DEFAULT_DEPLOY_PROFILE, stopper = null, stopFirst = false } = facts;
  const blockers = [];
  const warnings = [];

  const requiredGiB = Number(plan.minAvailGiB) || Number(profile.memory?.minAvailableGiB) || 0;
  if (Number.isFinite(Number(memory.availableGiB)) && requiredGiB > 0 && Number(memory.availableGiB) < requiredGiB) {
    const holders = Array.isArray(memory.holders) && memory.holders.length > 0 ? `；当前占用：${memory.holders.join("、")}` : "";
    const message = `可用内存 ${Number(memory.availableGiB).toFixed(1)} GiB，低于配方要求 ${requiredGiB} GiB${holders}。先停掉占用内存的引擎，或换用要求更低的配方。`;
    // The owner may have already confirmed "stop the old engine and deploy the
    // new one" (2026-12-10 decision): then it is a planned step, not a blocker.
    if (stopFirst && stopper?.container) {
      warnings.push(`将先停掉「${stopper.model || stopper.container}」再部署（内存不足 ${requiredGiB} GiB），期间模型不可用`);
    } else {
      blockers.push(message);
    }
  }

  const precision = precisionVerdict(plan, profile);
  if (!precision.ok) blockers.push(precision.detail);

  if (port.used && port.servedModel && plan.servedModelName && port.servedModel !== plan.servedModelName) {
    warnings.push(`端口 ${port.number ?? ""} 当前由「${port.servedModel}」占用，部署会先停掉它`);
  } else if (port.used && !port.servedModel) {
    warnings.push(`端口 ${port.number ?? ""} 已被占用（未识别到模型名），部署会先停掉占用者`);
  }

  if (image.present === false) {
    warnings.push(`镜像 ${image.name ?? "(未声明)"} 不在本机，start.sh 会现场拉取（需国内镜像源可用）`);
  }

  if (Number.isFinite(Number(disk.freeGiB)) && Number(disk.freeGiB) < 20) {
    warnings.push(`磁盘剩余 ${Number(disk.freeGiB).toFixed(1)} GiB，下载权重可能不够`);
  }

  return { ok: blockers.length === 0, blockers, warnings, requiredGiB, precision };
}
