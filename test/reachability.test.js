import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createPanelApi } from "../lib/panelApi.js";
import { probeChatEndpoint } from "../lib/manage.js";

/**
 * Writing an agent provider that points at an address this machine cannot open
 * produces a provider that looks configured and fails at the first message.
 *
 * 2026-12-07: dsh's local model was pointed at `http://192.168.31.150:8090/v1`
 * (the Spark on the LAN) while this Mac could not reach 192.168.31.0/24, so
 * every local-model call errored right after the write reported success. The
 * write path must probe first and refuse, not report a success it cannot back.
 */

/** A real server on a real port, so the probe sees a real socket. */
function serve(status) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [] }));
    });
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

/** A port nothing listens on: bind, read the number, close it. */
async function deadPort() {
  const { server, port } = await serve(200);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

test("an open endpoint passes, even when it answers 4xx", async () => {
  const { server, port } = await serve(200);
  try {
    const ok = await probeChatEndpoint(`http://127.0.0.1:${port}/v1`);
    assert.equal(ok.ok, true);
    assert.equal(ok.status, 200);
  } finally {
    server.close();
  }

  const auth = await serve(401);
  try {
    const gated = await probeChatEndpoint(`http://127.0.0.1:${auth.port}/v1`);
    assert.equal(gated.ok, true, "401 is a key problem, not a wire problem");
  } finally {
    auth.server.close();
  }
});

test("a server error is not reachable enough to write", async () => {
  const { server, port } = await serve(500);
  try {
    const probe = await probeChatEndpoint(`http://127.0.0.1:${port}/v1`);
    assert.equal(probe.ok, false);
    assert.match(probe.error, /HTTP 500/);
  } finally {
    server.close();
  }
});

test("a closed port is refused, with the address in the reason", async () => {
  const port = await deadPort();
  const probe = await probeChatEndpoint(`http://127.0.0.1:${port}/v1`);
  assert.equal(probe.ok, false);
  assert.ok(probe.error.includes(`127.0.0.1:${port}`), `reason names the address: ${probe.error}`);
});

test("a non-http target is refused before any socket is opened", async () => {
  const probe = await probeChatEndpoint("192.168.31.150:8090/v1");
  assert.equal(probe.ok, false);
  assert.match(probe.error, /not an http\(s\) address/);
});

/** Route harness: register the panel routes on a fake web and call one. */
function panelRoutes(cfg, deps = {}) {
  const routes = new Map();
  const web = { register: (entry) => { routes.set(entry.path, entry.handler); return () => {}; } };
  createPanelApi({ cfg, deps })(web);
  return routes;
}

async function post(handler, body) {
  const req = Object.assign([Buffer.from(JSON.stringify(body))], { method: "POST", url: "/spark-dash/api/agents" });
  const res = {
    status: 0,
    body: "",
    writeHead(status) { this.status = status; },
    end(payload) { this.body = payload; },
  };
  await handler(req, res);
  return { status: res.status, json: JSON.parse(res.body) };
}

test("a write to an unreachable endpoint is refused and touches no file", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-probe-"));
  const config = path.join(home, ".dsh", "profiles", "desktop", "cordis.patch.yml");
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, "# untouched\n");
  const before = fs.readFileSync(config, "utf8");

  const port = await deadPort();
  // 0.51.0: routes are menu-gated, so the test states who is acting instead of
  // inheriting whatever session this machine happens to have.
  const routes = panelRoutes(
    { home, agents: ["dsh"], defaultHost: "spark" },
    {
      gatewayConfig: () => ({ mode: "admin", admin: true, baseURL: "https://gw.test" }),
      sessionInfo: () => ({ username: "owner", role: "admin", expiresAt: 9999999999 }),
    }
  );
  const { json } = await post(routes.get("/spark-dash/api/agents"), {
    action: "write",
    baseURL: `http://127.0.0.1:${port}/v1`,
    modelId: "Qwen4-35B-FP8",
  });

  assert.equal(json.ok, false, "the write must fail");
  assert.match(json.error, /nothing was written/);
  assert.match(json.error, new RegExp(`127\\.0\\.0\\.1:${port}`));
  assert.equal(fs.readFileSync(config, "utf8"), before, "the config file is untouched");
  fs.rmSync(home, { recursive: true, force: true });
});

test("both write entry points probe before they write", () => {
  const root = path.join(import.meta.dirname, "..");
  const index = fs.readFileSync(path.join(root, "index.js"), "utf8");
  const sparkRoute = fs.readFileSync(path.join(root, "lib", "routes", "spark.js"), "utf8");
  for (const [name, source] of [["index.js", index], ["lib/routes/spark.js", sparkRoute]]) {
    assert.match(source, /import \{[^}]*probeChatEndpoint[^}]*\} from "\.\.?\/(lib\/)?manage\.js";/, `${name} imports the probe`);
    const probeAt = source.indexOf("probeChatEndpoint(");
    const writeAt = source.indexOf("writeAgents({");
    assert.ok(probeAt >= 0 && writeAt >= 0 && probeAt < writeAt, `${name} probes before writeAgents`);
  }
});
