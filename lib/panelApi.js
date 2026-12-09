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
export function createPanelApi({ cfg, deps }) {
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
    const gw = deps.gatewayConfig ? deps.gatewayConfig() : {};
    const session = deps.sessionInfo ? deps.sessionInfo() : null;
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
    return table.map(({ path, handler, needs }) =>
      web.register({ kind: "exact", path, handler: menuGuard(needs, handler) })
    );
  };
}
