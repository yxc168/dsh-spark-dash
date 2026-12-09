/**
 * Admin users/menus/projects governance, users/overview aggregate, devices, and feedback routes (REQ-011, menus 0.50.0).
 */
import os from "node:os";
import { inspectAgents } from "../agents.js";
import { collectDiagnostics } from "../diagnose.js";
import { adminApi, adminCall, gatewayCall, gatewayConfig, sessionInfo } from "../gateway.js";

const safe = (promise, fallback) => promise.catch((error) => ({ ok: false, error: error?.message ?? String(error), ...fallback }));

export function usersRoutes(ctx) {
  const { sendJson, body, memberMode, home, deps } = ctx;
  const adminCallFn = deps.adminCall ?? adminCall;
  const getGwCfg = () => (deps.gatewayConfig ? deps.gatewayConfig() : gatewayConfig());
  const getSession = () => (deps.sessionInfo ? deps.sessionInfo() : sessionInfo());
  const isAdminActor = () => {
    const cfg = getGwCfg();
    const session = getSession();
    if (session) return session.role === "admin";
    return Boolean(cfg.admin);
  };

  return [
    {
      /**
       * REQ-011: Admin-only aggregate for Users workbench (REQ-028).
       * Fetches accounts, sessions, per-account menus, projects/orgs, and feedback in parallel
       * with partial-failure tolerance so the Users tab opens in one round-trip.
       */
      path: "/spark-dash/api/users/overview",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "GET only" });
        if (memberMode() || !isAdminActor()) {
          return sendJson(res, 403, { ok: false, error: "只有管理员能访问用户管理总览" });
        }
        try {
          const [accRes, sessRes, grpRes, projRes, fbRes] = await Promise.all([
            safe(adminCallFn("accounts", { action: "list" }), { accounts: [] }),
            safe(adminCallFn("sessions", { action: "list" }), { sessions: [] }),
            safe(adminCallFn("menus", { action: "list" }), { accounts: [], catalog: [] }),
            safe(adminCallFn("projects", { action: "list" }), { orgs: [], projects: [] }),
            safe(adminCallFn("feedback", {}), { feedback: [] }),
          ]);
          const partialErrors = {};
          for (const [k, r] of Object.entries({ accounts: accRes, sessions: sessRes, menus: grpRes, projects: projRes, feedback: fbRes })) {
            if (!r?.ok) partialErrors[k] = r?.error || "unavailable";
          }
          sendJson(res, 200, {
            ok: true,
            accounts: accRes?.ok ? (accRes.accounts ?? []) : [],
            sessions: sessRes?.ok ? (sessRes.sessions ?? []) : [],
            menus: grpRes?.ok ? (grpRes.accounts ?? []) : [],
            menuCatalog: grpRes?.ok ? (grpRes.catalog ?? []) : [],
            orgs: projRes?.ok ? (projRes.orgs ?? []) : [],
            projects: projRes?.ok ? (projRes.projects ?? []) : [],
            feedback: fbRes?.ok ? (fbRes.reports ?? fbRes.feedback ?? []) : [],
            partialErrors,
          });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/admin",
      owner: true,
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const op = String(input.op ?? "");
          if (!["accounts", "sessions", "feedback", "menus", "projects", "notify"].includes(op)) {
            return sendJson(res, 400, { ok: false, error: `unknown admin operation "${op}"` });
          }
          sendJson(res, 200, await adminCallFn(op, input.args ?? {}));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/gateway/admin",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const op = String(input.op ?? "");
          if (!["requests", "approve", "reject", "devices", "revoke", "audit"].includes(op)) {
            return sendJson(res, 400, { ok: false, error: `unknown admin operation "${op}"` });
          }
          if (!gatewayConfig().admin) {
            return sendJson(res, 200, { ok: false, error: "this machine is not the admin" });
          }
          const args = input.args ?? {};
          const out =
            op === "approve"
              ? await adminApi.approve(String(args.requestId ?? ""), Number(args.ttlDays) || undefined)
              : op === "reject"
                ? await adminApi.reject(String(args.requestId ?? ""))
                : op === "revoke"
                  ? await adminApi.revoke(String(args.deviceId ?? ""))
                  : op === "audit"
                    ? await adminApi.audit(Number(args.limit) || 50)
                    : await adminApi[op]();
          sendJson(res, 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/feedback",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const config = gatewayConfig();
          const session = sessionInfo();
          let agents = [];
          try {
            agents = inspectAgents({ home }).map((row) => ({
              agent: row.agent,
              configured: row.configured,
              providerPresent: row.providerPresent,
              files: row.files,
            }));
          } catch {
            agents = [];
          }
          const diagnostics = collectDiagnostics({ home });
          const report = {
            pluginVersion: deps.version ?? null,
            platform: process.platform,
            release: os.release(),
            mode: config.mode,
            gateway: config.baseURL,
            account: session?.username ?? null,
            role: session?.role ?? null,
            summary: String(input.summary ?? "").slice(0, 300),
            error: String(input.error ?? "").slice(0, 2000),
            userAgent: String(input.userAgent ?? "").slice(0, 300),
            agentResult: input.agentResult ?? null,
            pluginNote: input.pluginNote ?? null,
            pluginInfo: input.pluginInfo ?? null,
            agents,
            diagnostics,
            home,
          };
          const sent = await gatewayCall("/v1/feedback", report, { admin: config.admin && !session });
          sendJson(res, 200, sent?.ok ? { ok: true, id: sent.id } : { ok: false, error: sent?.error ?? "the server rejected the report" });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/feedback/list",
      handler: async (_req, res) => {
        try {
          if (memberMode()) return sendJson(res, 403, { ok: false, error: "只有管理员能查看反馈" });
          sendJson(res, 200, await adminCallFn("feedback", {}));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/admin/notify",
      handler: async (req, res) => {
        if (memberMode() || !isAdminActor()) {
          return sendJson(res, 403, { ok: false, error: "只有管理员能管理飞书通知配置" });
        }
        try {
          if (req.method === "GET") {
            return sendJson(res, 200, await adminCallFn("notify", { action: "get" }));
          }
          if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
          const input = await body(req);
          const action = String(input.action ?? "get");
          if (!["get", "save", "delete", "test"].includes(action)) {
            return sendJson(res, 400, { ok: false, error: `unknown notify action "${action}"` });
          }
          sendJson(res, 200, await adminCallFn("notify", input));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
  ];
}
