#!/usr/bin/env node
/**
 * End-to-end panel check: boot a real `dsh web` with this plugin, drive a real
 * browser, click the sidebar trigger, and require the panel to render.
 *
 * This exists because unit tests are not the product. 0.48.0 passed 197 tests
 * and still showed an empty panel in the app: the tests handed the plugin a
 * friendlier context than the real client provides. Nothing here is a fake — the
 * host is the installed DeepSeek Harness runtime, the page is the real web app,
 * and the browser is real Chrome over CDP.
 *
 *   node scripts/e2e-panel.mjs --record      # run and write verification/<version>.json
 *
 * Exit code 0 only when the trigger is present AND the panel renders.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { codeHashOfDir, verificationPath } from "../lib/release-verify.js";

const ROOT = path.join(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const record = args.includes("--record");
const keep = args.includes("--keep");

const DSH = flag(
  "--dsh",
  "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh"
);
const CHROME = flag("--chrome", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome");
const PLUGIN = path.resolve(flag("--plugin", ROOT));

const version = JSON.parse(fs.readFileSync(path.join(PLUGIN, "package.json"), "utf8")).version;
const codeHash = codeHashOfDir(PLUGIN);
const checks = [];
const check = (name, ok, detail = null) => {
  checks.push({ name, ok, detail });
  return ok;
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const children = [];

function killAll() {
  for (const child of children) {
    try {
      child.kill("SIGTERM");
    } catch {
      /* already gone */
    }
  }
}

async function main() {
  for (const [label, file] of [["dsh runtime", DSH], ["chrome", CHROME], ["plugin", path.join(PLUGIN, "client.js")]]) {
    if (!fs.existsSync(file)) throw new Error(`${label} not found at ${file}`);
  }

  const home = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-e2e-"));
  const profile = path.join(home, "profiles", "release-e2e");
  const state = path.join(home, "state");
  fs.mkdirSync(path.join(profile, "node_modules"), { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(
    path.join(profile, "package.json"),
    `${JSON.stringify(
      {
        name: "dsh-profile-release-e2e",
        private: true,
        dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-spark-dash"] } },
      },
      null,
      2
    )}\n`
  );
  fs.writeFileSync(path.join(profile, "cordis.yml"), "[]\n");
  fs.cpSync(PLUGIN, path.join(profile, "node_modules", "dsh-spark-dash"), {
    recursive: true,
    // only what ships: tests, tooling and VCS data are not part of the artifact
    filter: (src) => !/[\\/](node_modules|test|scripts|verification|\.git|docs|windows-wrapper)$/.test(src),
  });
  // The host updates itself at boot; the artifact under test must be the one that
  // stays installed, so this run gets its own state dir with a fresh failure stamp.
  fs.writeFileSync(
    path.join(state, "update-state.json"),
    `${JSON.stringify({ lastError: "pinned for the release check", lastErrorAt: Date.now() }, null, 2)}\n`
  );

  // 1. the real host
  const host = spawn(DSH, ["--profile", "release-e2e", "--no-open", "--port", "0"], {
    env: { ...process.env, DSH_HOME: home, SPARK_DASH_HOME: state },
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(host);
  let hostLog = "";
  host.stdout.on("data", (chunk) => {
    hostLog += chunk.toString();
  });
  host.stderr.on("data", (chunk) => {
    hostLog += chunk.toString();
  });

  const url = await waitFor(() => hostLog.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/)?.[0], 60_000);
  if (!check("host-boots", Boolean(url), url ? "dsh web is serving" : hostLog.slice(-500))) return;

  // 2. a real browser, on a throwaway profile
  const chromeDir = path.join(home, "chrome");
  const cdpPort = 9400 + Math.floor(Math.random() * 400);
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${cdpPort}`,
      `--user-data-dir=${chromeDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "about:blank",
    ],
    { stdio: "ignore" }
  );
  children.push(chrome);

  const page = await waitFor(async () => {
    try {
      const list = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
      return list.find((entry) => entry.type === "page" && entry.webSocketDebuggerUrl) ?? null;
    } catch {
      return null;
    }
  }, 30_000);
  if (!check("browser-starts", Boolean(page), page ? "CDP is answering" : "chrome never answered CDP")) return;

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let nextId = 0;
  const pending = new Map();
  const consoleErrors = [];
  const requests = [];
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
      return;
    }
    if (message.method === "Network.requestWillBeSent") requests.push(message.params?.request?.url ?? "");
    if (message.method === "Runtime.exceptionThrown") {
      consoleErrors.push(message.params?.exceptionDetails?.exception?.description ?? message.params?.exceptionDetails?.text ?? "exception");
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params?.type === "error") {
      consoleErrors.push((message.params.args ?? []).map((arg) => arg.value ?? arg.description ?? arg.type).join(" "));
    }
  });
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = ++nextId;
      pending.set(id, resolve);
      ws.send(JSON.stringify({ id, method, params }));
    });
  const evaluate = async (expression) => {
    const out = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (out.result?.exceptionDetails) throw new Error(out.result.exceptionDetails.text ?? "evaluate failed");
    return out.result?.result?.value;
  };

  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  await send("Network.setCacheDisabled", { cacheDisabled: true });
  await send("Page.navigate", { url });

  // 3. the trigger must appear, which proves the client module applied
  const trigger = await waitFor(() => evaluate(`document.querySelector('button.sd-btn') ? 'yes' : null`), 45_000);
  if (!check("trigger-present", trigger === "yes", trigger ? "sidebar trigger is in the DOM" : "no button.sd-btn after 45s")) return;

  // 4. clicking it must open a rendered panel - the 0.48.0 failure
  await evaluate(`document.querySelector('button.sd-btn').click()`);
  const panel = await waitFor(
    () =>
      evaluate(`(() => {
        const title = 'Spark 管理 · ${version}';
        const leaf = [...document.querySelectorAll('*')].find((node) => node.children.length === 0 && (node.textContent || '').trim() === title);
        if (!leaf) return null;
        // the title itself is only as wide as its text; the panel is its first
        // ancestor that actually occupies the overlay
        for (let node = leaf; node; node = node.parentElement) {
          const box = node.getBoundingClientRect();
          if (box.width > 300 && box.height > 150) {
            return { width: Math.round(box.width), height: Math.round(box.height), text: title };
          }
        }
        return null;
      })()`),
    15_000
  );
  check(
    "panel-renders",
    Boolean(panel),
    panel ? `panel box ${panel.width}x${panel.height}` : `panel never rendered; console errors: ${consoleErrors.slice(0, 3).join(" | ") || "none"}`
  );

  const title = await evaluate(`document.body.innerText.includes('反馈问题')`);
  check("panel-chrome", Boolean(title), title ? "panel header is visible" : "panel header missing");

  // 5. every tab opens and settles: one visit, one round of reads. A render loop
  // shows up right here as dozens of identical requests per second -- the 0.54.1
  // freeze was 470+ `/api/members` in a single second -- so the sweep both clicks
  // and counts, and the page must still answer afterwards.
  const tabCount = Number((await evaluate(`document.querySelectorAll('button.sd-tab').length`)) ?? 0);
  const before = requests.length;
  for (let index = 0; index < tabCount; index += 1) {
    await evaluate(`(() => { const tab = document.querySelectorAll('button.sd-tab')[${index}]; if (tab) tab.click(); return 'ok'; })()`);
    await sleep(900);
  }
  await sleep(1500);
  const swept = requests.slice(before).filter((url) => url.includes("/spark-dash/api/"));
  const perPath = new Map();
  for (const url of swept) {
    const path = new URL(url).pathname;
    perPath.set(path, (perPath.get(path) ?? 0) + 1);
  }
  const worst = [...perPath.entries()].sort((left, right) => right[1] - left[1])[0] ?? ["", 0];
  const alive = await evaluate("1 + 1");
  check("tabs-responsive", alive === 2, alive === 2 ? `${tabCount} tabs clicked, the page still answers` : "the page stopped answering during the tab sweep");
  check(
    "no-request-storm",
    worst[1] <= 30,
    `worst path ${worst[0] || "-"} x${worst[1]} while sweeping ${tabCount} tabs (${swept.length} panel requests)`
  );

  ws.close();
}

async function waitFor(probe, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch {
      /* keep polling */
    }
    await sleep(400);
  }
  return null;
}

let failure = null;
try {
  await main();
} catch (error) {
  failure = error?.message ?? String(error);
  check("harness", false, failure);
} finally {
  killAll();
  await sleep(300);
}

const ok = !failure && checks.length > 0 && checks.every((entry) => entry.ok);
const result = { ok, version, codeHash, at: new Date().toISOString(), platform: process.platform, host: DSH, checks, error: failure };
console.log(JSON.stringify(result, null, 2));

if (record) {
  fs.mkdirSync(path.join(ROOT, "verification"), { recursive: true });
  fs.writeFileSync(verificationPath(ROOT, version), `${JSON.stringify(result, null, 2)}\n`);
  console.log(`recorded ${verificationPath(ROOT, version)}`);
}
if (!ok) process.exitCode = 1;
