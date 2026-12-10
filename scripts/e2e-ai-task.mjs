#!/usr/bin/env node
/**
 * Real-host check for the AI task + log routes (REQ-041/043).
 *
 * Boots a real `dsh web` with THIS plugin under a throwaway DSH_HOME, then asks
 * the running host for the routes the panel calls. A 404 means the route is not
 * registered; 403/501/500 means it exists but this throwaway host has no account
 * or no Session service — which is the honest answer.
 *
 *   node scripts/e2e-ai-task.mjs
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const DSH = process.env.DSH_CLI || "/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh";
const PLUGIN = ROOT;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-ai-e2e-"));
  const profile = path.join(home, "profiles", "release-e2e");
  const state = path.join(home, "state");
  fs.mkdirSync(path.join(profile, "node_modules"), { recursive: true });
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(
    path.join(profile, "package.json"),
    JSON.stringify({ name: "dsh-profile-release-e2e", private: true, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app", "dsh-spark-dash"] } } }, null, 2) + "\n"
  );
  fs.writeFileSync(path.join(profile, "cordis.yml"), "[]\n");
  fs.cpSync(PLUGIN, path.join(profile, "node_modules", "dsh-spark-dash"), {
    recursive: true,
    filter: (src) => !/[\\/](node_modules|test|scripts|verification|\.git|docs|windows-wrapper)$/.test(src),
  });
  fs.writeFileSync(path.join(state, "update-state.json"), JSON.stringify({ lastError: "pinned for the release check", lastErrorAt: Date.now() }, null, 2) + "\n");

  const host = spawn(DSH, ["--profile", "release-e2e", "--no-open", "--port", "0"], {
    env: { ...process.env, DSH_HOME: home, SPARK_DASH_HOME: state },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  host.stdout.on("data", (chunk) => (log += chunk));
  host.stderr.on("data", (chunk) => (log += chunk));
  const deadline = Date.now() + 60_000;
  let url = null;
  while (Date.now() < deadline && !url) {
    url = log.match(/http:\/\/127\.0\.0\.1:\d+\/\?token=[A-Za-z0-9_-]+/)?.[0] ?? null;
    if (!url) await sleep(300);
  }
  if (!url) {
    console.error(JSON.stringify({ ok: false, error: "host did not boot", log: log.slice(-800) }, null, 2));
    host.kill("SIGTERM");
    fs.rmSync(home, { recursive: true, force: true });
    process.exit(1);
  }
  const base = new URL(url).origin;
  const probe = async (method, pathname, body) => {
    const res = await fetch(base + pathname, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.text() };
  };
  const results = {
    logs: await probe("GET", "/spark-dash/api/logs?tail=5"),
    aiTask: await probe("POST", "/spark-dash/api/ai/task", { prompt: "", task: "health" }),
  };
  const pluginLog = path.join(state, "plugin.log");
  const logExists = fs.existsSync(pluginLog);
  const out = {
    ok: results.logs.status !== 404 && results.aiTask.status !== 404 && logExists,
    routes: results,
    logFile: pluginLog,
    logExists,
    logLines: logExists ? fs.readFileSync(pluginLog, "utf8").split("\n").filter(Boolean).slice(-3) : [],
  };
  console.log(JSON.stringify(out, null, 2));
  host.kill("SIGTERM");
  await sleep(500);
  fs.rmSync(home, { recursive: true, force: true });
  process.exit(out.ok ? 0 : 1);
}

main().catch((error) => {
  console.error(String(error));
  process.exit(1);
});
