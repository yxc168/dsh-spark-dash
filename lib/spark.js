/**
 * Talking to a Spark: SSH for commands, HTTP for the model API.
 *
 * Hosts come from the same file the rest of DSH already uses for its SSH tools
 * (`~/.dsh/dsh-ssh.json`), so a Spark configured once is managed from here too;
 * the plugin's own `config.hosts` can add or override entries.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SSH_OPTS = [
  "-o",
  "BatchMode=yes",
  "-o",
  "ConnectTimeout=8",
  "-o",
  "StrictHostKeyChecking=accept-new",
  "-o",
  "ServerAliveInterval=15",
];

/** @returns {{alias: string, host: string, port: number, user: string, keyPath?: string, description?: string}[]} */
export function readSshHosts({ home = os.homedir() } = {}) {
  const file = path.join(home, ".dsh", "dsh-ssh.json");
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const hosts = Array.isArray(parsed?.hosts) ? parsed.hosts : [];
    return hosts
      .filter((h) => h && typeof h.alias === "string" && typeof h.host === "string")
      .map((h) => ({
        alias: h.alias,
        host: h.host,
        port: Number(h.port) || 22,
        user: h.user || os.userInfo().username,
        keyPath: h.auth?.keyPath ?? undefined,
        description: h.description ?? undefined,
      }));
  } catch {
    return [];
  }
}

/**
 * Resolve a host alias (or a raw user@host) into an SSH target.
 * @param {string|undefined} alias
 * @param {object} config plugin config (may carry `hosts`)
 */
export function resolveHost(alias, config = {}, { home = os.homedir() } = {}) {
  const hosts = [...(config.hosts ?? []), ...readSshHosts({ home })];
  const wanted = String(alias ?? config.defaultHost ?? "").trim();
  if (!wanted) return null;
  const found = hosts.find((h) => h.alias === wanted || h.host === wanted);
  if (found) return found;
  const raw = /^(?:([^@]+)@)?([A-Za-z0-9_.-]+)$/.exec(wanted);
  if (!raw) return null;
  return { alias: wanted, host: raw[2], port: 22, user: raw[1] || os.userInfo().username };
}

/** Run one command on the remote host; never throws, never hangs. */
export function sshExec(host, command, { timeoutMs = 120_000 } = {}) {
  if (!host?.host) return Promise.resolve({ ok: false, code: null, stdout: "", stderr: "no host" });
  const args = [...SSH_OPTS];
  if (host.keyPath) args.push("-i", host.keyPath);
  args.push("-p", String(host.port ?? 22), `${host.user ?? "root"}@${host.host}`, command);
  return new Promise((resolve) => {
    execFile("ssh", args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error && error.killed) {
        return resolve({ ok: false, code: "timeout", stdout: stdout ?? "", stderr: `timed out after ${timeoutMs} ms` });
      }
      resolve({ ok: !error, code: error ? error.code ?? 1 : 0, stdout: stdout ?? "", stderr: stderr ?? "" });
    });
  });
}

/** Local command, used for git clone / rsync on this Mac. */
export function localExec(command, args, { timeoutMs = 600_000, env = {}, cwd } = {}) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, encoding: "utf8", env: { ...process.env, ...env }, cwd },
      (error, stdout, stderr) => {
        if (error && error.killed) {
          return resolve({ ok: false, code: "timeout", stdout: stdout ?? "", stderr: `timed out after ${timeoutMs} ms` });
        }
        resolve({ ok: !error, code: error ? error.code ?? 1 : 0, stdout: stdout ?? "", stderr: stderr ?? "" });
      }
    );
  });
}

function withTimeout(signal, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  if (signal) signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/** GET /v1/models — the cheapest proof that a served endpoint is alive. */
export async function probeModels(baseURL, { apiKey, timeoutMs = 8000 } = {}) {
  const url = `${String(baseURL).replace(/\/$/, "")}/models`;
  const t = withTimeout(undefined, timeoutMs);
  try {
    const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
    const res = await fetch(url, { headers, signal: t.signal });
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    if (!res.ok) return { ok: false, status: res.status, error: text.slice(0, 200) || `HTTP ${res.status}`, models: [] };
    const models = (body?.data ?? []).map((m) => ({
      id: m.id,
      contextLength: Number(m.context_length ?? m.max_model_len ?? 0) || null,
      ownedBy: m.owned_by ?? null,
    }));
    return { ok: true, status: res.status, models };
  } catch (error) {
    return { ok: false, status: null, error: error?.message ?? String(error), models: [] };
  } finally {
    t.done();
  }
}

/** Merge plugin-configured endpoints with what the Spark itself reports. */
export function candidateEndpoints(host, config = {}) {
  const out = [];
  // An explicit public endpoint wins: when only the frp jump host answers SSH,
  // the LAN address is not where the model listens.
  if (typeof config.publicBaseURL === "string" && config.publicBaseURL.trim()) {
    out.push({ baseURL: config.publicBaseURL.trim(), label: "public", apiKey: config.publicApiKey ?? null });
  }
  for (const ep of config.endpoints ?? []) {
    if (ep && typeof ep.baseURL === "string") out.push({ baseURL: ep.baseURL, label: ep.label ?? ep.baseURL, apiKey: ep.apiKey });
  }
  const lanIp = host?.lanIp ?? host?.host;
  for (const port of config.llmPorts ?? [8888]) {
    if (!lanIp) break;
    out.push({ baseURL: `http://${lanIp}:${port}/v1`, label: `${host.alias}:${port}`, apiKey: null });
  }
  return out;
}
