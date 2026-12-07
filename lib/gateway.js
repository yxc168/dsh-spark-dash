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
export async function gatewayCall(route, body = {}, { admin = false, device = null, timeoutMs = 20_000 } = {}) {
  const { baseURL } = gatewayConfig();
  const headers = { "Content-Type": "application/json" };
  if (admin) {
    const token = readText(ADMIN_TOKEN);
    if (!token) return { ok: false, error: "this machine has no admin token" };
    headers["x-spark-dash-admin"] = token;
  }
  if (device) headers["x-spark-dash-device"] = device;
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
  const { device } = gatewayConfig();
  if (!device) return { ok: false, error: "this machine is not approved yet" };
  return gatewayCall(`/v1/op/${op}`, body, { device });
}
