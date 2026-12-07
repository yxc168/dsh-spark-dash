/**
 * The client half of the authorisation gateway.
 *
 * The gateway runs on the Spark and is published at an HTTPS address the owner
 * hands out. Two credentials live on disk, never in the repository:
 *
 *   ~/.dsh/spark-dash/admin.token   only on the owner's machine; lets it approve,
 *                                   reject and revoke devices
 *   ~/.dsh/spark-dash/device.token  on a guest machine, issued after approval;
 *                                   only the read operations accept it
 *
 * Guests never hold the Spark's SSH key, so a guest install cannot reach the
 * machine any other way.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const STATE_DIR = path.join(os.homedir(), ".dsh", "spark-dash");
const ADMIN_TOKEN = path.join(STATE_DIR, "admin.token");
const DEVICE_TOKEN = path.join(STATE_DIR, "device.token");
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
    saveSession({ token: out.token, username: out.username, role: out.role, expiresAt: out.expiresAt });
  }
  return out;
}

/** Register with an invite code and a password chosen by the new account. */
export async function register(invite, username, password) {
  const identity = deviceIdentity();
  const out = await gatewayCall("/v1/auth/register", {
    invite,
    username,
    password,
    deviceId: identity.deviceId,
    deviceName: identity.name,
  });
  if (out?.ok && out.token) {
    saveSession({ token: out.token, username: out.username, role: out.role, expiresAt: out.expiresAt });
  }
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
  const device = readText(DEVICE_TOKEN);
  return {
    baseURL: String(saved.baseURL || DEFAULT_BASE).replace(/\/$/, ""),
    admin,
    device,
    mode: admin ? "admin" : device ? "guest" : "unpaired",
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

export function saveDeviceToken(token) {
  writeSecret(DEVICE_TOKEN, token);
}

export function clearDeviceToken() {
  try {
    fs.rmSync(DEVICE_TOKEN, { force: true });
  } catch {
    /* ignore */
  }
}

/**
 * One call to the gateway.
 * @param {string} route path below the mount, e.g. "/v1/op/models"
 */
export async function gatewayCall(route, body = {}, { admin = false, device = null, session = null, timeoutMs = 20_000 } = {}) {
  const { baseURL } = gatewayConfig();
  const headers = { "Content-Type": "application/json" };
  if (admin) {
    const token = readText(ADMIN_TOKEN);
    if (!token) return { ok: false, error: "this machine has no admin token" };
    headers["x-spark-dash-admin"] = token;
  }
  if (device) headers["x-spark-dash-device"] = device;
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

/** Ask to be let in. No credential is needed for this one call. */
export async function requestAccess(name) {
  const identity = deviceIdentity();
  const out = await gatewayCall("/v1/pair/request", { deviceId: identity.deviceId, name: name || identity.name });
  return { ...out, deviceId: identity.deviceId };
}

/** Poll a pending request; the token is delivered once, on the first successful poll. */
export async function pollAccess(requestId) {
  const out = await gatewayCall("/v1/pair/status", { requestId });
  if (out?.ok && out.token) saveDeviceToken(out.token);
  return out;
}

/**
 * Account administration.
 *
 * When a session exists it is the only credential sent: the session's role decides,
 * so a member who happens to run on the owner's machine cannot borrow that machine's
 * admin token. The token is used only when nobody is signed in (the owner's tooling).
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
  if (sessionInfo()) return gatewayCall(`/v1/op/${op}`, body, {});
  const { device } = gatewayConfig();
  if (!device) return { ok: false, error: "sign in first" };
  return gatewayCall(`/v1/op/${op}`, body, { device });
}
