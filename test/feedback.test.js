import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

/**
 * A problem report must carry enough to reproduce a bug and nothing that could be
 * a credential. The client collects it, the host adds its own facts, and the
 * gateway strips anything token-shaped on the way in — all three are pinned here.
 */
test("the panel collects a diagnostic report and offers it in the UI", async () => {
  const client = fs.readFileSync(path.join(import.meta.dirname, "..", "client.js"), "utf8");
  assert.match(client, /api\/feedback/, "the client posts to the feedback route");
  assert.match(client, /navigator\.userAgent/, "it reports the platform once");
  assert.match(client, /agentResult/, "and the last agent write result");
  const routesDir = path.join(import.meta.dirname, "..", "lib", "routes");
  const host = [
    fs.readFileSync(path.join(import.meta.dirname, "..", "lib", "panelApi.js"), "utf8"),
    ...fs.readdirSync(routesDir).filter((f) => f.endsWith(".js")).map((f) => fs.readFileSync(path.join(routesDir, f), "utf8")),
  ].join("\n");
  assert.match(host, /pluginVersion: deps\.version/, "the host adds its version");
  assert.match(host, /gatewayCall\("\/v1\/feedback"/, "and forwards it to the gateway");
  const gwDir = path.join(import.meta.dirname, "..", "gateway");
  const gateway = fs
    .readdirSync(gwDir)
    .filter((f) => f.endsWith(".py"))
    .map((f) => fs.readFileSync(path.join(gwDir, f), "utf8"))
    .join("\n");
  assert.match(gateway, /redacted-hex/, "the gateway redacts long hex strings");
  assert.match(gateway, /token\|password\|secret/, "and drops credential-like keys");
});
