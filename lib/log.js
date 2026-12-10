/**
 * Plugin runtime log (REQ-043): one JSONL file under SPARK_DASH_HOME so a bug
 * report can be traced after the fact instead of reproduced blind.
 *
 * Logging must never break a request: every failure is swallowed, and the file
 * is size-rotated (5 MB × 3 files).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_BYTES = 5 * 1024 * 1024;
const KEEP = 3;

export function logDir(env = process.env) {
  return env.SPARK_DASH_HOME || path.join(os.homedir(), ".dsh", "spark-dash");
}

export function logFile(env = process.env) {
  return path.join(logDir(env), "plugin.log");
}

function rotate(file) {
  try {
    if (fs.statSync(file).size < MAX_BYTES) return;
  } catch {
    return;
  }
  try {
    for (let index = KEEP; index >= 1; index -= 1) {
      const from = index === 1 ? file : `${file}.${index - 1}`;
      const to = `${file}.${index}`;
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
  } catch {
    /* rotation is best-effort */
  }
}

/** Append one JSONL event. Never throws. */
export function logEvent(level, event, data = {}, env = process.env) {
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...data });
  const file = logFile(env);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    rotate(file);
    fs.appendFileSync(file, `${line}\n`);
  } catch {
    /* logging is a diagnostic aid, never a failure source */
  }
}

/** The last `tail` lines, oldest first. */
export function readLogTail(tail = 200, env = process.env) {
  try {
    const lines = fs.readFileSync(logFile(env), "utf8").split("\n").filter(Boolean);
    return lines.slice(-Math.max(1, Math.min(2000, Number(tail) || 200)));
  } catch {
    return [];
  }
}
