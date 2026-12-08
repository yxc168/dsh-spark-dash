/**
 * Local agent-config writer — the "write the new model into my agents" step.
 *
 * Four agents, four different file formats, one rule: **replace, don't append**.
 * After a write each agent holds exactly one entry pointing at the Spark and no
 * leftovers of a previous model, every touched file has a timestamped backup,
 * and a residue/syntax audit is returned so the caller can prove it.
 *
 *   dsh    ~/.dsh/profiles/desktop/cordis.patch.yml   YAML, line-edited (comments kept)
 *   hermes ~/.hermes/config.yaml                      YAML, providers + model_aliases + model block
 *   zcode  ~/.zcode/v2/{config,provider_config}.json  two JSON files that must mirror each other
 *   mimo   ~/.config/mimocode/mimocode.jsonc          JSONC (comments dropped when rewritten)
 *
 * Everything is stdlib: node:fs plus the system ruby for YAML validation when it
 * exists (macOS ships it). No dependencies, no network.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { verifyWithDsh } from "./verify.js";
import os from "node:os";
import path from "node:path";

export const PROVIDER_NAME = "dgx spark (local)";
export const PROVIDER_KEY_DSH = "dgx-spark-local";
export const PROVIDER_KEY_MIMO = "dgx-spark-local";
export const AGENT_NAMES = ["dsh", "zcode", "hermes", "mimo"];

/**
 * What the model can take, as the engine reports it — never as the user types it.
 * `pdf` and `audio` stay false unless a source says otherwise.
 */
export function normalizeModalities(input) {
  const m = input && typeof input === "object" ? input : {};
  return {
    text: m.text !== false,
    image: Boolean(m.image),
    video: Boolean(m.video),
    audio: Boolean(m.audio),
    pdf: Boolean(m.pdf),
  };
}

/** The OpenAI-style input list, from our modalities. */
function inputTypes(modalities) {
  const list = ["text"];
  if (modalities.image) list.push("image");
  if (modalities.audio) list.push("audio");
  if (modalities.video) list.push("video");
  return list;
}

/**
 * Any endpoint that is one of "our" machines rather than a public API: loopback,
 * RFC1918 LAN, and the public frp relay that forwards to the Spark. Entries
 * pointing here are the ones a write replaces.
 */
const LOCAL_RE =
  /(^|[/@])(127\.0\.0\.1|localhost|0\.0\.0\.0|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|139\.196\.44\.160|ai\.cangjiyuncang\.cn)(:\d+)?/;

export function isLocalUrl(value) {
  return Boolean(value) && LOCAL_RE.test(String(value));
}

/** @returns {Record<string, string[]>} config files per agent, resolved against `home`. */
/** Patch files under every plausible profile root, most recently touched first. */
function discoverDshPatches(home) {
  const found = [];
  const seen = new Set();
  const scanProfiles = (dir) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const file = path.join(dir, entry.name, "cordis.patch.yml");
      try {
        if (!fs.existsSync(file) || seen.has(file)) continue;
        seen.add(file);
        found.push({ file, mtime: fs.statSync(file).mtimeMs });
      } catch {
        /* unreadable profile, not our problem */
      }
    }
  };
  scanProfiles(path.join(home, ".dsh", "profiles"));
  // A portable install keeps everything under its own directory (the Windows one
  // lives in Documents\deepseek-harness), and the running app's working directory
  // points into it — both are searched, bounded, because that is where its profile
  // actually is.
  const extra = [path.join(home, "Documents", "deepseek-harness"), path.join(home, "deepseek-harness")];
  let probe = process.cwd();
  for (let depth = 0; depth < 4 && probe; depth += 1) {
    extra.push(probe);
    const parent = path.dirname(probe);
    if (parent === probe) break;
    probe = parent;
  }
  /** A workspace may keep its own .dsh next to the app data; walk a little for it. */
  const scanDotDsh = (dir, depth) => {
    if (depth > 3) return;
    let children = [];
    try {
      children = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const child of children) {
      if (!child.isDirectory()) continue;
      const full = path.join(dir, child.name);
      if (child.name === ".dsh" || child.name === "profiles") scanProfiles(child.name === ".dsh" ? path.join(full, "profiles") : full);
      else if (child.name !== "node_modules") scanDotDsh(full, depth + 1);
    }
  };
  for (const root of extra) {
    scanProfiles(path.join(root, "profiles"));
    let children = [];
    try {
      children = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const child of children) if (child.isDirectory()) scanProfiles(path.join(root, child.name, "profiles"));
    scanDotDsh(root, 0);
  }
  const roots = [process.env.APPDATA, process.env.LOCALAPPDATA].filter(Boolean);
  for (const root of roots) {
    let vendors = [];
    try {
      vendors = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const vendor of vendors) {
      if (!vendor.isDirectory()) continue;
      const base = path.join(root, vendor.name);
      scanProfiles(path.join(base, "profiles"));
      let children = [];
      try {
        children = fs.readdirSync(base, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const child of children) if (child.isDirectory()) scanProfiles(path.join(base, child.name, "profiles"));
    }
  }
  return found.sort((left, right) => right.mtime - left.mtime).map((row) => row.file);
}

/**
 * The DSH home the running app uses, which is not always ~/.dsh (portable installs
 * set DSH_HOME). Only the real user's home consults it: a caller that passes its own
 * home directory (tests, another profile) must stay inside that directory.
 */
export function dshHome(home = os.homedir()) {
  let isDefaultHome = false;
  try {
    isDefaultHome = path.resolve(home) === path.resolve(os.homedir());
  } catch {
    isDefaultHome = false;
  }
  if (isDefaultHome && process.env.DSH_HOME) return process.env.DSH_HOME;
  return path.join(home, ".dsh");
}

export function agentPaths(home = os.homedir()) {
  // Windows installs keep application config under APPDATA/LOCALAPPDATA rather
  // than a dot-directory, so both layouts are listed; the first existing file wins.
  const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
  const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  const isWindows = process.platform === "win32";
  return {
    dsh: [
      path.join(dshHome(home), "profiles/desktop/cordis.patch.yml"),
      ...(isWindows ? [path.join(appData, "DeepSeek Harness", "profiles", "desktop", "cordis.patch.yml")] : []),
      // whatever the running app actually reads, most recent first
      ...discoverDshPatches(home).filter((file) => file !== path.join(home, ".dsh/profiles/desktop/cordis.patch.yml")),
    ],
    hermes: [
      path.join(home, ".hermes/config.yaml"),
      ...(isWindows ? [path.join(appData, "hermes", "config.yaml"), path.join(localAppData, "hermes", "config.yaml")] : []),
    ],
    zcode: [
      path.join(home, ".zcode/v2/config.json"),
      path.join(home, ".zcode/v2/provider_config.json"),
      ...(isWindows
        ? [
            path.join(appData, "zcode", "config.json"),
            path.join(appData, "zcode", "v2", "config.json"),
            path.join(appData, "zcode", "v2", "provider_config.json"),
            path.join(localAppData, "zcode", "config.json"),
          ]
        : []),
    ],
    mimo: [
      path.join(home, ".config/mimocode/mimocode.jsonc"),
      path.join(home, ".config/mimocode/mimocode.json"),
      ...(isWindows ? [path.join(appData, "mimocode", "mimocode.jsonc"), path.join(appData, "mimocode", "mimocode.json")] : []),
    ],
  };
}

function read(file) {
  // A Windows editor writes CRLF and may add a BOM; both break the line-oriented
  // checks below ("- id:" would not be found at the very first line), which turned
  // an existing provider into a duplicate entry.
  const raw = fs.readFileSync(file, "utf8");
  return raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function backup(file) {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "");
  const target = `${file}.bak-sparkdash-${stamp}`;
  fs.copyFileSync(file, target);
  return target;
}

function write(file, text) {
  fs.writeFileSync(file, text.endsWith("\n") || text === "" ? text : `${text}\n`, "utf8");
}

/** YAML validity through the system ruby; null when ruby is unavailable. */
export function yamlOk(file) {
  try {
    execFileSync("/usr/bin/ruby", ["-ryaml", "-e", "YAML.load_file(ARGV[0]); puts 'ok'", file], {
      stdio: "pipe",
      timeout: 20_000,
    });
    return true;
  } catch (error) {
    if (error && error.code === "ENOENT") return null;
    if (typeof error?.stderr === "object" || typeof error?.stdout === "object") return false;
    return false;
  }
}

/** End (exclusive) of the YAML block whose first line sits at `indent` columns. */
function blockEnd(lines, start, indent) {
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (!line.trim()) {
      end += 1;
      continue;
    }
    const cur = line.length - line.trimStart().length;
    if (cur <= indent) break;
    end += 1;
  }
  return end;
}

function keyLine(line, indent, key) {
  const prefix = " ".repeat(indent) + key;
  return line.startsWith(prefix) && line.length > prefix.length && line[prefix.length] === ":";
}

function findBlockKey(lines, start, end, indent, key) {
  for (let i = start; i < Math.min(end, lines.length); i += 1) if (keyLine(lines[i], indent, key)) return i;
  return -1;
}

function countResidue(text, ids) {
  return ids.filter(Boolean).reduce((sum, id) => sum + text.split(id).length - 1, 0);
}

/**
 * Which old model ids are genuinely stale after a write.
 *
 * Re-writing the same model is idempotent: the writer removes the previous entry
 * (which carries the same id) and writes an identical one back. Counting that id
 * as "residue" made an ordinary re-write look like a failure, so the id being
 * written is never counted.
 */
function staleIds(oldIds, options) {
  const current = String(options?.modelId ?? "");
  return [...new Set(oldIds)].filter((id) => id && id !== current);
}

function stripQuotes(value) {
  return String(value ?? "").trim().replace(/^["']|["']$/g, "");
}

// ─── DSH ────────────────────────────────────────────────────────────────────

function dshBlock({ baseURL, modelId, alias, context, modalities }) {
  // Deliberately minimal: DSH validates this file strictly and its schema differs
  // between releases (the Windows build is a newer line than the macOS one). A
  // rich block with `compat`/`reasoningEfforts` made the Windows app refuse to
  // start; the fields below are understood by both and are all that is needed for
  // the provider to appear and answer.
  // `@deepseek-ai/dsh-llm-pi-ai` has no `apiKey` profile field: unknown keys are
  // silently dropped and pi-ai fails at request time with "No API key for provider".
  // For keyless/gateway endpoints, pi-ai accepts an explicit Authorization header.
  const authLines = process.env.QWEN_API_KEY
    ? ["        apiKeyEnv: QWEN_API_KEY"]
    : ["        headers:", "          Authorization: Bearer local-noauth"];
  return [
    `      ${PROVIDER_KEY_DSH}:`,
    `        displayName: ${PROVIDER_NAME}`,
    ...authLines,
    "        api: openai-completions",
    `        baseURL: ${baseURL}`,
    "        models:",
    `          - id: ${modelId}`,
    `            name: ${alias}`,
    `            contextWindow: ${context}`,
    "            maxTokens: 32768",
    "            input:",
    ...inputTypes(modalities).map((type) => `              - ${type}`),
  ];
}

/**
 * Whether an existing DSH patch already carries a usable auth field for our
 * provider (`apiKeyEnv:` or an `Authorization:` header) and does not hold the
 * legacy `apiKey:` field that `@deepseek-ai/dsh-llm-pi-ai` ignores.
 */
export function dshHasValidAuth(text, providerKey = PROVIDER_KEY_DSH) {
  const lines = String(text ?? "").split("\n");
  const index = lines.findIndex((line) => line.trim() === `${providerKey}:`);
  if (index < 0) return false;
  const indent = lines[index].length - lines[index].trimStart().length;
  const end = blockEnd(lines, index, indent);
  const block = lines.slice(index + 1, end).join("\n");
  if (/^\s*apiKey:/m.test(block)) return false;
  return /^\s*apiKeyEnv:\s*\S+/m.test(block) || /^\s*Authorization:\s*\S+/im.test(block);
}

/**
 * Verify that the file has exactly the shape we intended, or it is corrupt.
 *
 * YAML is lenient: a provider block spliced under another key still parses, and the
 * app then refuses to start with no useful message. `providers:` under the entry,
 * our provider two spaces deeper, its baseURL two deeper again, one occurrence only.
 */
/**
 * Minimal structural check for the patch file the line editor produces.
 *
 * The editor works on text, so a wrong splice yields YAML that looks plausible and
 * cannot be parsed: a line may only be indented deeper than its parent when that
 * parent opens a block (`key:`) or a list item.
 */
export function dshYamlSanity(text) {
  const lines = String(text ?? "").split("\n");
  let previous = null;
  for (const [index, raw] of lines.entries()) {
    if (!raw.trim() || raw.trimStart().startsWith("#")) continue;
    const indent = raw.length - raw.trimStart().length;
    if (previous) {
      const deeper = indent > previous.indent;
      const opensBlock = /:\s*$/.test(previous.text) || /^\s*-\s/.test(previous.text.trimStart());
      if (deeper && !opensBlock) {
        return { ok: false, reason: `line ${index + 1} is indented under "${previous.text.trim()}" which opens no block` };
      }
    }
    previous = { indent, text: raw };
  }
  return { ok: true };
}

export function verifyDshShape(text, providerKey = PROVIDER_KEY_DSH) {
  const lines = String(text ?? "").split("\n");
  const entry = lines.findIndex((line) => line.startsWith("- id: llm-pi-ai"));
  if (entry < 0) return { ok: false, reason: "no llm-pi-ai entry" };
  const entryEnd = blockEnd(lines, entry, 0);
  const providers = findBlockKey(lines, entry, entryEnd, 4, "providers");
  if (providers < 0) return { ok: false, reason: "no providers block at 4 spaces" };
  if (!/:\s*$/.test(lines[providers])) return { ok: false, reason: "providers is not a block mapping" };
  const occurrences = lines.filter((line) => line.trim() === `${providerKey}:`).length;
  if (occurrences !== 1) return { ok: false, reason: `${providerKey} appears ${occurrences} times` };
  const index = lines.findIndex((line) => line.trim() === `${providerKey}:`);
  const indent = lines[index].length - lines[index].trimStart().length;
  if (indent !== 6) return { ok: false, reason: `${providerKey} is at indent ${indent}, expected 6` };
  if (index < providers) return { ok: false, reason: `${providerKey} is not under providers` };
  for (let i = providers + 1; i < index; i += 1) {
    if (!lines[i].trim()) continue;
    const cur = lines[i].length - lines[i].trimStart().length;
    if (cur < 6) return { ok: false, reason: `${providerKey} is outside the providers block` };
  }
  const baseIndex = lines.findIndex((line, i) => i > index && /^\s{8}baseURL:/.test(line));
  if (baseIndex < 0) return { ok: false, reason: "provider has no baseURL at indent 8" };
  return { ok: true };
}

/**
 * Point DSH's default model at our provider. A colleague who registers is
 * expected to be able to type a message straight away, without a DeepSeek
 * account — a provider that exists but is not the default does not do that.
 */
export function ensureDshDefault(text, providerKey, modelId) {
  const lines = String(text ?? "").split("\n");
  const start = lines.findIndex((line) => line === "- id: agent-default-model");
  const entry = [
    "- id: agent-default-model",
    '  name: "@deepseek-ai/dsh-agent-default-model"',
    "  config:",
    `    provider: ${providerKey}`,
    `    model: ${modelId}`,
  ];
  if (start < 0) {
    if (lines.length > 0 && lines[lines.length - 1] !== "") lines.push("");
    return [...lines, ...entry].join("\n");
  }
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^- id: /.test(lines[i])) {
      end = i;
      break;
    }
  }
  const block = lines.slice(start, end);
  const set = (key, value) => {
    const at = block.findIndex((line) => new RegExp(`^\\s{4}${key}:`).test(line));
    if (at >= 0) block[at] = `    ${key}: ${value}`;
    else {
      const cfg = block.findIndex((line) => /^\s{2}config:\s*$/.test(line));
      if (cfg >= 0) block.splice(cfg + 1, 0, `    ${key}: ${value}`);
      else block.push("  config:", `    ${key}: ${value}`);
    }
  };
  set("provider", providerKey);
  set("model", modelId);
  return [...lines.slice(0, start), ...block, ...lines.slice(end)].join("\n");
}

export function editDsh(file, mode, options) {
  let sourceText = "";
  try {
    sourceText = read(file);
  } catch {
    sourceText = "";
  }
  let lines = sourceText.split("\n");
  let entry = lines.findIndex((line) => line.startsWith("- id: llm-pi-ai"));

  if (entry < 0) {
    if (mode === "remove") return { status: "noop", files: [file], reason: "no llm-pi-ai entry" };
    lines = lines.filter((line) => line.trim() !== "");
    lines.push("", "- id: llm-pi-ai", '  name: "@deepseek-ai/dsh-llm-pi-ai"', "  config:", "    providers:");
    entry = lines.length - 1;
  }

  // `providers: {}` is valid YAML but cannot take children: turn it into a block
  entry = lines.findIndex((line) => line.startsWith("- id: llm-pi-ai"));
  lines = lines.map((line) => {
    const match = /^(\s*providers:)\s*(\{\s*\}|\[\s*\]|\{\s*[^}]*\})\s*$/.exec(line);
    return match ? match[1] : line;
  });

  let entryEnd = blockEnd(lines, entry, 0);
  let prov = findBlockKey(lines, entry, entryEnd, 4, "providers");
  const existed = fs.existsSync(file);
  const original = existed ? read(file) : null;
  if (prov < 0) {
    if (mode === "remove") return { status: "noop", files: [file], reason: "no providers block" };
    // Only create the structure when we own the whole file (it was absent). An
    // existing file with an unexpected shape is refused rather than guessed at:
    // a wrong guess here stops the app from starting.
    if (existed) {
      return { status: "error", files: [file], error: "unrecognised patch file shape (no providers block at 4 spaces); refusing to edit" };
    }
    lines.splice(entryEnd, 0, "  config:", "    providers:");
    entryEnd = blockEnd(lines, entry, 0);
    prov = findBlockKey(lines, entry, entryEnd, 4, "providers");
  }

  const oldIds = [];
  const ranges = [];
  let i = prov + 1;
  while (i < entryEnd) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const indent = line.length - line.trimStart().length;
    if (indent !== 6 || !line.trimEnd().endsWith(":")) {
      i += 1;
      continue;
    }
    const end = blockEnd(lines, i, 6);
    const block = lines.slice(i, end).join("\n");
    const base = /^\s*baseURL:\s*(\S+)/m.exec(block);
    if (base && isLocalUrl(base[1])) {
      for (const match of block.matchAll(/^\s*-\s*id:\s*(\S+)/gm)) oldIds.push(match[1]);
      ranges.push([i, end]);
    }
    i = end;
  }

  for (const [start, end] of ranges.reverse()) lines.splice(start, end - start);

  if (mode === "write") {
    entry = lines.findIndex((line) => line.startsWith("- id: llm-pi-ai"));
    entryEnd = blockEnd(lines, entry, 0);
    prov = findBlockKey(lines, entry, entryEnd, 4, "providers");
    const before = fs.existsSync(file) ? read(file) : null;
    let candidate = [...lines.slice(0, prov + 1), ...dshBlock(options), ...lines.slice(prov + 1)].join("\n");
    if (options?.makeDefault) candidate = ensureDshDefault(candidate, PROVIDER_KEY_DSH, options.modelId);
    const shape = verifyDshShape(candidate);
    if (!shape.ok) {
      if (!fs.existsSync(file)) fs.mkdirSync(path.dirname(file), { recursive: true });
      if (before !== null) write(file, before);
      return { status: "error", files: [file], error: `refusing to write a malformed patch: ${shape.reason}` };
    }
    lines = candidate.split("\n");
    if (fs.existsSync(file)) backup(file); else fs.mkdirSync(path.dirname(file), { recursive: true });
    write(file, lines.join("\n"));
  } else if (ranges.length > 0) {
    backup(file);
    write(file, lines.join("\n"));
  }

  const text = read(file);
  const ok = yamlOk(file);
  const sanity = dshYamlSanity(text);
  return {
    status: mode === "write" ? "written" : ranges.length > 0 ? "removed" : "noop",
    files: [file],
    removedOldIds: [...new Set(oldIds)],
    residue: countResidue(text, staleIds(oldIds, options)),
    localProviders: (text.match(new RegExp(`^\\s{6}${PROVIDER_KEY_DSH}:`, "gm")) ?? []).length,
    // ruby is absent on Windows, so the structural check is the only verdict there
    syntaxOk: ok !== false && sanity.ok,
    syntax: !sanity.ok
      ? `invalid: ${sanity.reason}`
      : ok === true
        ? "ok"
        : ok === null
          ? "structure ok (no ruby for a full parse)"
          : "invalid",
  };
}

// ─── Hermes ─────────────────────────────────────────────────────────────────

/** Hermes Agent reads its endpoint from the top-level `model:` block. */
function hermesModelBlock({ baseURL, modelId, alias }) {
  return [
    `  default: ${modelId}`,
    '  provider: "custom"',
    `  base_url: ${baseURL}`,
    "  api_key: local-noauth",
    "  api_mode: chat_completions",
  ];
}

export function editHermes(file, mode, options) {
  let lines = read(file).split("\n");
  const removed = [];
  const staleModels = [];
  let changed = false;

  // 1. legacy entries this plugin may have written earlier: a providers map whose
  //    entries point at a Spark. They are not what Hermes reads.
  const provSec = findBlockKey(lines, 0, lines.length, 0, "providers");
  if (provSec >= 0) {
    const provEnd = blockEnd(lines, provSec, 0);
    const ranges = [];
    let i = provSec + 1;
    while (i < provEnd) {
      const line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }
      const indent = line.length - line.trimStart().length;
      if (!line.trimEnd().endsWith(":")) {
        i += 1;
        continue;
      }
      const end = blockEnd(lines, i, indent);
      const block = lines.slice(i, end).join("\n");
      const base = /^\s*base_?url:\s*(\S+)/im.exec(block);
      if (base && isLocalUrl(base[1])) {
        removed.push(stripQuotes(line.trim().slice(0, -1)));
        const model = /^\s*model:\s*(\S+)/m.exec(block);
        if (model) staleModels.push(model[1]);
        ranges.push([i, end]);
      }
      i = end;
    }
    for (const [from, to] of ranges.reverse()) lines.splice(from, to - from);
    // an empty providers map left behind is noise
    const left = findBlockKey(lines, 0, lines.length, 0, "providers");
    if (left >= 0 && blockEnd(lines, left, 0) === left + 1) lines.splice(left, 1);
  }

  // aliases that referenced a provider or model we just dropped are stale
  const aliasAt = lines.findIndex((line) => /^model_aliases:\s*$/.test(line));
  if (aliasAt >= 0) {
    const aliasEnd = blockEnd(lines, aliasAt, 0);
    const drop = [];
    let i = aliasAt + 1;
    while (i < aliasEnd) {
      const line = lines[i];
      if (!line.trim()) {
        i += 1;
        continue;
      }
      const indent = line.length - line.trimStart().length;
      if (!line.trimEnd().endsWith(":")) {
        i += 1;
        continue;
      }
      const end = blockEnd(lines, i, indent);
      const block = lines.slice(i, end).join("\n");
      const model = /^\s*model:\s*(\S+)/m.exec(block);
      const provider = /^\s*provider:\s*(\S+)/m.exec(block);
      const stale =
        (model && staleModels.includes(model[1])) ||
        (provider && removed.includes(stripQuotes(provider[1])));
      if (stale) drop.push([i, end]);
      i = end;
    }
    for (const [from, to] of drop.reverse()) lines.splice(from, to - from);
  }

  // per-model reasoning overrides for a model that no longer exists are noise
  const overridesAt = lines.findIndex((line) => /^\s+reasoning_overrides:\s*$/.test(line));
  if (overridesAt >= 0 && staleModels.length > 0) {
    const indent = lines[overridesAt].length - lines[overridesAt].trimStart().length;
    const end = blockEnd(lines, overridesAt, indent);
    const drop = [];
    for (let i = overridesAt + 1; i < end; i += 1) {
      const key = /^\s*([^:#]+):\s*\S+\s*$/.exec(lines[i]);
      if (key && staleModels.includes(key[1].trim())) drop.push(i);
    }
    for (const i of drop.reverse()) lines.splice(i, 1);
  }

  // 2. the model block: keep unrelated keys, replace the endpoint ones
  let anchor = lines.findIndex((line) => /^model:\s*$/.test(line));
  if (anchor < 0) {
    if (mode === "remove") return { status: "noop", files: [file], reason: "no model block" };
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") lines.pop();
    lines.push("model:", ...hermesModelBlock(options));
  } else {
    const end = blockEnd(lines, anchor, 0);
    const body = lines.slice(anchor + 1, end);
    const kept = body.filter((line) => !/^\s+(default|provider|base_url|api_key|api_mode):/.test(line));
    if (mode === "write") {
      lines.splice(anchor + 1, body.length, ...kept, ...hermesModelBlock(options));
      changed = true;
    } else if (kept.length !== body.length) {
      lines.splice(anchor + 1, body.length, ...kept);
      changed = true;
    }
  }

  // any line still naming a model we replaced is a leftover (aliases, overrides,
  // per-model settings); Hermes ignores unknown keys, but the file should not grow
  if (staleModels.length > 0) {
    lines = lines.filter((line) => !staleModels.some((model) => line.includes(model)));
  }

  // drop containers that our cleanup emptied, they carry no meaning
  for (const key of ["model_aliases", "reasoning_overrides"]) {
    const at = lines.findIndex((line) => new RegExp(`^\\s*${key}:\\s*$`).test(line));
    if (at >= 0 && blockEnd(lines, at, lines[at].length - lines[at].trimStart().length) === at + 1) lines.splice(at, 1);
  }

  if (removed.length > 0 || changed || mode === "write") {
    if (removed.length > 0 || changed) backup(file);
    write(file, lines.join("\n"));
  }

  const text = read(file);
  const ok = yamlOk(file);
  return {
    status: mode === "write" ? "written" : removed.length > 0 ? "removed" : "noop",
    files: [file],
    removedProviders: [...new Set(removed)],
    residue: 0,
    localProviders: text.includes(`base_url: ${options.baseURL}`) ? 1 : 0,
    syntaxOk: ok !== false,
    syntax: ok === true ? "ok" : ok === null ? "unchecked (no ruby)" : "invalid",
  };
}

function pickTemplateProvider(cfg) {
  const providers = cfg.provider ?? {};
  let fallback = null;
  for (const [id, entry] of Object.entries(providers)) {
    if (String(id).startsWith("builtin:")) continue;
    if (entry && typeof entry === "object" && entry.kind === "openai-compatible") {
      if (String(entry.name ?? "").toLowerCase().includes("cnbita")) return [id, entry];
      fallback = fallback ?? [id, entry];
    }
  }
  if (fallback) return fallback;
  for (const [id, entry] of Object.entries(providers)) {
    if (!String(id).startsWith("builtin:") && entry && typeof entry === "object") return [id, entry];
  }
  return [null, null];
}

export function editZcode(file, mode, options) {
  // ZCode accepts comments here, and a strict parse failed on such a file while the
  // reader (inspectAgents) already handled it — the write then reported "error" on
  // a config the app itself loads happily.
  const cfg = loadJsonc(file).cfg;
  const isRules = cfg.config !== undefined && cfg.config?.providerConfigRules !== undefined;
  const oldIds = [];
  const removed = [];

  if (!isRules) {
    cfg.provider = cfg.provider ?? {};
    for (const [pid, entry] of Object.entries(cfg.provider)) {
      if (entry && typeof entry === "object" && isLocalUrl(entry.options?.baseURL)) {
        delete cfg.provider[pid];
        removed.push(entry.name ?? pid);
        oldIds.push(...Object.keys(entry.models ?? {}));
      }
    }
    if (mode === "write") {
      const [, found] = pickTemplateProvider(cfg);
      // Replacing the last custom provider leaves nothing to clone; a minimal
      // openai-compatible entry is a valid starting point either way.
      const template = found ?? { name: PROVIDER_NAME, kind: "openai-compatible", options: {}, models: {} };
      const entry = structuredClone(template);
      entry.name = PROVIDER_NAME;
      entry.source = "custom";
      entry.options = { ...(entry.options ?? {}), apiKey: "local-noauth", baseURL: options.baseURL };
      const tmodels = entry.models ?? {};
      const firstModel = Object.values(tmodels)[0];
      const model = firstModel ? structuredClone(firstModel) : {};
      model.name = options.alias;
      model.limit = { ...(model.limit ?? {}), context: options.context, output: model.limit?.output ?? 32768 };
      // ZCode shows image attachment only when the model declares it
      model.modalities = { input: inputTypes(options.modalities), output: ["text"] };
      entry.models = { [options.modelId]: model };
      cfg.provider[randomId()] = entry;
    }
    if (removed.length > 0 || mode === "write") {
      backup(file);
      fs.writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
    }
  } else {
    const conf = cfg.config;
    conf.providerConfigRules = conf.providerConfigRules ?? {};
    conf.providerConfigRules.providerRules = conf.providerConfigRules.providerRules ?? [];
    conf.modelConfigRules = conf.modelConfigRules ?? {};
    conf.modelConfigRules.providerModelRules = conf.modelConfigRules.providerModelRules ?? [];

    const localPids = new Set();
    const keep = [];
    for (const rule of conf.providerConfigRules.providerRules) {
      if (isLocalUrl(rule.config?.api?.baseUrl)) {
        localPids.add(rule.providerId);
        oldIds.push(...(rule.config?.personalModelIds ?? []));
        removed.push(rule.providerName ?? rule.providerId);
      } else {
        keep.push(rule);
      }
    }
    conf.providerConfigRules.providerRules = keep;
    const keepModels = conf.modelConfigRules.providerModelRules.filter(
      (rule) => !localPids.has(rule.providerId) && !oldIds.includes(rule.modelId)
    );
    conf.modelConfigRules.providerModelRules = keepModels;

    if (mode === "write") {
      const templateRule =
        keep.find((rule) => rule.config?.api?.type === "openai-chat-completions") ??
        keep[0] ?? {
          providerId: "template",
          providerName: PROVIDER_NAME,
          config: { group: "standard-personal", access: { type: "api-key" }, api: { type: "openai-chat-completions" } },
        };
      const newId = randomId();
      const rule = structuredClone(templateRule);
      rule.providerId = newId;
      rule.providerName = PROVIDER_NAME;
      rule.config = {
        ...(rule.config ?? {}),
        access: { type: "api-key", apiKey: "local-noauth" },
        api: { type: "openai-chat-completions", baseUrl: options.baseURL },
        personalModelIds: [options.modelId],
        modelOrder: [options.modelId],
      };
      keep.push(rule);
      conf.providerConfigRules.providerRules = keep;

      const templateModel = keepModels.find((rule) => rule.providerId === templateRule.providerId) ?? null;
      const modelRule = templateModel ? structuredClone(templateModel) : { config: { properties: {} } };
      modelRule.modelId = options.modelId;
      modelRule.providerId = newId;
      modelRule.config = modelRule.config ?? {};
      modelRule.config.properties = {
        ...(modelRule.config.properties ?? {}),
        contextWindow: options.context,
        inputFormat: {
          ...((modelRule.config.properties ?? {}).inputFormat ?? {}),
          supportsImage: Boolean(options.modalities.image),
          supportsVideo: Boolean(options.modalities.video),
          supportsPdf: Boolean(options.modalities.pdf),
        },
      };
      keepModels.push(modelRule);
      conf.modelConfigRules.providerModelRules = keepModels;
    }
    if (removed.length > 0 || mode === "write") {
      backup(file);
      fs.writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
    }
  }

  const text = read(file);
  let syntaxOk = true;
  let syntax = "ok";
  try {
    JSON.parse(text);
  } catch (error) {
    syntaxOk = false;
    syntax = `invalid: ${error.message}`;
  }
  const rules = cfg.config?.providerConfigRules?.providerRules ?? [];
  const localProviders = isRules
    ? rules.filter((rule) => rule.providerName === PROVIDER_NAME).length
    : Object.values(cfg.provider ?? {}).filter((entry) => entry && typeof entry === "object" && entry.name === PROVIDER_NAME).length;
  const ruleOk = isRules
    ? mode === "write"
      ? rules.some((rule) => rule.providerName === PROVIDER_NAME)
      : !rules.some((rule) => rule.providerName === PROVIDER_NAME)
    : true;
  return {
    status: mode === "write" ? "written" : removed.length > 0 || oldIds.length > 0 ? "removed" : "noop",
    files: [file],
    removedOldIds: [...new Set(oldIds)],
    removedProviders: [...new Set(removed)],
    residue: countResidue(text, staleIds(oldIds, options)),
    localProviders,
    ruleOk,
    syntax,
    syntaxOk,
  };
}

// ─── MiMo Desktop ───────────────────────────────────────────────────────────

/** Remove // and slash-star comments outside strings so JSON.parse can read it. */
export function stripJsonc(text) {
  let out = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      out += c;
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i += 1;
      out += "\n";
      continue;
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    out += c;
  }
  return out;
}

export function loadJsonc(file) {
  const text = read(file);
  try {
    return { cfg: JSON.parse(text), hadComments: false };
  } catch {
    return { cfg: JSON.parse(stripJsonc(text)), hadComments: true };
  }
}

export function editMimo(file, mode, options) {
  const { cfg, hadComments } = loadJsonc(file);
  cfg.provider = cfg.provider ?? {};
  const removed = [];
  const oldIds = [];
  for (const [pid, entry] of Object.entries(cfg.provider)) {
    if (entry && typeof entry === "object" && isLocalUrl(entry.options?.baseURL)) {
      delete cfg.provider[pid];
      removed.push(entry.name ?? pid);
      oldIds.push(...Object.keys(entry.models ?? {}));
    }
  }

  if (mode === "write") {
    const template = Object.values(cfg.provider).find(
      (entry) => entry && typeof entry === "object" && entry.npm === "@ai-sdk/openai-compatible"
    );
    const entry = template ? structuredClone(template) : { npm: "@ai-sdk/openai-compatible" };
    entry.name = PROVIDER_NAME;
    entry.npm = entry.npm ?? "@ai-sdk/openai-compatible";
    entry.options = { ...(entry.options ?? {}), baseURL: options.baseURL, apiKey: "local-noauth" };
    const firstModel = Object.values(entry.models ?? {})[0];
    const model = firstModel ? structuredClone(firstModel) : {};
    model.name = options.alias;
    model.limit = { ...(model.limit ?? {}), context: options.context, output: model.limit?.output ?? 32768 };
    model.modalities = { ...(model.modalities ?? {}), input: inputTypes(options.modalities), output: ["text"] };
    entry.models = { [options.modelId]: model };
    cfg.provider[PROVIDER_KEY_MIMO] = entry;
  }

  const changed = removed.length > 0 || mode === "write";
  if (changed) {
    backup(file);
    fs.writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`, "utf8");
  }

  const text = read(file);
  let syntaxOk = true;
  let syntax = "ok";
  try {
    JSON.parse(text);
  } catch (error) {
    syntaxOk = false;
    syntax = `invalid: ${error.message}`;
  }
  return {
    status: mode === "write" ? "written" : removed.length > 0 || oldIds.length > 0 ? "removed" : "noop",
    files: [file],
    removedOldIds: [...new Set(oldIds)],
    removedProviders: [...new Set(removed)],
    residue: countResidue(text, staleIds(oldIds, options)),
    localProviders: Object.values(cfg.provider ?? {}).filter((entry) => entry && typeof entry === "object" && entry.name === PROVIDER_NAME).length,
    commentsDropped: hadComments,
    syntax,
    syntaxOk,
  };
}

// ─── dispatch ───────────────────────────────────────────────────────────────

const EDITORS = { dsh: editDsh, hermes: editHermes, zcode: editZcode, mimo: editMimo };

function randomId() {
  return `spark-${Math.random().toString(16).slice(2, 10)}${Math.random().toString(16).slice(2, 6)}`;
}

/**
 * Mirror /info: what each agent looks like right now on this Mac.
 * @returns {{agent: string, configured: boolean, files: string[], providerPresent: boolean, models: string[]}[]}
 */
export function inspectAgents({ home = os.homedir() } = {}) {
  const paths = agentPaths(home);
  return AGENT_NAMES.map((agent) => {
    const files = paths[agent].filter((file) => fs.existsSync(file));
    let providerPresent = false;
    const models = [];
    const localEndpoints = [];
    for (const file of files) {
      try {
        const text = read(file);
        if (text.includes(PROVIDER_NAME) || text.includes(`"${PROVIDER_KEY_MIMO}"`) || text.includes(`${PROVIDER_KEY_DSH}:`)) {
          providerPresent = true;
        }
        if (agent === "zcode" || agent === "mimo") {
          const { cfg } = loadJsonc(file);
          // custom providers live in providerConfigRules on current ZCode
          for (const rule of cfg.config?.providerConfigRules?.providerRules ?? []) {
            if (rule.providerName === PROVIDER_NAME) models.push(...(rule.config?.personalModelIds ?? []));
            if (isLocalUrl(rule.config?.api?.baseUrl)) localEndpoints.push({ baseURL: rule.config.api.baseUrl, provider: rule.providerName ?? "?" });
          }
          for (const entry of Object.values(cfg.provider ?? {})) {
            if (!entry || typeof entry !== "object") continue;
            if (entry.name === PROVIDER_NAME) models.push(...Object.keys(entry.models ?? {}));
            const baseURL = entry.options?.baseURL;
            if (isLocalUrl(baseURL)) localEndpoints.push({ baseURL, provider: entry.name ?? "?" });
          }
        } else {
          // YAML agents: pair each local baseURL with the provider key above it.
          const lines = text.split("\n");
          lines.forEach((line, index) => {
            const base = /^\s*base_?url:\s*(\S+)/i.exec(line);
            if (!base || !isLocalUrl(base[1])) return;
            let provider = "?";
            for (let back = index - 1; back >= 0 && index - back < 6; back -= 1) {
              const key = /^(\s*)([A-Za-z0-9_.\-()" ]+):\s*$/.exec(lines[back]);
              if (key) {
                provider = stripQuotes(key[2]);
                break;
              }
            }
            localEndpoints.push({ baseURL: base[1], provider });
          });
        }
      } catch {
        /* an unreadable config is reported as not configured, never as success */
      }
    }
    const uniqueEndpoints = [...new Map(localEndpoints.map((e) => [e.baseURL, e])).values()].slice(0, 3);
    return {
      agent,
      configured: files.length > 0,
      files,
      providerPresent,
      models: [...new Set(models)],
      localEndpoints: uniqueEndpoints,
    };
  });
}

/**
 * Write (or remove) the model entry in each selected agent.
 *
 * @param {object} input
 * @param {string} input.baseURL  e.g. http://192.168.31.150:8888/v1
 * @param {string} input.modelId  the engine's served model id
 * @param {string} [input.alias]  display name (defaults to modelId)
 * @param {number} [input.context]
 * @param {string[]} [input.agents]
 * @param {"write"|"remove"} [input.mode]
 * @param {boolean} [input.dryRun] inspect only, touch nothing
 * @param {string} [input.home]
 */
export function writeAgents(input) {
  const {
    baseURL,
    modelId,
    alias = modelId,
    context = 262_144,
    agents = AGENT_NAMES,
    mode = "write",
    dryRun = false,
    home = os.homedir(),
  } = input ?? {};
  if (mode === "write" && (!baseURL || !modelId)) return { ok: false, error: "baseURL and modelId are required", results: [] };
  const paths = agentPaths(home);
  const results = [];
  const modalities = normalizeModalities(input?.modalities);

  for (const agent of agents) {
    const editor = EDITORS[agent];
    if (!editor) {
      results.push({ agent, status: "error", error: `unknown agent "${agent}"`, residue: 0, localEntries: 0, syntaxOk: false });
      continue;
    }
    let files = paths[agent].filter((file) => fs.existsSync(file));
    // ZCode reads both of its config files, so writing the provider to each one made
    // the model appear twice in its picker. Write the primary and strip our entry
    // from the others, keeping exactly one.
    // ZCode reads whichever file is in rules mode; otherwise its main config. Only
    // that one is written, so the model appears once in the picker.
    // ZCode keeps custom providers in config.json and per-provider rules in
    // provider_config.json; writing to both made the model show up twice, so the
    // provider goes to config.json and the rules file is cleaned instead.
    // ZCode documents provider_config.json (providerConfigRules, api.baseUrl) as the
    // place for custom providers; config.json keeps the older options.baseURL shape.
    const zcodePrimary =
      agent === "zcode"
        ? files.find((file) => file.endsWith("provider_config.json")) ?? files[0] ?? null
        : null;
    if (zcodePrimary) files = [zcodePrimary];
    if (files.length === 0 && mode === "write" && agent === "dsh") {
      // the DSH patch file is optional until something writes to it
      files.push(paths[agent][0]);
    }
    if (files.length === 0) {
      results.push({
        agent,
        status: "skipped",
        reason: `no config file at ${paths[agent][0]}`,
        residue: 0,
        localEntries: 0,
        syntaxOk: true,
      });
      continue;
    }
    if (dryRun) {
      // Three honest answers: already ours, pointing at another local endpoint
      // (stale — a write would replace it), or nothing local at all.
      const text = files.map((file) => read(file)).join("\n");
      const ours = text.includes(PROVIDER_NAME) || (baseURL ? text.includes(baseURL) : false);
      const local = files.some((file) => LOCAL_RE.test(read(file)));
      const status = ours ? "present" : local ? "stale" : "absent";
      results.push({ agent, status, files, residue: 0, localEntries: ours ? 1 : 0, syntaxOk: true, dryRun: true });
      continue;
    }
    const options = { baseURL, modelId, alias, context, modalities, makeDefault: Boolean(input?.makeDefault) };
    const perFile = [];
    for (const file of files) {
      try {
        perFile.push(editor(file, mode, options));
      } catch (error) {
        perFile.push({ status: "error", file, error: error?.message ?? String(error) });
      }
    }
    const failed = perFile.some((r) => r.status === "error");
    if (zcodePrimary) {
      for (const other of paths[agent].filter((file) => file !== zcodePrimary && fs.existsSync(file))) {
        try {
          editZcode(other, "remove", options);
        } catch {
          /* a config we cannot read is left alone */
        }
      }
    }
    const syntaxOk = perFile.every((r) => r.syntaxOk !== false);
    const ruleOk = perFile.every((r) => r.ruleOk !== false);
    const residue = perFile.reduce((sum, r) => sum + (r.residue ?? 0), 0);
    const localEntries = perFile.reduce((sum, r) => sum + (r.localProviders ?? 0), 0);
    let status = failed ? "error" : perFile.some((r) => r.status === "written") ? "written" : perFile.some((r) => r.status === "removed") ? "removed" : "noop";
    if (!failed && (!syntaxOk || !ruleOk)) status = "error";
    // The verdict is "stale entries left over, or nothing local at all". Counting
    // files does not work: ZCode keeps two, and its rules file legitimately reports
    // zero providers, so a good two-file write looked like a failure.
    const rulesOk = perFile.some((row) => row.ruleOk === true);
    if (!failed && mode === "write" && (residue !== 0 || (!rulesOk && localEntries === 0))) status = "error";
    if (!failed && mode === "remove" && localEntries !== 0) status = "error";
    // ask DSH itself whether the file composes, where that is possible
    let verification = null;
    if (agent === "dsh" && mode === "write" && status === "written" && process.env.SPARK_DASH_VERIFY !== "0") {
      const first = perFile.find((row) => row.files?.[0] ?? row.file);
      const target = first?.files?.[0] ?? first?.file;
      if (target) {
        try {
          verification = verifyWithDsh(target);
        } catch {
          verification = { verified: "structural", note: "verification failed" };
        }
      }
    }
    results.push({
      agent,
      status,
      files: perFile.flatMap((r) => r.files ?? (r.file ? [r.file] : [])),
      verified: verification?.verified ?? null,
      verifyNote: verification?.note ?? null,
      residue,
      localEntries,
      syntaxOk,
      details: perFile,
      error: failed ? perFile.find((r) => r.status === "error")?.error : undefined,
    });
  }

  const ok = results.every((r) => r.status !== "error");
  return { ok, mode, baseURL, modelId, alias, context, results };
}
