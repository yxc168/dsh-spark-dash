import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

/**
 * `createPanelApi` returns a route-registering function. It was once named
 * `register`, which shadowed the account `register` imported from the gateway:
 * the sign-up route then called itself with the invite code as its argument and
 * every registration failed with "web.register is not a function".
 *
 * Pin the fix: the route registrar has a distinct name, and the sign-up handler
 * calls the gateway import.
 */
test("the route registrar does not shadow the account register", () => {
  const libDir = path.join(import.meta.dirname, "..", "lib");
  const panelApi = fs.readFileSync(path.join(libDir, "panelApi.js"), "utf8");
  const authRoute = fs.readFileSync(path.join(libDir, "routes", "auth.js"), "utf8");
  assert.match(panelApi, /return function registerRoutes\(web\)/, "the route registrar has its own name");
  assert.doesNotMatch(panelApi, /return function register\(web\)/, "the old shadowing name is gone");
  assert.match(authRoute, /await register\(String\(input\.username/, "the sign-up handler calls the gateway import");
});
