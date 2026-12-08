/**
 * Authorized projects, requirement/bug inbox, attachments, and legacy sites routes (REQ-011).
 */
import { adminCall, gatewayConfig, readOp, sessionInfo } from "../gateway.js";

export function projectsRoutes(ctx) {
  const { sendJson, body, todoGatewayCall, todoGatewayDownload } = ctx;
  return [
    {
      path: "/spark-dash/api/sites",
      handler: async (req, res) => {
        try {
          const config = gatewayConfig();
          if (req.method === "GET") {
            if (sessionInfo()) return sendJson(res, 200, await readOp("sites"));
            if (config.admin) return sendJson(res, 200, await adminCall("sites", { action: "list" }));
            return sendJson(res, 200, { ok: false, error: "sign in first" });
          }
          if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
          const input = await body(req);
          const action = String(input.action ?? "");
          if (!["save", "delete"].includes(action)) {
            return sendJson(res, 400, { ok: false, error: `unknown site action "${action}"` });
          }
          if (!config.admin) return sendJson(res, 403, { ok: false, error: "only the admin maintains the site cards" });
          sendJson(
            res,
            200,
            await adminCall("sites", {
              action,
              key: String(input.key ?? ""),
              name: String(input.name ?? ""),
              url: String(input.url ?? ""),
            })
          );
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/projects",
      handler: async (_req, res) => {
        try {
          const out = await todoGatewayCall("/v1/op/projects", {});
          sendJson(res, out?.status >= 400 && out.status < 500 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/projects/items",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const action = String(input.action ?? "inbox");
          if (!["inbox", "list", "create", "update", "delete"].includes(action)) {
            return sendJson(res, 400, { ok: false, error: `unknown project item action "${action}"` });
          }
          const out = await todoGatewayCall("/v1/op/projects/items", input);
          sendJson(res, out?.status >= 400 && out.status < 500 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/projects/attachments",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const action = String(input.action ?? "");
          if (!["upload", "delete", "read"].includes(action)) {
            return sendJson(res, 400, { ok: false, error: `unknown project attachment action "${action}"` });
          }
          const out = await todoGatewayCall("/v1/op/projects/attachments", input, { timeoutMs: 45_000 });
          sendJson(res, out?.status >= 400 && out.status < 600 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/projects/attachments/download",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "GET only" });
        try {
          const url = new URL(req.url ?? "/", "http://local");
          const id = Number(url.searchParams.get("id"));
          if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { ok: false, error: "valid attachment id is required" });
          const dl = await todoGatewayDownload(`/v1/op/projects/attachments/${id}`);
          if (!dl.ok || !dl.buffer) return sendJson(res, dl.status || 502, { ok: false, error: dl.error || "download failed" });
          res.writeHead(200, {
            "Content-Type": dl.contentType,
            "Content-Length": dl.buffer.length,
            "Content-Disposition": dl.contentDisposition,
            "X-Content-Type-Options": "nosniff",
            "Cache-Control": "no-store",
          });
          res.end(dl.buffer);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
  ];
}
