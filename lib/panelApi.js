/**
 * Declarative panel API router (REQ-011).
 *
 * Domain route tables live under `lib/routes/`:
 *   spark.js    — overview aggregate, status, models, services, deploy, bench, metrics, jobs
 *   auth.js     — login/register/session, personal MCP token, gateway mode/op
 *   todos.js    — team todos, attachments, AI one-liner parse, summary, members
 *   projects.js — authorized projects, requirement/bug inbox, attachments, sites
 *   users.js    — admin users/overview aggregate, accounts/groups/projects, devices, feedback
 *   plugin.js   — plugin self-update, rollback, controlled restart
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gatewayConfig as readGatewayConfig, sessionInfo as readSession } from "./gateway.js";
import { createRouteContext } from "./routes/context.js";
import { authRoutes } from "./routes/auth.js";
import { pluginRoutes } from "./routes/plugin.js";
import { projectsRoutes } from "./routes/projects.js";
import { sparkRoutes } from "./routes/spark.js";
import { todosRoutes } from "./routes/todos.js";
import { usersRoutes } from "./routes/users.js";

/**
 * Short-lived cache for expensive SSH scans; mutations call `invalidate()`.
 * @param {() => number} [now]
 */
export function createScanCache(now = Date.now) {
  const entries = new Map();
  const MAX_ENTRIES = 16;
  return {
    async cached(key, ttlMs, load) {
      const at = now();
      const hit = entries.get(key);
      if (hit && at - hit.at < ttlMs) return hit.value;
      const value = await load();
      entries.set(key, { at, value });
      if (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
      return value;
    },
    invalidate(prefix) {
      for (const key of [...entries.keys()]) {
        if (!prefix || key.startsWith(prefix)) entries.delete(key);
      }
    },
    get size() {
      return entries.size;
    },
  };
}

/**
 * One-slot cache + in-flight dedupe for the 2s overview dashboard poll.
 * Failed loads are never cached.
 * @param {() => number} [now]
 */
export function createDashboardCache(now = Date.now) {
  let state = { key: null, at: 0, value: null, inflight: null };
  return {
    async get(key, ttlMs, load) {
      if (state.key === key && state.value && now() - state.at < ttlMs) return state.value;
      if (state.key === key && state.inflight) return state.inflight;
      const inflight = (async () => {
        try {
          const value = await load();
          state = { key, at: now(), value, inflight: null };
          return value;
        } catch (error) {
          if (state.inflight === inflight) state = { key: null, at: 0, value: null, inflight: null };
          throw error;
        }
      })();
      state = { ...state, key, inflight };
      return inflight;
    },
  };
}

/**
 * Build the declarative route registrar for `webServer`.
 * @param {{ cfg: object, deps: object }} input
 * @returns {(web: object) => Array<() => void>}
 */
/**
 * A bounded request log for the panel's own API.
 *
 * When a click makes the window stop responding, the one question that matters is
 * whether the host ever saw the request and which one it was still working on. The
 * last lines on disk answer that even after a force quit. Appends are async and the
 * file is capped, so the trace can never become the reason the host is slow.
 */
export function createPanelApi({ cfg, deps }) {
  const traceFile = path.join(process.env.SPARK_DASH_HOME || path.join(os.homedir(), ".dsh", "spark-dash"), "api-trace.log");
  let writes = 0;
  const trace = (line) => {
    const text = `${new Date().toISOString()} ${line}\n`;
    fs.appendFile(traceFile, text, () => {});
    writes += 1;
    if (writes % 64 === 0) {
      fs.stat(traceFile, (error, stat) => {
        if (!error && stat.size > 256 * 1024) fs.writeFile(traceFile, "", () => {});
      });
    }
  };
  const { cached, invalidate } = createScanCache();
  const dashCache = createDashboardCache();
  const ctx = createRouteContext({ cfg, deps, cached, invalidate, dashCache });

  const table = [
    ...sparkRoutes(ctx),
    ...pluginRoutes(ctx),
    ...authRoutes(ctx),
    ...projectsRoutes(ctx),
    ...todosRoutes(ctx),
    ...usersRoutes(ctx),
  ];

  /**
   * Owner-only gate for routes that act on THIS machine rather than on the
   * gateway: installing/rolling back the plugin and restarting the harness.
   *
   * The menu model answers "may you see this page"; these three answer "may you
   * replace or restart the software", and before 0.54.4 nothing asked at all --
   * a member session on any machine could drive them, and a restart with
   * `force` interrupts whatever that machine was running.
   */
  const ownerOnly = (handler) => async (req, res) => {
    let gw = {};
    let session = null;
    try {
      gw = (deps.gatewayConfig ?? readGatewayConfig)() ?? {};
      session = (deps.sessionInfo ?? readSession)();
    } catch {
      return ctx.sendJson(res, 500, { ok: false, error: "cannot read this machine's account state" });
    }
    const owner = (gw.mode === "admin" && !session) || session?.role === "admin";
    if (owner) return handler(req, res);
    return ctx.sendJson(res, 403, { ok: false, error: "只有管理员能更新或重启这个插件的宿主" });
  };

  /**
   * 0.50.0 menu gate. A route declares `needs: 'menu.overview'` and this wrapper
   * refuses it before the handler runs -- hiding a tab is not a permission, and a
   * hand-edited URL must not reach the machine.
   *
   * FAIL CLOSED: a session without a menu list is refused. The old build let it
   * through "for compatibility", which meant a session whose menus went missing
   * quietly regained the whole panel. The only bypasses are the owner's own
   * machine (no session + gateway in admin mode) and an admin session.
   */
  const menuGuard = (need, handler) => async (req, res) => {
    if (!need) return handler(req, res);
    // The owner's own machine bypasses every menu, and detecting that needs the
    // REAL gateway state. Reading it only from `deps` (which carries host helpers
    // and not this) left `gw` empty, so every guarded route answered 403 even to
    // the owner: the panel looked like a member account with nothing to show.
    // A throw here used to reject the request promise with nothing listening,
    // which is how one corrupt state file could take the whole host down.
    let gw = {};
    let session = null;
    try {
      gw = (deps.gatewayConfig ?? readGatewayConfig)() ?? {};
      session = (deps.sessionInfo ?? readSession)();
    } catch {
      return ctx.sendJson(res, 500, { ok: false, error: "cannot read this machine's account state" });
    }
    const menus = session?.menus;
    const wanted = Array.isArray(need) ? need : [need];
    const allowed =
      (gw.mode === "admin" && !session) ||
      session?.role === "admin" ||
      (Array.isArray(menus) && (menus.includes("*") || wanted.some((id) => menus.includes(id))));
    if (allowed) return handler(req, res);
    return ctx.sendJson(res, 403, { ok: false, error: `需要「${wanted.join(' / ')}」菜单权限`, needs: need });
  };

  return function registerRoutes(web) {
    return table.map(({ path: routePath, handler, needs, owner }) =>
      web.register({
        kind: "exact",
        path: routePath,
        handler: (req, res) => {
          // the response is what tells "answered" apart from "still running"; a
          // hand-built response object in a test simply gets no closing line
          if (typeof res.once === "function") {
            const started = Date.now();
            res.once("finish", () => trace(`${routePath} ${res.statusCode} ${Date.now() - started}ms`));
            res.once("close", () => {
              if (!res.writableFinished) trace(`${routePath} aborted ${Date.now() - started}ms`);
            });
          }
          trace(`${routePath} ${req.method ?? "GET"}`);
          return (owner ? ownerOnly(handler) : menuGuard(needs, handler))(req, res);
        },
      })
    );
  };
}
