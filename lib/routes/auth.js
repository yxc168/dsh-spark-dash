/**
 * Authentication, personal MCP token, and gateway mode/op routes (REQ-011).
 */
import { changePassword, gatewayConfig, login, logout, readOp, register, sessionInfo, whoami } from "../gateway.js";

export function authRoutes(ctx) {
  const { sendJson, body, configureMemberDsh, todoGatewayCall } = ctx;
  return [
    {
      path: "/spark-dash/api/auth",
      handler: async (req, res) => {
        try {
          if (req.method === "GET") {
            const session = sessionInfo();
            const me = session ? await whoami() : null;
            const dsh = session ? await configureMemberDsh() : null;
            return sendJson(res, 200, {
              ok: Boolean(session),
              session: session ? { username: session.username, role: session.role, expiresAt: session.expiresAt } : null,
              capabilities: Array.isArray(me?.capabilities)
                ? me.capabilities
                : Array.isArray(session?.capabilities)
                  ? session.capabilities
                  : null,
              groups: me?.groups ?? session?.groups ?? [],
              config: gatewayConfig().baseURL,
              dsh,
            });
          }
          if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
          const input = await body(req);
          const action = String(input.action ?? "");
          if (action === "login") {
            const out = await login(String(input.username ?? ""), String(input.password ?? ""));
            if (out?.ok) out.dsh = await configureMemberDsh();
            return sendJson(res, 200, out);
          }
          if (action === "register") return sendJson(res, 200, await register(String(input.username ?? ""), String(input.password ?? "")));
          if (action === "logout") return sendJson(res, 200, await logout());
          if (action === "password") return sendJson(res, 200, await changePassword(String(input.current ?? ""), String(input.next ?? "")));
          return sendJson(res, 400, { ok: false, error: `unknown action "${action}"` });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/mcp/token",
      handler: async (req, res) => {
        try {
          if (req.method === "GET") {
            const out = await todoGatewayCall("/v1/auth/mcp-token", { action: "status" });
            return sendJson(res, out?.status >= 400 && out.status < 500 ? out.status : 200, out);
          }
          if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
          const input = await body(req);
          const action = String(input.action ?? "status");
          if (!["status", "rotate", "revoke"].includes(action)) {
            return sendJson(res, 400, { ok: false, error: `unknown mcp token action "${action}"` });
          }
          const out = await todoGatewayCall("/v1/auth/mcp-token", { action });
          sendJson(res, out?.status >= 400 && out.status < 500 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/gateway",
      handler: async (_req, res) => {
        try {
          const config = gatewayConfig();
          sendJson(res, 200, { ok: true, mode: config.mode, baseURL: config.baseURL });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/gateway/op",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const op = String(input.op ?? "");
          if (!["status", "models", "capabilities", "metrics", "dashboard"].includes(op)) {
            return sendJson(res, 400, { ok: false, error: `unknown read operation "${op}"` });
          }
          sendJson(res, 200, await readOp(op, { body: input.body ?? {} }));
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
  ];
}
