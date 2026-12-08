/**
 * Plugin self-update, rollback, and controlled DSH restart routes (REQ-011).
 */
import { scheduleRestart } from "../restart.js";
import { applyUpdate, checkUpdate, isPluginCopy, newestBackup, readUpdateState, rollback } from "../update-channel.js";

export function pluginRoutes(ctx) {
  const { sendJson, body, deps, jobs } = ctx;
  return [
    {
      path: "/spark-dash/api/plugin",
      handler: async (_req, res) => {
        const running = deps.version ?? null;
        let info = { ok: false, error: "update check did not run" };
        try {
          info = await checkUpdate();
        } catch (error) {
          info = { ok: false, error: error?.message ?? String(error) };
        }
        let installed = false;
        try {
          installed = isPluginCopy();
        } catch {
          installed = false;
        }
        let state = {};
        try {
          state = readUpdateState();
        } catch {
          state = {};
        }
        let backup = null;
        try {
          backup = newestBackup()?.version ?? null;
        } catch {
          backup = null;
        }
        sendJson(res, 200, {
          ...info,
          running,
          installed,
          backup,
          pendingRestart: Boolean(running && info.current && running !== info.current),
          autoUpdatedAt: state.lastAppliedAt ?? null,
          autoUpdatedTo: state.lastAppliedTo ?? null,
          autoError: state.lastError ?? null,
          autoCheckedAt: state.lastCheckAt ?? null,
        });
      },
    },
    {
      path: "/spark-dash/api/plugin/rollback",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          sendJson(res, 200, rollback());
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/plugin/apply",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          sendJson(res, 200, await applyUpdate());
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
    {
      path: "/spark-dash/api/restart",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          if (input.confirm !== true) {
            return sendJson(res, 400, { ok: false, error: "restart needs an explicit confirmation" });
          }
          const running = [...jobs.values()].filter((job) => job.state === "running").length;
          if (running > 0 && input.force !== true) {
            return sendJson(res, 409, { ok: false, error: `${running} task(s) are running; confirm again to interrupt them`, running });
          }
          const out = scheduleRestart({ delaySeconds: Number(input.delaySeconds) || 4 });
          sendJson(res, out.ok ? 200 : 500, out);
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
  ];
}
