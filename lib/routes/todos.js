/**
 * Team todos, attachments, AI one-liner parse, summary badges, and visible members routes (REQ-011).
 */
import { gatewayConfig, sessionInfo } from "../gateway.js";

export function todosRoutes(ctx) {
  const { sendJson, body, todoGatewayCall, todoGatewayDownload } = ctx;
  return [
    {
      path: "/spark-dash/api/todos",
      handler: async (req, res) => {
        try {
          if (req.method === "GET") {
            const url = new URL(req.url ?? "/", "http://local");
            const scope = url.searchParams.get("scope") || "mine";
            const statusFilter = url.searchParams.get("status") || "open";
            const projectId = url.searchParams.get("project_id") || "";
            const out = await todoGatewayCall("/v1/op/todos", {
              action: "list",
              scope,
              status: statusFilter,
              ...(projectId ? { project_id: projectId } : {}),
            });
            return sendJson(res, out?.status >= 400 && out.status < 500 ? out.status : 200, out);
          }
          if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "GET or POST" });
          const input = await body(req);
          const action = String(input.action ?? "");
          if (!["list", "summary", "create", "update", "reply", "transfer", "accept_transfer", "reject_transfer", "cancel_transfer", "delete"].includes(action)) {
            return sendJson(res, 400, { ok: false, error: `unknown todo action "${action}"` });
          }
          const out = await todoGatewayCall("/v1/op/todos", input);
          sendJson(res, out?.status >= 400 && out.status < 500 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/todos/attachments",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const action = String(input.action ?? "");
          if (!["upload", "delete", "read"].includes(action)) {
            return sendJson(res, 400, { ok: false, error: `unknown attachment action "${action}"` });
          }
          const out = await todoGatewayCall("/v1/op/todos/attachments", input, { timeoutMs: 45_000 });
          sendJson(res, out?.status >= 400 && out.status < 600 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/todos/attachments/download",
      handler: async (req, res) => {
        if (req.method !== "GET") return sendJson(res, 405, { ok: false, error: "GET only" });
        try {
          const url = new URL(req.url ?? "/", "http://local");
          const id = Number(url.searchParams.get("id"));
          if (!Number.isInteger(id) || id <= 0) return sendJson(res, 400, { ok: false, error: "valid attachment id is required" });
          const dl = await todoGatewayDownload(`/v1/op/todos/attachments/${id}`);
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
    {
      path: "/spark-dash/api/todos/parse",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const out = await todoGatewayCall(
            "/v1/op/todos/parse",
            {
              text: String(input.text ?? ""),
              ...(input.default_project_id != null ? { default_project_id: input.default_project_id } : {}),
            },
            { timeoutMs: 45_000 }
          );
          sendJson(res, out?.status >= 400 && out.status < 600 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/todos/summary",
      handler: async (_req, res) => {
        try {
          if (!sessionInfo() && !gatewayConfig().admin) {
            return sendJson(res, 200, { ok: false, myOpenCount: 0, myOverdueCount: 0 });
          }
          const out = await todoGatewayCall("/v1/op/todos", { action: "summary" });
          sendJson(res, 200, out);
        } catch (error) {
          sendJson(res, 200, { ok: false, myOpenCount: 0, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/members",
      handler: async (_req, res) => {
        try {
          const out = await todoGatewayCall("/v1/op/members", {});
          sendJson(res, out?.status >= 400 && out.status < 500 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/comments",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const action = String(input.action ?? "list");
          if (!["list", "add", "create", "delete"].includes(action)) {
            return sendJson(res, 400, { ok: false, error: `unknown comment action "${action}"` });
          }
          const out = await todoGatewayCall("/v1/op/comments", input);
          sendJson(res, out?.status >= 400 && out.status < 500 ? out.status : 200, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
  ];
}
