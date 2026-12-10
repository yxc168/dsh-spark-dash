/**
 * Verify a write with the program's own loader instead of our own regex.
 *
 * `dsh --dump-config` composes a profile exactly as the app would; if the provider
 * appears there, the file is valid for this DSH version. The desktop profile is
 * owned by the Electron app and refuses the CLI, so that case stays structural.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

function dshBinary() {
  const probe = spawnSync("dsh", ["--version"], { timeout: 15_000, encoding: "utf8" });
  return probe.status === 0 ? "dsh" : null;
}

/**
 * @param {string} file the patch file that was written
 * @param {string} providerKey the provider to look for in the composed config
 * @returns {{verified: "dsh"|"structural", note?: string}}
 */
export function verifyWithDsh(file, providerKey = "dgx-spark-local") {
  const match = /[/\\]profiles[/\\]([^/\\]+)[/\\]cordis\.patch\.yml$/.exec(file);
  if (!match) return { verified: "structural", note: "not a profile patch file" };
  const profile = match[1];
  if (profile === "desktop") {
    // the app owns this profile; the CLI refuses it on purpose
    return { verified: "structural", note: "desktop profile is managed by the app" };
  }
  const binary = dshBinary();
  if (!binary) return { verified: "structural", note: "dsh is not on PATH" };
  const dshHome = path.dirname(path.dirname(path.dirname(file)));
  const run = spawnSync(binary, ["--profile", profile, "--dump-config"], {
    timeout: 45_000,
    encoding: "utf8",
    env: { ...process.env, DSH_HOME: dshHome },
  });
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  if (out.includes(providerKey)) return { verified: "dsh" };
  return { verified: "structural", note: (run.stderr || run.stdout || "no output").trim().slice(0, 160) };
}

// ── engine readiness (REQ-035) ───────────────────────────────────────────
import { sshExec } from "./spark.js";
import { shq } from "./shell.js";
import { readServedModel } from "./preflight.js";

export async function waitForEngine({
  host,
  port,
  containerName = null,
  recipeDir = null,
  expectedModel = null,
  timeoutMs = 20 * 60_000,
  intervalMs = 10_000,
  onTick,
}) {
  const deadline = Date.now() + timeoutMs;
  let last = "not started";
  let lastWrongModel = null;
  let ticks = 0;
  while (Date.now() < deadline) {
    const res = await sshExec(
      host,
      `curl -fsS -m 8 -o /dev/null -w '%{http_code}' http://127.0.0.1:${port}/v1/models 2>/dev/null || echo 000`,
      { timeoutMs: 20_000 }
    );
    last = (res.stdout || "").trim() || "000";
    ticks += 1;
    onTick?.(last);
    if (last === "200") {
      if (!expectedModel) return { ok: true, code: 200, model: null };
      // A 200 alone is not proof: the previous engine still on this port answers
      // too. Only the recipe's own served name counts (REQ-035).
      const served = await readServedModel(host, port);
      if (served === expectedModel) return { ok: true, code: 200, model: served };
      lastWrongModel = served;
    }

    if (containerName && ticks >= 2) {
      const probe = await sshExec(
        host,
        `docker ps -a --format '{{.Names}}' 2>/dev/null | grep -Fx ${shq(containerName)} >/dev/null && echo C1 || echo C0; ` +
          (recipeDir
          ? `P=${shq(`${recipeDir}/../start.pid`)}; [ -f "$P" ] && kill -0 "$(cat "$P")" 2>/dev/null && echo P1 || echo P0; `
          : "echo P0; ") +
          (recipeDir ? `tail -c 300 ${shq(`${recipeDir}/../start.log`)} 2>/dev/null | tr '\n' ' '` : "true"),
        { timeoutMs: 25_000 }
      );
      const out = String(probe.stdout ?? "");
      const containerPresent = /^C1$/m.test(out);
      const scriptAlive = /^P1$/m.test(out);
      const logTail = out.split("\n").slice(2).join(" ").trim().slice(-400);
      // No container and no script: either the script died in its preflight or it
      // was never launched — waiting for an engine that does not exist helps nobody.
      if (!containerPresent && !scriptAlive) {
        return {
          ok: false,
          code: null,
          early: true,
          logTail,
          error: `start.sh finished before creating container "${containerName}" — no engine was launched${logTail ? `: ${logTail}` : ""}`,
        };
      }
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  const wrong = lastWrongModel ? `；端口返回的模型是「${lastWrongModel}」，不是配方要求的「${expectedModel}」` : "";
  return { ok: false, code: last === "200" ? 200 : null, error: `engine did not answer on :${port} within ${Math.round(timeoutMs / 60_000)} min${wrong}` };
}

/**
 * One real completion — the cheapest proof the deployment works.
 *
 * The body goes to a temp file and the status code is printed on its own line:
 * embedding `%{http_code}` in a `-w` format would glue it to the JSON body, and a
 * quoted `\n` reaches curl literally rather than as a newline.
 */

/**
 * One real completion — the cheapest proof the deployment works.
 *
 * The body goes to a temp file and the status code is printed on its own line:
 * embedding `%{http_code}` in a `-w` format would glue it to the JSON body, and a
 * quoted `\n` reaches curl literally rather than as a newline.
 */
export async function smokeChat({ host, port, model, timeoutMs = 180_000 }) {
  const body = JSON.stringify({
    model,
    messages: [{ role: "user", content: "In one short sentence, what is a large language model?" }],
    max_tokens: 256,
    temperature: 0,
  });
  const cmd =
    `T=$(mktemp) || exit 1; ` +
    `C=$(curl -sS -m 150 -o "$T" -w '%{http_code}' -H 'Content-Type: application/json' ` +
    `-d ${shq(body)} http://127.0.0.1:${port}/v1/chat/completions 2>/dev/null || echo 000); ` +
    `printf '%s\\n' "$C"; cat "$T" 2>/dev/null; rm -f "$T"`;
  const res = await sshExec(host, cmd, { timeoutMs });
  const parsed = parseSmokeOutput(String(res.stdout ?? ""));
  if (!parsed.ok && parsed.code === null && parsed.error === "no HTTP code") {
    return { ...parsed, error: `engine did not answer (${res.stderr?.trim().slice(0, 200) || "no HTTP code"})` };
  }
  return parsed;
}

/**
 * Parse the smoke output: first line the HTTP status, every line after it the
 * response body. Pure, so the shape is pinned by a test rather than by a live
 * engine.
 * @param {string} text
 */

/**
 * Parse the smoke output: first line the HTTP status, every line after it the
 * response body. Pure, so the shape is pinned by a test rather than by a live
 * engine.
 * @param {string} text
 */
export function parseSmokeOutput(text) {
  const newline = text.indexOf("\n");
  const codeText = (newline < 0 ? text : text.slice(0, newline)).trim();
  const payload = newline < 0 ? "" : text.slice(newline + 1);
  const code = Number(codeText);
  if (!/^\d{3}$/.test(codeText)) {
    return { ok: false, code: null, error: "no HTTP code" };
  }
  if (code !== 200) return { ok: false, code, error: payload.slice(0, 300) || `HTTP ${code}` };
  try {
    const json = JSON.parse(payload);
    const message = json.choices?.[0]?.message ?? {};
    const content = message.content ?? message.reasoning_content ?? "";
    const reply = String(content).trim();
    return reply
      ? { ok: true, code, reply: reply.slice(0, 160), model: json.model ?? null }
      : { ok: false, code, error: "empty reply" };
  } catch {
    return { ok: false, code, error: `response is not JSON: ${payload.slice(0, 200)}` };
  }
}



/**
 * Give a recipe its own weights home: `<deployRoot>/<slug>/weights`, written into
 * the recipe's `.env` as `HF_CACHE`.
 *
 * One recipe, one folder: the weights sit next to the recipe instead of inside a
 * shared `~/.cache`, so deleting the recipe deletes exactly its own tree, and the
 * recipe checkout stays a pure git copy that a sync may prune.
 */
