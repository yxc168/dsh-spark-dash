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
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { extractTgz } from "./tar.js";
import { fileURLToPath } from "node:url";

const PACKAGE_NAME = "dsh-spark-dash";
const HERE = path.dirname(fileURLToPath(import.meta.url));
/**
 * Where the plugin is installed from the app's point of view.
 *
 * Node resolves symlinks when it loads a module, so a profile that links to
 * `.dsh-plugins/…` (the Windows installer pins the dependency that way) makes this
 * module believe it lives outside the profile — and self-update then refuses to
 * run. The link that points back at this directory is the real install location.
 */
export function resolvePluginDir(packageRoot = path.dirname(HERE), home = os.homedir()) {
  if (isInstalledCopy(packageRoot)) return packageRoot;
  let real = null;
  try {
    real = fs.realpathSync(packageRoot);
  } catch {
    return packageRoot;
  }
  const root = path.join(home, ".dsh", "profiles");
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return packageRoot;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(root, entry.name, "node_modules", PACKAGE_NAME);
    try {
      if (!fs.existsSync(candidate)) continue;
      if (fs.realpathSync(candidate) === real) return candidate;
    } catch {
      /* skip an unreadable profile */
    }
  }
  return packageRoot;
}

const PLUGIN_DIR = resolvePluginDir();
const DEFAULT_MANIFEST = "https://ai.cangjiyuncang.cn/spark-dash-dist/latest.json";
// SPARK_DASH_HOME keeps a harness (and the end-to-end panel test) away from the
// real update state: the same override lib/gateway.js already honours.
const STATE_DIR = process.env.SPARK_DASH_HOME || path.join(os.homedir(), ".dsh", "spark-dash");
const UPDATE_STATE = path.join(STATE_DIR, "update-state.json");
const RETRY_AFTER_FAILURE_MS = 60 * 60 * 1000;

function ownPackage() {
  return JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8"));
}


/**
 * Is this a copy installed inside a DSH profile?
 *
 * Self-update replaces the plugin's own directory. Run from a source checkout (a
 * developer's working tree) that would rewrite the repository, so the file layout
 * is checked first and anything that is not `<profile>/node_modules/dsh-spark-dash`
 * refuses to update.
 */
/**
 * Is this directory really our package?
 *
 * Profiles are one layout, but a DSH workspace install (the plugin directory next to
 * the workspace, which is how the Windows installer ended up placing it) is just as
 * real. The guard exists to avoid replacing an unrelated directory, so it checks the
 * package's own name rather than its path.
 */
export function isPluginCopy(dir = PLUGIN_DIR) {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    return manifest?.name === PACKAGE_NAME && path.basename(dir) === PACKAGE_NAME;
  } catch {
    return false;
  }
}

export function isInstalledCopy(dir = PLUGIN_DIR) {
  // split on both separators: the check must read a Windows path the same way
  // whether it runs on Windows or is exercised by a test on macOS
  const parts = String(dir).replace(/[\\/]+$/, "").split(/[\\/]+/);
  const name = parts[parts.length - 1];
  const modules = parts[parts.length - 2];
  const profiles = parts[parts.length - 4];
  return name === PACKAGE_NAME && modules === "node_modules" && profiles === "profiles";
}

/**
 * The newest rollback point next to an installation, if any.
 * `node_modules/.dsh-spark-dash.bak-<version>`
 */
export function newestBackup(dir = PLUGIN_DIR) {
  const parent = path.dirname(path.resolve(dir));
  try {
    const candidates = fs
      .readdirSync(parent)
      .filter((entry) => entry.startsWith(`.${PACKAGE_NAME}.bak-`))
      .map((entry) => {
        const full = path.join(parent, entry);
        return { path: full, version: entry.slice(`.${PACKAGE_NAME}.bak-`.length), at: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.at - a.at);
    return candidates[0] ?? null;
  } catch {
    return null;
  }
}

/** Windows refuses to rename a directory while a file in it is open; retry briefly. */
function renameWithRetry(from, to, attempts = 12, waitMs = 250) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      const transient = ["EBUSY", "EPERM", "EACCES", "ENOTEMPTY"].includes(error?.code);
      if (!transient || attempt >= attempts) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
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


/** What the last automatic check did, for the panel to show. */
export function readUpdateState() {
  try {
    return JSON.parse(fs.readFileSync(UPDATE_STATE, "utf8"));
  } catch {
    return {};
  }
}

function writeUpdateState(patch) {
  const next = { ...readUpdateState(), ...patch };
  try {
    fs.mkdirSync(STATE_DIR, { recursive: true });
    fs.writeFileSync(UPDATE_STATE, `${JSON.stringify(next, null, 2)}\n`);
  } catch {
    /* a read-only home is not fatal; the panel just shows less */
  }
  return next;
}

/**
 * Update at Host start, without asking and without restarting anything.
 *
 * The colleagues should never have to open the panel to stay current: at every
 * start the Host checks our channel, and if the channel is newer it stages the new
 * files right away. The running process keeps the code it already loaded, so the
 * new version takes effect on the next start — no task is ever interrupted.
 *
 * Failures back off for an hour and are recorded, so a broken release cannot turn
 * every launch into a download attempt.
 */
export async function autoUpdateOnBoot({ manifestURL = DEFAULT_MANIFEST, force = false } = {}) {
  if (!isInstalledCopy()) return { skipped: "not an installed copy" };
  const state = readUpdateState();
  const now = Date.now();
  if (!force) {
    if (state.lastError && now - Number(state.lastErrorAt ?? 0) < RETRY_AFTER_FAILURE_MS) return { skipped: "recent failure" };
  }
  const info = await checkUpdate({ manifestURL });
  writeUpdateState({ lastCheckAt: now, lastCheckVersion: info.latest ?? null, lastCheckOk: Boolean(info.ok) });
  if (!info.ok) {
    writeUpdateState({ lastError: info.error, lastErrorAt: now });
    return { ok: false, error: info.error };
  }
  if (!info.newer) return { ok: true, upToDate: true, version: info.current };
  const applied = await applyUpdate({ manifestURL });
  if (!applied.ok) {
    writeUpdateState({ lastError: applied.error, lastErrorAt: Date.now() });
    return { ok: false, error: applied.error };
  }
  writeUpdateState({ lastAppliedAt: Date.now(), lastAppliedFrom: applied.from, lastAppliedTo: applied.to, lastError: null });
  return { ok: true, applied: true, from: applied.from, to: applied.to };
}


/**
 * Make the profile's record match what is actually installed.
 *
 * Self-update replaces the plugin directory directly, which leaves pnpm's record
 * pointing at whatever the profile was installed with. A later `pnpm install`
 * would then "restore" the old version from the store — silently undoing the
 * update. Writing the tarball into the profile and pointing the dependency at it
 * makes every future install resolve to this exact version, offline, without
 * GitHub.
 *
 * @returns {{dependency: string, tarball: string}|null}
 */
export function pinProfileDependency(profile, tarballBytes, version) {
  try {
    const deps = path.join(profile, ".dsh-plugins");
    fs.mkdirSync(deps, { recursive: true });
    const name = `${PACKAGE_NAME}-${version}.tgz`;
    const tarball = path.join(deps, name);
    fs.writeFileSync(tarball, tarballBytes);
    // keep the last two tarballs: the current pin and the rollback target
    fs.readdirSync(deps)
      .filter((entry) => entry.startsWith(`${PACKAGE_NAME}-`) && entry.endsWith(".tgz") && entry !== name)
      .map((entry) => ({ entry, at: fs.statSync(path.join(deps, entry)).mtimeMs }))
      .sort((a, b) => a.at - b.at)
      .slice(0, Math.max(0, fs.readdirSync(deps).filter((e) => e.endsWith(".tgz")).length - 2))
      .forEach(({ entry }) => fs.rmSync(path.join(deps, entry), { force: true }));

    const pkgPath = path.join(profile, "package.json");
    const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
    pkg.dependencies = pkg.dependencies ?? {};
    pkg.dependencies[PACKAGE_NAME] = `file:.dsh-plugins/${name}`;
    pkg.dsh = pkg.dsh ?? {};
    pkg.dsh.profile = pkg.dsh.profile ?? {};
    const bundles = Array.isArray(pkg.dsh.profile.bundles) ? pkg.dsh.profile.bundles : [];
    if (!bundles.includes(PACKAGE_NAME)) bundles.push(PACKAGE_NAME);
    pkg.dsh.profile.bundles = bundles;
    fs.writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
    return { dependency: `file:.dsh-plugins/${name}`, tarball };
  } catch {
    return null;
  }
}

/**
 * A free rollback path for an update away from `version`.
 *
 * `.dsh-spark-dash.bak-<version>` is the natural name, but a previous attempt may
 * already own it and Windows may refuse to delete it. A stale directory is never
 * worth failing an update over, so an occupied slot takes the next free suffix and
 * keeps its files; `newestBackup` orders by mtime, not by name.
 */
export function freeBackupPath(parent, version) {
  const base = path.join(parent, `.${PACKAGE_NAME}.bak-${version}`);
  if (!fs.existsSync(base)) return base;
  for (let index = 2; index < 100; index += 1) {
    const candidate = `${base}-${index}`;
    if (!fs.existsSync(candidate)) return candidate;
  }
  throw new Error(`no free backup name next to ${parent}`);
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
  if (!isPluginCopy(PLUGIN_DIR)) {
    return {
      ok: false,
      error:
        `refusing to self-update a directory that is not this plugin (${PLUGIN_DIR}). ` +
        (process.platform === "win32"
          ? "Run the installer instead: irm https://ai.cangjiyuncang.cn/spark-dash-dist/windows/install.ps1 | iex"
          : ""),
    };
  }
  // a workspace install has no profile package.json to pin
  const layout = isInstalledCopy(PLUGIN_DIR) ? "profile" : "workspace";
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
    try {
      extractTgz(tarball, unpacked);
    } catch (error) {
      return { ok: false, error: `cannot unpack the downloaded plugin: ${error?.message ?? error}` };
    }
    const incoming = path.join(unpacked, "package.json");
    if (!fs.existsSync(incoming)) return { ok: false, error: "the tarball has no package.json" };
    const version = JSON.parse(fs.readFileSync(incoming, "utf8")).version;
    if (version !== info.latest) return { ok: false, error: `tarball holds ${version}, manifest said ${info.latest}` };

    const swap = replaceInstall({ pluginDir: PLUGIN_DIR, unpackedDir: unpacked, version: info.latest });
    if (!swap.ok) return swap;
    const installed = swap.to;
    const backup = swap.backup;
    const pinned = layout === "profile" ? pinProfileDependency(profileDir(), bytes, installed) : null;
    return { ok: true, from, to: installed, layout, backup, dependency: pinned?.dependency ?? null, restartRequired: true };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/**
 * Swap an unpacked copy into place, keeping the old directory as the rollback
 * point. One function, because the field failure was in exactly this code: the
 * self-test on a real machine must exercise the same swap the update uses, not a
 * re-implementation of it.
 *
 * An existing backup is never deleted to make room: on Windows it can refuse to
 * be removed (EPERM - an open handle, antivirus, or a copy an interrupted attempt
 * left behind), and failing there is how every retry of an upgrade got stuck.
 */
export function replaceInstall({ pluginDir = PLUGIN_DIR, unpackedDir, version, from = null }) {
  const current = from ?? JSON.parse(fs.readFileSync(path.join(pluginDir, "package.json"), "utf8")).version;
  const backup = freeBackupPath(path.dirname(pluginDir), current);
  try {
    renameWithRetry(pluginDir, backup);
  } catch (error) {
    return {
      ok: false,
      error:
        `cannot move the current version aside (${error?.code ?? error}). ` +
        "On Windows this means a file is still open: quit DeepSeek Harness completely and run the update again.",
    };
  }
  try {
    fs.cpSync(unpackedDir, pluginDir, { recursive: true });
  } catch (error) {
    // put the old version back rather than leave a broken install
    fs.rmSync(pluginDir, { recursive: true, force: true });
    try {
      renameWithRetry(backup, pluginDir);
    } catch {
      /* the backup is still on disk; the caller reports its path */
    }
    return { ok: false, error: `copy failed and was rolled back: ${error?.message ?? error}`, backup };
  }
  const installed = JSON.parse(fs.readFileSync(path.join(pluginDir, "package.json"), "utf8")).version;
  if (installed !== version) return { ok: false, error: `after install the directory says ${installed}`, backup };
  return { ok: true, from: current, to: installed, backup };
}

/** Put the previous version back, if one was kept. */
export function rollback(backupPath) {
  const target = backupPath || newestBackup()?.path;
  if (!target || !fs.existsSync(target)) return { ok: false, error: "no backup to roll back to" };
  const current = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8")).version;
  const aside = path.join(path.dirname(PLUGIN_DIR), `.${PACKAGE_NAME}.bad-${current}`);
  fs.rmSync(aside, { recursive: true, force: true });
  renameWithRetry(PLUGIN_DIR, aside);
  renameWithRetry(target, PLUGIN_DIR);
  return { ok: true, restored: JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "package.json"), "utf8")).version, restartRequired: true };
}
