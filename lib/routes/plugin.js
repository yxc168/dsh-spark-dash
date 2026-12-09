/**
 * Plugin self-update, rollback, and controlled DSH restart routes (REQ-011).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scheduleRestart } from "../restart.js";
import { applyUpdate, checkUpdate, isPluginCopy, newestBackup, readUpdateState, rollback } from "../update-channel.js";

export function pluginRoutes(ctx) {
  const { sendJson, body, deps, jobs } = ctx;
  return [
    {
      /**
       * Breadcrumbs from the panel itself: the page posts one when the click lands
       * and one after its first paint. If a click ever makes the window stop
       * responding again, these lines say which step it reached.
       */
      path: "/spark-dash/api/trace",
      handler: async (req, res) => {
        if (req.method !== "POST") return sendJson(res, 405, { ok: false, error: "POST only" });
        try {
          const input = await body(req);
          const event = String(input.event ?? "").slice(0, 60) || "unknown";
          const detail = input.detail === null || input.detail === undefined ? "" : String(input.detail).slice(0, 120);
          const file = path.join(process.env.SPARK_DASH_HOME || path.join(os.homedir(), ".dsh", "spark-dash"), "open-trace.log");
          await fs.promises.appendFile(file, `${new Date().toISOString()} ${event}${detail ? ` ${detail}` : ""}\n`);
          const stat = await fs.promises.stat(file).catch(() => null);
          if (stat && stat.size > 128 * 1024) await fs.promises.writeFile(file, "");
          sendJson(res, 200, { ok: true });
        } catch (error) {
          sendJson(res, 500, { ok: false, error: error?.message ?? String(error) });
        }
      },
    },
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
      owner: true,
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
      owner: true,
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
      owner: true,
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
