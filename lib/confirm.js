/**
 * L2 confirmation for the host-side destructive routes (REQ-033, 0.53.0).
 *
 * The gateway owns L1 (待办删除/改派、项目归档). Model switching, deploying and
 * deleting run on this machine over SSH, so their L2 gate lives here, in front of
 * the route that spawns the job.
 *
 * The rule the requirement pins down: the name the user types is compared with a
 * name the SERVER read for itself -- the served model name from a fresh catalog
 * scan, or the repo name parsed from the URL -- never with a name echoed back by
 * the client. Otherwise a caller could type its own value and confirm itself.
 *
 * The audit line goes to the gateway's audit.log through the admin token, because
 * that is the one log people already read. It is best effort: an unreachable
 * gateway must not block an operation the user confirmed, so a failed write is
 * swallowed (the job record still shows the operation happened).
 */
import { adminCall, sessionInfo } from "./gateway.js";

export const LEVELS = Object.freeze({
  modelSwitch: "L2",
  modelDeploy: "L2",
  modelDelete: "L2",
  modelUpdate: "L2",
});

export const levelOf = (kind) => LEVELS[kind] ?? null;

export const normalizeName = (value) => String(value ?? "").trim().toLowerCase();

/** The name a person would recognise: served name, then container, then dir. */
export function modelDisplayName(model) {
  if (!model) return "";
  const served = String(model.servedModelName ?? "").trim();
  if (served) return served;
  const container = String(model.containerName ?? "").trim();
  if (container) return container;
  const dir = String(model.dir ?? "").trim();
  return dir ? dir.split("/").filter(Boolean).pop() ?? "" : "";
}

/** `owner/repo` out of a GitHub link, the same string the panel shows. */
export function repoNameFromUrl(url) {
  const match = String(url ?? "")
    .trim()
    .match(/github\.com[/:]([^/]+)\/([^/#?]+)/i);
  return match ? `${match[1]}/${match[2].replace(/\.git$/i, "")}` : "";
}

/**
 * Ask the request for an L2 confirmation. `expectedName` must come from the server.
 * Returns { ok, status, error, needConfirm, expected }.
 */
export function check(kind, input, expectedName) {
  const level = levelOf(kind);
  if (!level) throw new Error(`unknown confirm kind '${kind}'`);
  const expected = String(expectedName ?? "").trim();
  if (!expected) {
    return { ok: false, status: 400, error: "服务端无法确认资源名，已拒绝这个危险操作", needConfirm: level, expected: "" };
  }
  const payload = input && typeof input === "object" ? input : {};
  if (payload.confirm !== true) {
    return { ok: false, status: 400, error: "这是危险操作，请确认（L2）", needConfirm: level, expected };
  }
  if (normalizeName(payload.confirmName) !== normalizeName(expected)) {
    return { ok: false, status: 400, error: `这是危险操作，请确认：请输入资源名 ${expected} 以确认`, needConfirm: level, expected };
  }
  return { ok: true, status: 200, error: null, needConfirm: level, expected };
}

/** Best-effort audit into the gateway's audit.log (never throws, never blocks). */
export async function record(kind, resource, result, reason = null) {
  try {
    await adminCall("confirm-audit", {
      op: kind,
      actor: sessionInfo()?.username ?? null,
      resource: resource ?? null,
      confirmLevel: levelOf(kind),
      result,
      reason,
    });
  } catch {
    /* audit must not be the reason a confirmed operation fails */
  }
}

/** Gate + audit in the shape the routes want. */
export async function gate(kind, input, expectedName, resource = null) {
  const verdict = check(kind, input, expectedName);
  if (!verdict.ok) await record(kind, resource ?? expectedName, "denied", verdict.error);
  else await record(kind, resource ?? expectedName, "ok");
  return verdict;
}
