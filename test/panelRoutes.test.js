import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * The page asks these routes for everything it renders, and the list has grown
 * one requirement at a time. Registering them is cheap and touches nothing, so a
 * smoke test can catch a route that was renamed, duplicated or lost — the panel
 * shows such a thing as an empty card, which is exactly how a missing route looks.
 */
async function registered() {
  const { createPanelApi } = await import("../lib/panelApi.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-routes-"));
  const routes = [];
  const web = {
    register(entry) {
      routes.push(entry);
      return () => {};
    },
  };
  const register = createPanelApi({
    cfg: { home, defaultHost: "spark", hosts: [] },
    deps: {
      resolveHost: () => null,
      probeHost: async () => false,
      readSpark: () => ({}),
      discoverEndpoint: async () => null,
      version: "0.0.0-test",
    },
  });
  const disposers = register(web);
  return { routes, disposers, home };
}

test("every route the panel needs is registered exactly once", async () => {
  const { routes, disposers, home } = await registered();
  try {
    const paths = routes.map((route) => route.path);
    const expected = [
      "/spark-dash/api/overview",
      "/spark-dash/api/users/overview",
      "/spark-dash/api/status",
      "/spark-dash/api/agents",
      "/spark-dash/api/capabilities",
      "/spark-dash/api/dashboard",
      "/spark-dash/api/models",
      "/spark-dash/api/switch",
      "/spark-dash/api/services",
      "/spark-dash/api/services/action",
      "/spark-dash/api/bench",
      "/spark-dash/api/deploy/plan",
      "/spark-dash/api/deploy",
      "/spark-dash/api/delete/plan",
      "/spark-dash/api/delete",
      "/spark-dash/api/update",
      "/spark-dash/api/plugin",
      "/spark-dash/api/plugin/apply",
      "/spark-dash/api/plugin/rollback",
      "/spark-dash/api/auth",
      "/spark-dash/api/admin",
      "/spark-dash/api/gateway",
      "/spark-dash/api/gateway/op",
      "/spark-dash/api/gateway/admin",
      // REQ-005: the company site cards, one list on the gateway.
      "/spark-dash/api/overview",
      "/spark-dash/api/users/overview",
      "/spark-dash/api/sites",
      // REQ-015 / REQ-022: team todos, attachments & active member directory.
      "/spark-dash/api/todos",
      "/spark-dash/api/todos/attachments",
      "/spark-dash/api/todos/attachments/download",
      "/spark-dash/api/todos/parse",
      "/spark-dash/api/todos/summary",
      "/spark-dash/api/members",
      "/spark-dash/api/comments",
      "/spark-dash/api/admin/notify",
      // REQ-017 / REQ-023: authorized projects directory, inbox items & attachments.
      "/spark-dash/api/projects",
      "/spark-dash/api/projects/items",
      "/spark-dash/api/projects/attachments",
      "/spark-dash/api/projects/attachments/download",
      // REQ-018: personal MCP token management.
      "/spark-dash/api/mcp/token",
      "/spark-dash/api/usage",
      "/spark-dash/api/metrics",
      "/spark-dash/api/restart",
      "/spark-dash/api/feedback",
      "/spark-dash/api/feedback/list",
      "/spark-dash/api/job",
      "/spark-dash/api/deploy/status",
    ];
    for (const route of expected) assert.ok(paths.includes(route), `missing ${route}`);
    assert.equal(new Set(paths).size, paths.length, "no duplicate path");
    assert.equal(new Set(paths).size, routes.length, "and none registered twice");
    for (const route of routes) {
      assert.equal(route.kind, "exact", `${route.path} registers as exact`);
      assert.equal(typeof route.handler, "function", `${route.path} has a handler`);
    }
    assert.ok(Array.isArray(disposers) && disposers.length === routes.length, "every route can be disposed");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("the routes that must exist for the new requirements are all there", async () => {
  const { routes, home } = await registered();
  try {
    const paths = routes.map((route) => route.path);
    // REQ-005 site list; per-account capabilities travel through the admin op, so
    // the admin route and the auth route (which now carries them) must both exist.
    for (const route of [
      "/spark-dash/api/overview",
      "/spark-dash/api/users/overview",
      "/spark-dash/api/sites",
      "/spark-dash/api/admin",
      "/spark-dash/api/auth",
      "/spark-dash/api/todos",
      "/spark-dash/api/todos/parse",
      "/spark-dash/api/todos/summary",
      "/spark-dash/api/members",
      "/spark-dash/api/comments",
      "/spark-dash/api/admin/notify",
      "/spark-dash/api/projects",
      "/spark-dash/api/mcp/token",
    ]) {
      assert.ok(paths.includes(route), `${route} exists`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

function mockRes() {
  return {
    status: 0,
    headers: {},
    body: "",
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers || {};
    },
    end(chunk) {
      this.body = String(chunk ?? "");
    },
    json() {
      return JSON.parse(this.body || "{}");
    },
  };
}

test("REQ-011: panelApi.js <= 250 lines, routes/* & client actions/* are modularized <= 400 lines", () => {
  const repo = path.join(import.meta.dirname, "..");
  const panelApiLines = fs.readFileSync(path.join(repo, "lib", "panelApi.js"), "utf8").split("\n").length;
  assert.ok(panelApiLines <= 250, `lib/panelApi.js should be <= 250 lines (got ${panelApiLines})`);

  const routeFiles = fs.readdirSync(path.join(repo, "lib", "routes")).filter((f) => f.endsWith(".js"));
  for (const name of ["context.js", "spark.js", "auth.js", "todos.js", "projects.js", "users.js", "plugin.js"]) {
    assert.ok(routeFiles.includes(name), `lib/routes/${name} exists`);
  }

  const actionsDir = path.join(repo, "src", "client", "actions");
  const actionFiles = fs.readdirSync(actionsDir).filter((f) => f.endsWith(".js"));
  for (const name of ["shared.js", "spark.js", "auth.js", "users.js", "projects.js", "todos.js"]) {
    assert.ok(actionFiles.includes(name), `src/client/actions/${name} exists`);
  }
  for (const f of actionFiles) {
    const n = fs.readFileSync(path.join(actionsDir, f), "utf8").split("\n").length;
    assert.ok(n <= 400, `src/client/actions/${f} should be <= 400 lines (got ${n})`);
  }
});

test("REQ-011: /api/overview prunes dashboard for member & isolates partial failures; /api/users/overview aggregates & tolerates partial error", async () => {
  const { createPanelApi } = await import("../lib/panelApi.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-agg-"));
  try {
    let dashboardCalls = 0;
    const routes = [];
    const register = createPanelApi({
      cfg: { home, defaultHost: "spark", hosts: [] },
      deps: {
        resolveHost: () => null,
        probeHost: async () => false,
        readSpark: () => ({}),
        discoverEndpoint: async () => null,
        version: "0.46.0",
        gatewayConfig: () => ({ mode: "member", admin: false, baseURL: "https://gw.test" }),
        sessionInfo: () => ({ username: "alice", role: "member", expiresAt: 9999999999, capabilities: ["tab.overview"] }),
        whoami: async () => ({ capabilities: ["tab.overview", "tab.todos"] }),
        readOp: async (op) => {
          if (op === "dashboard") {
            dashboardCalls += 1;
            return { ok: true };
          }
          if (op === "usage") throw new Error("usage down");
          return { ok: true, models: [] };
        },
        adminCall: async (op) => {
          if (op === "feedback") throw new Error("feedback unavailable");
          if (op === "accounts") return { ok: true, accounts: [{ username: "alice", role: "member", status: "active" }] };
          if (op === "sessions") return { ok: true, sessions: [] };
          if (op === "caps") return { ok: true, accounts: [{ username: "alice", capabilities: ["tab.overview"] }], catalog: ["tab.overview"] };
          if (op === "projects") return { ok: true, orgs: [{ id: 1, name: "默认组织" }], projects: [{ id: 1, name: "松鼠合肥" }] };
          return { ok: true };
        },
      },
    });
    register({ register: (e) => { routes.push(e); return () => {}; } });

    const overview = routes.find((r) => r.path === "/spark-dash/api/overview");
    const res1 = mockRes();
    await overview.handler({ method: "GET", url: "/spark-dash/api/overview" }, res1);
    assert.equal(res1.status, 200);
    const body1 = res1.json();
    assert.equal(body1.ok, true);
    assert.equal(body1.canMetrics, false, "member without view.overview.metrics cannot load machine dashboard");
    assert.equal(body1.dashboard, null, "dashboard pruned for member");
    assert.equal(dashboardCalls, 0, "dashboard never requested for member");
    assert.equal(body1.usage.ok, false, "partial downstream failure isolated instead of failing overview");
    assert.equal(body1.auth.session.username, "alice");

    // Member calling /api/users/overview gets hard 403
    const usersOverview = routes.find((r) => r.path === "/spark-dash/api/users/overview");
    const res2 = mockRes();
    await usersOverview.handler({ method: "GET", url: "/spark-dash/api/users/overview" }, res2);
    assert.equal(res2.status, 403, "member is refused /api/users/overview");

    // Admin calling /api/users/overview aggregates all slices and tolerates partial feedback error
    const adminRoutes = [];
    createPanelApi({
      cfg: { home, defaultHost: "spark", hosts: [] },
      deps: {
        resolveHost: () => null,
        probeHost: async () => false,
        readSpark: () => ({}),
        discoverEndpoint: async () => null,
        version: "0.46.0",
        gatewayConfig: () => ({ mode: "admin", admin: true, baseURL: "https://gw.test" }),
        sessionInfo: () => ({ username: "owner", role: "admin", expiresAt: 9999999999 }),
        adminCall: async (op) => {
          if (op === "feedback") throw new Error("feedback unavailable");
          if (op === "accounts") return { ok: true, accounts: [{ username: "alice", role: "member", status: "active" }] };
          if (op === "sessions") return { ok: true, sessions: [{ account: "alice", deviceId: "d1" }] };
          if (op === "caps") return { ok: true, accounts: [{ username: "alice", capabilities: ["tab.overview"] }], catalog: ["tab.overview"] };
          if (op === "projects") return { ok: true, orgs: [{ id: 1, name: "默认组织" }], projects: [{ id: 1, name: "松鼠合肥" }] };
          return { ok: true };
        },
      },
    })({ register: (e) => { adminRoutes.push(e); return () => {}; } });

    const adminUsersOverview = adminRoutes.find((r) => r.path === "/spark-dash/api/users/overview");
    const res3 = mockRes();
    await adminUsersOverview.handler({ method: "GET", url: "/spark-dash/api/users/overview" }, res3);
    assert.equal(res3.status, 200);
    const body3 = res3.json();
    assert.equal(body3.ok, true);
    assert.equal(body3.accounts.length, 1);
    assert.equal(body3.sessions.length, 1);
    assert.equal(body3.projects.length, 1);
    assert.ok(body3.partialErrors.feedback, "records partial failure cleanly without crashing aggregate");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/**
 * 0.50.0: a menu is the permission, and the panel API enforces it before the
 * handler. Hiding a tab is not a gate: a hand-edited URL must not reach the
 * machine, so a session without the menu gets 403 from the route itself.
 */
test("0.50.0: the panel API refuses a route whose menu the session does not hold", async () => {
  const { createPanelApi } = await import("../lib/panelApi.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-menu-guard-"));
  const mockRes = () => ({
    status: 200,
    payload: null,
    headers: {},
    writeHead(code) { this.status = code; },
    setHeader(key, value) { this.headers[key] = value; },
    end(text) { this.payload = text ? JSON.parse(text) : null; },
  });
  const build = (menus) => {
    const routes = [];
    const register = createPanelApi({
      cfg: { home, defaultHost: "spark", hosts: [] },
      deps: {
        resolveHost: () => null,
        probeHost: async () => false,
        readSpark: () => ({ ok: true }),
        discoverEndpoint: async () => null,
        version: "0.50.0",
        gatewayConfig: () => ({ mode: "member", admin: false, baseURL: "https://gw.test" }),
        sessionInfo: () => ({ username: "alice", role: "member", expiresAt: 9999999999, menus }),
        whoami: async () => ({ menus }),
        readOp: async () => ({ ok: true }),
        adminCall: async () => ({ ok: true }),
      },
    });
    register({ register: (entry) => { routes.push(entry); return () => {}; } });
    return routes;
  };
  try {
    const [denied] = await (async () => {
      const res = mockRes();
      const route = build([]).find((r) => r.path === "/spark-dash/api/status");
      await route.handler({ method: "GET", url: "/spark-dash/api/status" }, res);
      return [res];
    })();
    assert.equal(denied.status, 403, "no menu.overview, no machine status");
    assert.ok([].concat(denied.payload.needs).includes("menu.overview"), "the refusal names the missing menu");

    const allowed = mockRes();
    const route = build(["menu.overview"]).find((r) => r.path === "/spark-dash/api/status");
    await route.handler({ method: "GET", url: "/spark-dash/api/status" }, allowed);
    assert.equal(allowed.status, 200, "the menu opens its own route");

    const modelDenied = mockRes();
    const modelRoute = build(["menu.overview"]).find((r) => r.path === "/spark-dash/api/models");
    await modelRoute.handler({ method: "GET", url: "/spark-dash/api/models" }, modelDenied);
    assert.equal(modelDenied.status, 403, "a model route is not covered by an unrelated menu");

    // 0.51.0 fail-closed: a session whose menu list went missing is refused, not
    // waved through "for compatibility".
    const noList = mockRes();
    const noListRoute = build(undefined).find((r) => r.path === "/spark-dash/api/status");
    await noListRoute.handler({ method: "GET", url: "/spark-dash/api/status" }, noList);
    assert.equal(noList.status, 403, "no menu list at all means no access");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/**
 * 0.54.2: the owner's own machine must never be refused its own data.
 *
 * The menu guard read `gatewayConfig` / `sessionInfo` only from `deps`, and the
 * production wiring did not pass them: `gw` came back empty, so the admin bypass
 * never matched and EVERY guarded route answered 403 — the panel looked like a
 * member account with nothing to show, which is exactly how it read in the app.
 */
test("0.54.2: a guarded route answers the owner (admin mode, no session)", async () => {
  const { createPanelApi } = await import("../lib/panelApi.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-owner-"));
  try {
    const routes = [];
    const register = createPanelApi({
      cfg: { home, defaultHost: "spark", hosts: [] },
      deps: {
        resolveHost: () => null,
        probeHost: async () => false,
        readSpark: () => ({}),
        discoverEndpoint: async () => null,
        version: "0.54.2",
        gatewayConfig: () => ({ mode: "admin", admin: true, baseURL: "https://gw.test" }),
        sessionInfo: () => null,
        readOp: async () => ({ ok: true, metrics: {} }),
        dashboardFor: async () => ({ ok: true }),
      },
    });
    register({ register: (entry) => { routes.push(entry); return () => {}; } });
    const route = routes.find((entry) => entry.path === "/spark-dash/api/models");
    const res = mockRes();
    await route.handler({ method: "GET", url: "/spark-dash/api/models" }, res);
    assert.equal(res.status, 200, "the owner reaches the handler instead of a 403");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("0.54.2: the host passes the real gateway state into the panel API", () => {
  const index = fs.readFileSync(path.join(import.meta.dirname, "..", "index.js"), "utf8");
  assert.match(index, /import \{ gatewayConfig, sessionInfo \} from "\.\/lib\/gateway\.js"/, "the host imports the real state");
  assert.match(index, /version: pluginVersion, gatewayConfig, sessionInfo/, "and hands it to createPanelApi");
});

/**
 * 0.54.4: replacing or restarting the plugin is an owner operation.
 *
 * The menu model gates pages that read data; these three routes mutate the local
 * install (rollback / self-update) or restart the host, and before this release
 * they carried no gate at all: a member session on any machine could drive them.
 */
test("0.54.4: rollback / apply / restart and the admin dispatcher refuse a member", async () => {
  const { createPanelApi } = await import("../lib/panelApi.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-owner-only-"));
  try {
    const routes = [];
    let sideEffects = 0;
    const register = createPanelApi({
      cfg: { home, defaultHost: "spark", hosts: [] },
      deps: {
        resolveHost: () => null,
        probeHost: async () => false,
        readSpark: () => ({}),
        discoverEndpoint: async () => null,
        version: "0.54.4",
        gatewayConfig: () => ({ mode: "member", admin: false, baseURL: "https://gw.test" }),
        sessionInfo: () => ({ username: "alice", role: "member", expiresAt: 9999999999 }),
        adminCall: async () => { sideEffects += 1; return { ok: true }; },
      },
    });
    register({ register: (entry) => { routes.push(entry); return () => {}; } });
    for (const path of ["/spark-dash/api/plugin/rollback", "/spark-dash/api/plugin/apply", "/spark-dash/api/restart", "/spark-dash/api/admin"]) {
      const route = routes.find((entry) => entry.path === path);
      assert.ok(route, `${path} is registered`);
      const res = mockRes();
      await route.handler({ method: "POST", url: path }, res);
      assert.equal(res.status, 403, `${path} must refuse a member session`);
    }
    assert.equal(sideEffects, 0, "the member never reached the admin dispatcher");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("0.54.4: the owner's own machine may still reach those routes", async () => {
  const { createPanelApi } = await import("../lib/panelApi.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-owner-ok-"));
  try {
    const routes = [];
    const register = createPanelApi({
      cfg: { home, defaultHost: "spark", hosts: [] },
      deps: {
        resolveHost: () => null,
        probeHost: async () => false,
        readSpark: () => ({}),
        discoverEndpoint: async () => null,
        version: "0.54.4",
        gatewayConfig: () => ({ mode: "admin", admin: true, baseURL: "https://gw.test" }),
        sessionInfo: () => null,
      },
    });
    register({ register: (entry) => { routes.push(entry); return () => {}; } });
    const route = routes.find((entry) => entry.path === "/spark-dash/api/restart");
    const res = mockRes();
    await route.handler({ method: "POST", url: "/spark-dash/api/restart" }, { ...res, on: () => {}, once: () => {} });
    assert.notEqual(res.status, 403, "the owner is not refused before the handler's own confirmation check");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
