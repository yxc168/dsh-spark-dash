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
      "/spark-dash/api/sites",
      // REQ-015 / REQ-022: team todos, attachments & active member directory.
      "/spark-dash/api/todos",
      "/spark-dash/api/todos/attachments",
      "/spark-dash/api/todos/attachments/download",
      "/spark-dash/api/todos/parse",
      "/spark-dash/api/todos/summary",
      "/spark-dash/api/members",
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
    // REQ-005 site list; REQ-003 groups travel through the admin op, so the admin
    // route and the auth route (which now carries capabilities) must both exist.
    for (const route of [
      "/spark-dash/api/sites",
      "/spark-dash/api/admin",
      "/spark-dash/api/auth",
      "/spark-dash/api/todos",
      "/spark-dash/api/todos/parse",
      "/spark-dash/api/todos/summary",
      "/spark-dash/api/members",
      "/spark-dash/api/projects",
      "/spark-dash/api/mcp/token",
    ]) {
      assert.ok(paths.includes(route), `${route} exists`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
