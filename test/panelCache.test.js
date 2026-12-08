import assert from "node:assert/strict";
import { test } from "node:test";
import { createScanCache, createDashboardCache } from "../lib/panelApi.js";

/**
 * The short-lived scan cache behind /models and /services.
 *
 * These routes used to call a `cached()` that was never defined, so both answered
 * `cached is not defined` and the page showed an empty model list. The helper is
 * pure enough to pin here: TTL, invalidation, and a bounded size.
 */

test("a scan is reused inside its ttl and reloaded after it", async () => {
  let clock = 1000;
  const { cached } = createScanCache(() => clock);
  let calls = 0;
  const load = async () => {
    calls += 1;
    return { calls };
  };
  assert.deepEqual(await cached("models:spark", 10_000, load), { calls: 1 });
  clock = 5_000;
  assert.deepEqual(await cached("models:spark", 10_000, load), { calls: 1 }, "still cached");
  clock = 12_000;
  assert.deepEqual(await cached("models:spark", 10_000, load), { calls: 2 }, "ttl expired");
});

test("keys are independent, so a services scan never answers a models scan", async () => {
  const { cached } = createScanCache(() => 0);
  assert.equal(await cached("models:a", 10_000, async () => "models"), "models");
  assert.equal(await cached("services:a", 10_000, async () => "services"), "services");
  assert.equal(await cached("models:a", 10_000, async () => "stale"), "models");
});

test("invalidate clears one prefix or everything", async () => {
  let clock = 0;
  const cache = createScanCache(() => clock);
  const { cached, invalidate } = cache;
  await cached("models:a", 10_000, async () => 1);
  await cached("services:a", 10_000, async () => 2);
  assert.equal(cache.size, 2);
  invalidate("models:");
  assert.deepEqual(await cached("models:a", 10_000, async () => 3), 3, "the models entry was dropped");
  assert.deepEqual(await cached("services:a", 10_000, async () => 4), 2, "the services entry survived");
  invalidate();
  assert.equal(cache.size, 0);
  clock = 1;
  assert.deepEqual(await cached("models:a", 10_000, async () => 5), 5);
});

test("the cache never grows without bound", async () => {
  const cache = createScanCache(() => 0);
  const { cached } = cache;
  for (let i = 0; i < 40; i += 1) await cached(`models:${i}`, 10_000, async () => i);
  assert.ok(cache.size <= 16, `size ${cache.size} must stay bounded`);
});

/**
 * The panel once called `cached()` without ever defining it, so /models and
 * /services both answered `cached is not defined` and the page showed an empty
 * list. A call site is cheap to add and the failure is silent until a user opens
 * the tab, so pin it: if the source calls it, the source must define it.
 */
test("the panel defines the scan cache it calls", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const libDir = path.join(import.meta.dirname, "..", "lib");
  const routesDir = path.join(libDir, "routes");
  const source = [
    fs.readFileSync(path.join(libDir, "panelApi.js"), "utf8"),
    ...fs.readdirSync(routesDir).filter((f) => f.endsWith(".js")).map((f) => fs.readFileSync(path.join(routesDir, f), "utf8")),
  ].join("\n");
  const calls = source.match(/\bcached\(/g) ?? [];
  assert.ok(calls.length > 0, "the scan cache should be in use");
  assert.match(source, /createScanCache\(/, "the helper it calls must exist");
  assert.match(source, /const \{ cached, invalidate \} = createScanCache\(\)/, "and it must be wired into the routes");
});

/**
 * The overview polls every 2 s to match sparkDash's collection cadence, and
 * every miss is an SSH round trip to the Spark. The dashboard cache must reuse
 * a fresh value, join an in-flight scrape instead of stacking SSH executions,
 * and never cache a failure.
 */

test("the dashboard cache reuses a value inside its ttl", async () => {
  let clock = 0;
  const cache = createDashboardCache(() => clock);
  let calls = 0;
  const load = async () => {
    calls += 1;
    return { calls };
  };
  assert.deepEqual(await cache.get("spark", 1500, load), { calls: 1 });
  clock = 1000;
  assert.deepEqual(await cache.get("spark", 1500, load), { calls: 1 }, "still cached");
  clock = 2000;
  assert.deepEqual(await cache.get("spark", 1500, load), { calls: 2 }, "ttl expired");
});

test("concurrent dashboard polls share one in-flight scrape", async () => {
  const cache = createDashboardCache(() => 0);
  let calls = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const load = async () => {
    calls += 1;
    await gate;
    return { calls };
  };
  const first = cache.get("spark", 1500, load);
  const second = cache.get("spark", 1500, load);
  release();
  assert.deepEqual(await first, { calls: 1 });
  assert.deepEqual(await second, { calls: 1 }, "the second poll joined the first scrape");
  assert.equal(calls, 1);
});

test("a failed dashboard scrape is not cached", async () => {
  const cache = createDashboardCache(() => 0);
  let calls = 0;
  const load = async () => {
    calls += 1;
    if (calls === 1) throw new Error("ssh down");
    return { calls };
  };
  await assert.rejects(cache.get("spark", 1500, load), /ssh down/);
  assert.deepEqual(await cache.get("spark", 1500, load), { calls: 2 }, "the next poll retries");
});

test("a different host never reads the previous host's snapshot", async () => {
  const cache = createDashboardCache(() => 0);
  assert.equal(await cache.get("a", 1500, async () => "a-snapshot"), "a-snapshot");
  assert.equal(await cache.get("b", 1500, async () => "b-snapshot"), "b-snapshot");
});

/**
 * A route that runs an external helper must import it. `usageViaSsh` called
 * sshExec without importing it, so the owner's usage view answered
 * "sshExec is not defined" while the member path (a gateway call) worked.
 */
test("every helper the panel imports is actually imported", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const ctxSource = fs.readFileSync(path.join(import.meta.dirname, "..", "lib", "routes", "context.js"), "utf8");
  assert.match(ctxSource, /await sshExec\(/, "the ssh fallback is used");
  assert.match(ctxSource, /import \{[^}]*sshExec[^}]*\} from "\.\.\/spark\.js"/, "and must be imported");
});

/**
 * The report's config excerpts were silently empty because `agentPaths` was used
 * without being imported and a try/catch swallowed the ReferenceError. Assert the
 * import next to every helper the panel calls.
 */
test("the panel imports every helper it calls from agents.js", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const ctxSource = fs.readFileSync(path.join(import.meta.dirname, "..", "lib", "routes", "context.js"), "utf8");
  for (const name of ["inspectAgents", "writeAgents", "agentPaths"]) {
    assert.match(ctxSource, new RegExp(`import \\{[^}]*\\b${name}\\b[^}]*\\} from "\\.\\./agents\\.js"`), `${name} must be imported`);
  }
});
