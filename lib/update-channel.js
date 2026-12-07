/**
 * The update channel, kept off GitHub on purpose.
 *
 * The colleagues' machines cannot reach GitHub, so an update has to arrive from
 * our own host: a `latest.json` manifest and a tarball next to it, both served
 * over the HTTPS host that already carries the authorisation gateway.
 *
 * Applying an update replaces the installed plugin directory in the DSH profile.
 * The installed copy is a plain directory (not a pnpm symlink), so the swap is a
 * rename: the old directory is kept as a rollback point, the new one is verified
 * by reading its own package.json, and DSH is told to restart — never restarted
 * automatically, because a restart interrupts whatever an agent is doing.
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_DIR = path.dirname(HERE);
const DEFAULT_MANIFEST = "https://ai.cangjiyuncang.cn/spark-dash-dist/latest.json";
const PACKAGE_NAME = "dsh-spark-dash";

function ownPackage() {
  return JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8"));
}

/** True when `a` is a newer dotted version than `b`. */
export function isNewer(a, b) {
  // pre-release and build metadata are not part of the ordering here: `1.2.3-rc.4`
  // is the same release line as `1.2.3`, so it must never look like an upgrade
  const parse = (value) =>
    String(value ?? "")
      .split(/[+-]/)[0]
      .split(".")
      .map((part) => Number.parseInt(part, 10) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

/** Where this plugin is installed, as DSH sees it. */
export function installPath() {
  return PLUGIN_DIR;
}

/** The profile directory that contains the installed plugin. */
export function profileDir() {
  // <profile>/node_modules/dsh-spark-dash/lib → <profile>
  return path.resolve(PLUGIN_DIR, "..", "..");
}

/** Ask the channel what it has, without changing anything. */
export async function checkUpdate({ manifestURL = DEFAULT_MANIFEST, timeoutMs = 12_000 } = {}) {
  const current = ownPackage().version;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  try {
    // a cache-busting stamp: an edge cache serving yesterday's manifest is exactly
    // how an update offer turned into a checksum mismatch
    const stamped = `${manifestURL}${manifestURL.includes("?") ? "&" : "?"}t=${Date.now()}`;
    const res = await fetch(stamped, { signal: controller.signal, headers: { "cache-control": "no-cache" } });
    if (!res.ok) return { ok: false, error: `channel answered HTTP ${res.status}`, current };
    const manifest = await res.json();
    const latest = String(manifest.version ?? "");
    return {
      ok: true,
      current,
      latest,
      newer: isNewer(latest, current),
      notes: manifest.notes ?? "",
      publishedAt: manifest.publishedAt ?? null,
      size: manifest.size ?? null,
      url: new URL(manifest.tgz ?? "", manifestURL).toString(),
      sha256: manifest.sha256 ?? null,
    };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error), current };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Download, verify and install the channel's version over this installation.
 * @returns {Promise<{ok: boolean, from?: string, to?: string, backup?: string, restartRequired?: boolean, error?: string}>}
 */
export async function applyUpdate({ manifestURL = DEFAULT_MANIFEST } = {}) {
  const info = await checkUpdate({ manifestURL });
  if (!info.ok) return { ok: false, error: info.error };
  if (!info.newer) return { ok: false, error: `already on ${info.current}` };
  const from = info.current;

  const work = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-update-"));
  try {
    const tarball = path.join(work, "plugin.tgz");
    const res = await fetch(`${info.url}${info.url.includes("?") ? "&" : "?"}t=${Date.now()}`, { redirect: "follow" });
    if (!res.ok) return { ok: false, error: `download answered HTTP ${res.status}` };
    const bytes = Buffer.from(await res.arrayBuffer());
    if (info.sha256) {
      const actual = createHash("sha256").update(bytes).digest("hex");
      if (actual !== info.sha256) return { ok: false, error: `checksum mismatch (expected ${info.sha256.slice(0, 12)}…, got ${actual.slice(0, 12)}…)` };
    }
    fs.writeFileSync(tarball, bytes);

    // npm tarballs wrap everything in a `package/` directory
    const unpacked = path.join(work, "unpacked");
    fs.mkdirSync(unpacked, { recursive: true });
    execFileSync("tar", ["-xzf", tarball, "-C", unpacked, "--strip-components=1"], { stdio: "pipe" });
    const incoming = path.join(unpacked, "package.json");
    if (!fs.existsSync(incoming)) return { ok: false, error: "the tarball has no package.json" };
    const version = JSON.parse(fs.readFileSync(incoming, "utf8")).version;
    if (version !== info.latest) return { ok: false, error: `tarball holds ${version}, manifest said ${info.latest}` };

    // swap: keep the old directory as the rollback point
    const backup = path.join(path.dirname(PLUGIN_DIR), `.${PACKAGE_NAME}.bak-${from}`);
    fs.rmSync(backup, { recursive: true, force: true });
    fs.renameSync(PLUGIN_DIR, backup);
    try {
      fs.cpSync(unpacked, PLUGIN_DIR, { recursive: true });
    } catch (error) {
      // put the old version back rather than leave a broken install
      fs.rmSync(PLUGIN_DIR, { recursive: true, force: true });
      fs.renameSync(backup, PLUGIN_DIR);
      return { ok: false, error: `copy failed and was rolled back: ${error?.message ?? error}` };
    }
    const installed = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8")).version;
    if (installed !== info.latest) return { ok: false, error: `after install the directory says ${installed}`, backup };
    return { ok: true, from, to: installed, backup, restartRequired: true };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** Put the previous version back, if one was kept. */
export function rollback(backupPath) {
  if (!backupPath || !fs.existsSync(backupPath)) return { ok: false, error: "no backup to roll back to" };
  const current = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8")).version;
  const aside = path.join(path.dirname(PLUGIN_DIR), `.${PACKAGE_NAME}.bad-${current}`);
  fs.rmSync(aside, { recursive: true, force: true });
  fs.renameSync(PLUGIN_DIR, aside);
  fs.renameSync(backupPath, PLUGIN_DIR);
  return { ok: true, restored: JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8")).version, restartRequired: true };
}
