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

/**
 * Multiplexed connections: a batch of small commands (docker ps, curl, cat) paid a
 * full TCP + key handshake each time, which over the frp jump host is the single
 * biggest cost. One master connection per host is kept warm for two minutes.
 */
const CONTROL_DIR = path.join(os.homedir(), ".dsh", "spark-dash");
try {
  fs.mkdirSync(CONTROL_DIR, { recursive: true, mode: 0o700 });
} catch {
  /* a missing dir just means multiplexing is off */
}
// ssh refuses a socket path of 104+ bytes, and macOS temp dirs are long enough to
// blow that budget. A short, stable path under ~/.dsh does fit, and when it still
// would not, multiplexing is switched off rather than failing the command.
const CONTROL_PATH = path.join(CONTROL_DIR, "cm-%C");

/**
 * Connection multiplexing options for this platform and socket path.
 *
 * Windows OpenSSH has no ControlMaster/ControlPath: passing them makes every call
 * fail with an unsupported option, so the plugin would look broken on Windows
 * while working on macOS. The path length check is the other reason to drop the
 * options — a long socket path is refused by ssh itself.
 */
export function multiplexOptions(platform = process.platform, controlPath = CONTROL_PATH) {
  if (platform === "win32") return [];
  return controlPath.length + 44 < 100
    ? ["-o", "ControlMaster=auto", "-o", `ControlPath=${controlPath}`, "-o", "ControlPersist=120"]
    : [];
}

const MULTIPLEX_OPTS = multiplexOptions();

/**
 * At most this many ssh children at once, across every caller.
 *
 * The panel polls the dashboard while it is open, and a slow link used to let
 * those samples overlap: each one forked an ssh process, so a slow Spark became a
 * process storm inside the harness host — the process that also answers every
 * other request the window makes. A queue with a hard ceiling keeps one slow probe
 * from taking the whole app down with it; past the ceiling the call fails fast and
 * the caller retries on its own schedule.
 */
const SSH_CONCURRENCY = 4;
const SSH_QUEUE_MAX = 16;
let sshActive = 0;
const sshQueue = [];

function pumpSsh() {
  while (sshActive < SSH_CONCURRENCY && sshQueue.length > 0) {
    const { run, resolve } = sshQueue.shift();
    sshActive += 1;
    resolve(
      run().finally(() => {
        sshActive -= 1;
        pumpSsh();
      })
    );
  }
}

function withSshSlot(run) {
  if (sshActive < SSH_CONCURRENCY) {
    sshActive += 1;
    return run().finally(() => {
      sshActive -= 1;
      pumpSsh();
    });
  }
  if (sshQueue.length >= SSH_QUEUE_MAX) {
    return Promise.resolve({ ok: false, code: "busy", stdout: "", stderr: "too many ssh calls in flight" });
  }
  return new Promise((resolve) => {
    sshQueue.push({ run, resolve });
  });
}

/** Run one command on the remote host; never throws, never hangs. */
export function sshExec(host, command, { timeoutMs = 120_000, multiplex = true } = {}) {
  if (!host?.host) return Promise.resolve({ ok: false, code: null, stdout: "", stderr: "no host" });
  const args = [...SSH_OPTS, ...(multiplex ? MULTIPLEX_OPTS : [])];
  if (host.keyPath) args.push("-i", host.keyPath);
  args.push("-p", String(host.port ?? 22), `${host.user ?? "root"}@${host.host}`, command);
  return withSshSlot(
    () =>
      new Promise((resolve) => {
        execFile("ssh", args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024, encoding: "utf8" }, (error, stdout, stderr) => {
          if (error && error.killed) {
            return resolve({ ok: false, code: "timeout", stdout: stdout ?? "", stderr: `timed out after ${timeoutMs} ms` });
          }
          resolve({ ok: !error, code: error ? error.code ?? 1 : 0, stdout: stdout ?? "", stderr: stderr ?? "" });
        });
      })
  );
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

/**
 * Public URLs for the engine ports, learned from the Spark's own frp client.
 *
 * A Mac off the home LAN cannot reach `http://<lan-ip>:8888`, but the box already
 * publishes that port through frp. Reading `frpc.toml` gives the real mapping
 * (`localPort 8888 → remotePort 8081`), so discovery works without the user
 * hand-copying the public port into the plugin config.
 *
 * @returns {Promise<{baseURL: string, label: string}[]>}
 */
export async function publicFrpEndpoints(host, ports = [8888]) {
  const paths = ["~/.local/frp/frpc.toml", "~/.config/frp/frpc.toml", "/etc/frp/frpc.toml"];
  const res = await sshExec(host, `cat ${paths.join(" ")} 2>/dev/null | head -200`, { timeoutMs: 15_000 });
  if (!res.ok || !res.stdout.trim()) return [];
  const text = res.stdout;
  const server = /^\s*serverAddr\s*=\s*"([^"]+)"/m.exec(text);
  if (!server) return [];
  const out = [];
  for (const block of text.split(/\[\[proxies\]\]/).slice(1)) {
    const local = /^\s*localPort\s*=\s*(\d+)/m.exec(block);
    const remote = /^\s*remotePort\s*=\s*(\d+)/m.exec(block);
    const type = /^\s*type\s*=\s*"([^"]+)"/m.exec(block);
    if (!local || !remote) continue;
    if (type && type[1] !== "tcp") continue;
    for (const port of ports) {
      if (Number(local[1]) === Number(port)) {
        out.push({ baseURL: `http://${server[1]}:${remote[1]}/v1`, label: `frp ${port}→${remote[1]}` });
      }
    }
  }
  return out;
}

/**
 * Is this host reachable at all? A single cheap command with a short timeout, so
 * a dead LAN address costs a few seconds instead of failing the real request.
 */
export async function probeHost(host, { timeoutMs = 6000 } = {}) {
  if (!host?.host) return false;
  const res = await sshExec(host, "true", { timeoutMs });
  return res.ok;
}
