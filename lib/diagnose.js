/**
 * Everything worth knowing about this machine, collected for a problem report.
 *
 * The same facts used to be gathered by a separate PowerShell script because the
 * plugin only looked at the agent paths it knew about. That was the wrong shape: a
 * report has to answer "which copy of the plugin is running, which config does the
 * app actually read, and what is in it" without the user running anything else.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_ENTRIES = 60;
const MAX_TEXT = 4096;
const SKIP = new Set(["node_modules", ".git", ".cache", "Cache", "GPUCache"]);

function walk(root, depth, visit) {
  if (depth > 5) return;
  let children = [];
  try {
    children = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const child of children) {
    if (SKIP.has(child.name)) continue;
    const full = path.join(root, child.name);
    if (child.isDirectory()) {
      visit({ type: "dir", name: child.name, full });
      walk(full, depth + 1, visit);
    } else {
      visit({ type: "file", name: child.name, full });
    }
  }
}

/** Candidate roots, most specific first, without duplicates. */
export function diagnosticRoots(home = os.homedir(), cwd = process.cwd()) {
  const roots = [
    path.join(home, ".dsh"),
    path.join(home, "Documents", "deepseek-harness"),
    path.join(home, "deepseek-harness"),
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
    cwd,
  ].filter(Boolean);
  const parents = [];
  let probe = cwd;
  for (let depth = 0; depth < 3 && probe; depth += 1) {
    const parent = path.dirname(probe);
    if (parent === probe) break;
    parents.push(parent);
    probe = parent;
  }
  return [...new Set([...roots, ...parents])].filter((root) => {
    try {
      return fs.existsSync(root) && fs.statSync(root).isDirectory();
    } catch {
      return false;
    }
  });
}

/**
 * @returns {{installDirs: object[], cordisFiles: object[], agentFiles: object[], env: object, process: object}}
 */
/** Whether `require('electron')` resolves here, i.e. whether this is the app main. */
function probeElectron() {
  try {
    // eslint-disable-next-line no-undef
    const req = globalThis.require ?? null;
    if (typeof req !== "function") return "no-require";
    const electron = req("electron");
    return electron?.app ? "app" : "module-without-app";
  } catch (error) {
    return `error: ${error?.message ?? String(error)}`.slice(0, 80);
  }
}

export function collectDiagnostics({ home = os.homedir(), cwd = process.cwd(), roots } = {}) {
  // which installer was used, if it left its marker
  let installer = null;
  for (const candidate of [path.join(home, "spark-dash", "install.json"), path.join(process.env.DSH_HOME ?? path.join(home, ".dsh"), "spark-dash", "install.json")]) {
    try {
      if (fs.existsSync(candidate)) {
        installer = { file: candidate, ...JSON.parse(fs.readFileSync(candidate, "utf8")) };
        break;
      }
    } catch {
      installer = { file: candidate, error: "unreadable" };
    }
  }
  const installDirs = [];
  const cordisFiles = [];
  const agentFiles = [];
  const seen = new Set();
  const agentPaths = [
    path.join(home, ".zcode", "v2", "config.json"),
    path.join(home, ".zcode", "v2", "provider_config.json"),
    path.join(home, ".hermes", "config.yaml"),
    path.join(home, ".config", "mimocode", "mimocode.jsonc"),
    path.join(home, ".config", "mimocode", "mimocode.json"),
  ];
  if (process.env.APPDATA) {
    agentPaths.push(
      path.join(process.env.APPDATA, "zcode", "config.json"),
      path.join(process.env.APPDATA, "zcode", "v2", "config.json"),
      path.join(process.env.APPDATA, "hermes", "config.yaml"),
      path.join(process.env.LOCALAPPDATA ?? "", "hermes", "config.yaml")
    );
  }
  for (const file of agentPaths) {
    if (!file || seen.has(file)) continue;
    seen.add(file);
    if (!fs.existsSync(file)) continue;
    let content = "";
    try {
      content = fs.readFileSync(file, "utf8").slice(0, MAX_TEXT);
    } catch {
      continue;
    }
    agentFiles.push({ file, content, hasProvider: content.includes("dgx-spark-local") });
  }

  for (const root of roots ?? diagnosticRoots(home, cwd)) {
    walk(root, 0, (entry) => {
      if (installDirs.length >= MAX_ENTRIES || cordisFiles.length >= MAX_ENTRIES) return;
      if (entry.type === "dir" && entry.name === "dsh-spark-dash") {
        const manifest = path.join(entry.full, "package.json");
        try {
          if (!fs.existsSync(manifest)) return;
          const pkg = JSON.parse(fs.readFileSync(manifest, "utf8"));
          if (pkg.name !== "dsh-spark-dash") return;
          installDirs.push({ dir: entry.full, version: pkg.version ?? null, mtime: fs.statSync(manifest).mtime.toISOString() });
        } catch {
          /* not our package */
        }
        return;
      }
      if (entry.type === "file" && /^cordis.*\.ya?ml$/i.test(entry.name)) {
        if (cordisFiles.some((row) => row.file === entry.full)) return;
        let content = "";
        try {
          content = fs.readFileSync(entry.full, "utf8").slice(0, MAX_TEXT);
        } catch {
          content = "(unreadable)";
        }
        let mtime = null;
        try {
          mtime = fs.statSync(entry.full).mtime.toISOString();
        } catch {
          /* name only */
        }
        cordisFiles.push({ file: entry.full, mtime, hasProvider: content.includes("dgx-spark-local"), content });
      }
    });
  }

  return {
    installer,
    installDirs,
    cordisFiles,
    agentFiles,
    // field names avoid anything the gateway redacts as a credential ("api_key"),
    // or the presence flags would be stripped from the report
    env: {
      sparkKeyConfigured: Boolean(process.env.QWEN_API_KEY),
      deepseekKeyConfigured: Boolean(process.env.DEEPSEEK_API_KEY),
    },
    process: {
      dshHome: process.env.DSH_HOME ?? null,
      // can this process quit/relaunch the app itself?
      electronVersion: process.versions.electron ?? null,
      electronModule: probeElectron(),
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      cwd,
      execPath: process.execPath,
    },
  };
}
