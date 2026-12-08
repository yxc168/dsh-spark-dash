/**
 * The client half of the authorisation gateway.
 *
 * The gateway runs on the Spark and is published at an HTTPS address the owner
 * hands out. Two credentials live on disk, never in the repository:
 *
 *   ~/.dsh/spark-dash/session.json  the signed-in account (30 days, per machine)
 *   ~/.dsh/spark-dash/admin.token   only on the owner's machine; it can administer
 *                                   accounts even before anyone signs in
 *
 * Guests never hold the Spark's SSH key, so a guest install cannot reach the
 * machine any other way.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// SPARK_DASH_HOME lets a test (or a portable setup) point the state elsewhere;
// os.homedir() ignores HOME on Windows, so a test that only set HOME silently
// read the developer's real token and reported the wrong role.
const STATE_DIR = process.env.SPARK_DASH_HOME || path.join(os.homedir(), ".dsh", "spark-dash");
const ADMIN_TOKEN = path.join(STATE_DIR, "admin.token");
const DEVICE_ID = path.join(STATE_DIR, "device.json");
const GATEWAY = path.join(STATE_DIR, "gateway.json");
const SESSION = path.join(STATE_DIR, "session.json");

const DEFAULT_BASE = "https://ai.cangjiyuncang.cn/spark-dash-gateway";

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch {
    return "";
  }
}

function writeSecret(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, value, { mode: 0o600 });
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* a filesystem without modes is not fatal */
  }
}

/** The signed-in account on this machine, if the session file exists and has not expired. */
export function sessionInfo() {
  try {
    const saved = JSON.parse(readText(SESSION) || "{}");
    if (!saved.token) return null;
    if (saved.expiresAt && saved.expiresAt * 1000 < Date.now()) return null;
    return saved;
  } catch {
    return null;
  }
}

export function saveSession(session) {
  writeSecret(SESSION, JSON.stringify(session, null, 2));
}

export function clearSession() {
  try {
    fs.rmSync(SESSION, { force: true });
  } catch {
    /* ignore */
  }
}

/** Log in with a username and password; the session is stored for later calls. */
export async function login(username, password) {
  const identity = deviceIdentity();
  const out = await gatewayCall("/v1/auth/login", {
    username,
    password,
    deviceId: identity.deviceId,
    deviceName: identity.name,
  });
  if (out?.ok && out.token) {
    saveSession({
      token: out.token,
      username: out.username,
      role: out.role,
      expiresAt: out.expiresAt,
      // Group membership is decided on the gateway; keep the login-time copy so
      // the panel works before the first `me` round trip. An older gateway sends
      // no list at all — then the field stays absent and the panel falls back to
      // its role table instead of hiding every tab.
      ...(Array.isArray(out.capabilities) ? { capabilities: out.capabilities } : null),
      ...(Array.isArray(out.groups) ? { groups: out.groups } : null),
    });
  }
  return out;
}

/**
 * Ask the owner to approve a new account. No session is created: the request is
 * pending until the owner approves it, so returning `out` untouched is right.
 */
export async function register(username, password) {
  const identity = deviceIdentity();
  return gatewayCall("/v1/auth/register", {
    username,
    password,
    deviceId: identity.deviceId,
    deviceName: identity.name,
  });
}

/**
 * May this panel point the machine's own DSH at the gateway? (REQ-007)
 *
 * On a colleague's machine the answer is yes for their own account: that is how
 * their tool use gets counted. On the owner's machine only the owner's account
 * may do it — a colleague signing in on this Mac must not repoint the owner's
 * DSH at somebody else's token.
 */
export const dshAutoConfigured = (config, session) => {
  if (!session) return false;
  if (config?.admin && session.role !== "admin") return false;
  return true;
};

/**
 * Who this session is *now*, and the capabilities that come with it.
 *
 * Membership lives on the gateway: a panel that only read the login-time copy
 * would keep showing a tab after the owner took the group away.
 */
export async function whoami() {
  const info = sessionInfo();
  if (!info?.token) return null;
  const out = await gatewayCall("/v1/auth/me", {}, { session: info.token, timeoutMs: 5000 });
  if (!out?.ok) return null;
  const next = {
    ...info,
    role: out.role ?? info.role,
    ...(Array.isArray(out.capabilities) ? { capabilities: out.capabilities } : null),
    ...(Array.isArray(out.groups) ? { groups: out.groups } : null),
  };
  if (JSON.stringify(next) !== JSON.stringify(info)) saveSession(next);
  return out;
}

export async function logout() {
  const info = sessionInfo();
  if (info?.token) await gatewayCall("/v1/auth/logout", {}, { session: info.token });
  clearSession();
  return { ok: true };
}

export async function changePassword(current, next) {
  const info = sessionInfo();
  if (!info?.token) return { ok: false, error: "not signed in" };
  return gatewayCall("/v1/auth/password", { current, next }, { session: info.token });
}

/** Where the gateway lives and whether this machine is the admin. */
export function gatewayConfig() {
  let saved = {};
  try {
    saved = JSON.parse(readText(GATEWAY) || "{}");
  } catch {
    saved = {};
  }
  const admin = Boolean(readText(ADMIN_TOKEN));
  const session = sessionInfo();
  return {
    baseURL: String(saved.baseURL || DEFAULT_BASE).replace(/\/$/, ""),
    admin,
    mode: admin ? "admin" : session ? "member" : "unpaired",
  };
}

export function deviceIdentity() {
  try {
    const saved = JSON.parse(readText(DEVICE_ID) || "{}");
    if (saved.deviceId) return saved;
  } catch {
    /* fall through to a fresh identity */
  }
  const suffix = Math.random().toString(36).slice(2, 8);
  const deviceId = `dev-${Date.now().toString(36)}${suffix}`;
  const name = os.hostname().replace(/\.local$/, "") || "this machine";
  const identity = { deviceId, name, createdAt: Date.now() };
  writeSecret(DEVICE_ID, JSON.stringify(identity, null, 2));
  return identity;
}

/**
 * One call to the gateway.
 * @param {string} route path below the mount, e.g. "/v1/op/models"
 */
export async function gatewayCall(route, body = {}, { admin = false, session = null, timeoutMs = 20_000 } = {}) {
  const { baseURL } = gatewayConfig();
  const headers = { "Content-Type": "application/json" };
  if (admin) {
    const token = readText(ADMIN_TOKEN);
    if (!token) return { ok: false, error: "this machine has no admin token" };
    headers["x-spark-dash-admin"] = token;
  }
  const activeSession = session ?? sessionInfo()?.token ?? null;
  if (activeSession) headers["x-spark-dash-session"] = activeSession;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  try {
    const res = await fetch(`${baseURL}${route}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { ok: false, error: `unexpected answer (HTTP ${res.status}): ${text.slice(0, 120)}` };
    }
    return res.ok ? parsed : { ok: false, status: res.status, ...parsed };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Account administration.
 *
 * When a session exists it is the only credential sent: the session's role decides,
 * so a member who happens to run on the owner's machine cannot borrow that machine's
 * admin token. The token is used only when nobody is signed in.
 */
export async function adminCall(op, args = {}) {
  const session = sessionInfo();
  return gatewayCall(`/v1/admin/${op}`, args, { admin: !session && Boolean(gatewayConfig().admin) });
}

export const adminApi = {
  requests: () => gatewayCall("/v1/admin/requests", {}, { admin: true }),
  approve: (requestId, ttlDays) => gatewayCall("/v1/admin/approve", { requestId, ttlDays }, { admin: true }),
  reject: (requestId) => gatewayCall("/v1/admin/reject", { requestId }, { admin: true }),
  devices: () => gatewayCall("/v1/admin/devices", {}, { admin: true }),
  revoke: (deviceId) => gatewayCall("/v1/admin/revoke", { deviceId }, { admin: true }),
  audit: (limit = 50) => gatewayCall("/v1/admin/audit", { limit }, { admin: true }),
};

/** Read one operation with this machine's device token. */
export async function readOp(op, { body = {} } = {}) {
  if (!sessionInfo()) return { ok: false, error: "sign in first" };
  return gatewayCall(`/v1/op/${op}`, body, {});
}

/** Authenticated binary GET from the gateway (e.g. attachment download). */
export async function gatewayDownload(route, { admin = false, session = null, timeoutMs = 45_000 } = {}) {
  const { baseURL } = gatewayConfig();
  const headers = {};
  if (admin) {
    const token = readText(ADMIN_TOKEN);
    if (!token) return { ok: false, status: 401, error: "this machine has no admin token" };
    headers["x-spark-dash-admin"] = token;
  }
  const activeSession = session ?? sessionInfo()?.token ?? null;
  if (activeSession) headers["x-spark-dash-session"] = activeSession;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  try {
    const res = await fetch(`${baseURL}${route}`, { method: "GET", headers, signal: controller.signal });
    const buf = Buffer.from(await res.arrayBuffer());
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(buf.toString("utf8"));
        if (parsed?.error) msg = parsed.error;
      } catch {}
      return { ok: false, status: res.status, error: msg };
    }
    return {
      ok: true,
      status: res.status,
      buffer: buf,
      contentType: res.headers.get("content-type") || "application/octet-stream",
      contentDisposition: res.headers.get("content-disposition") || "attachment",
    };
  } catch (error) {
    return { ok: false, status: 502, error: error?.message ?? String(error) };
  } finally {
    clearTimeout(timer);
  }
}
