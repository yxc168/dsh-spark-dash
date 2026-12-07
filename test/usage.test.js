import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-009 draws a seven-day trend on the token card. The buckets have existed in
 * `usage.json` since the first per-account counter; what is new is the gateway
 * publishing them as a fixed seven-day series, so a quiet day is a zero instead
 * of a hole. That shaping is Python, so the test runs gateway.py directly.
 */

const GATEWAY = path.join(import.meta.dirname, "..", "gateway", "gateway.py");

const DRIVER = `
import importlib.util, json, os, sys
os.environ["SPARK_DASH_GATEWAY_STATE"] = sys.argv[2]
spec = importlib.util.spec_from_file_location("gw", sys.argv[1])
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)
out = []
for step in json.loads(sys.stdin.read()):
    kind, arg = step[0], (step[1] if len(step) > 1 else None)
    if kind == "days":
        out.append(gw.usage_days(arg))
    elif kind == "today":
        out.append(gw.usage_days(arg, 1)[0]["day"])
    else:
        raise SystemExit("unknown step " + kind)
print(json.dumps(out, ensure_ascii=False))
`;

/** The local calendar date, the same one Python's strftime uses on this host. */
function localDay() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function withState() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-usage-"));
  return {
    run(steps) {
      const out = execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], {
        input: JSON.stringify(steps),
        encoding: "utf8",
      });
      return JSON.parse(out);
    },
    restore: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test("the seven-day series is oldest first, zero-filled, and ends today", () => {
  const state = withState();
  try {
    const [days] = state.run([["days", { days: { [localDay()]: { prompt: 1200, completion: 300, requests: 2 } } }]]);
    assert.equal(days.length, 7, "exactly seven points");
    const stamps = days.map((row) => row.day);
    assert.deepEqual([...stamps].sort(), stamps, "oldest first");
    for (const row of days) assert.match(row.day, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(days.filter((row) => row.prompt > 0).length, 1, "one busy day, six zeros");
  } finally {
    state.restore();
  }
});

test("the last point is the current day", () => {
  const state = withState();
  try {
    const [today] = state.run([["today", { days: {} }]]);
    assert.equal(today, localDay(), "today's bucket closes the series");
  } finally {
    state.restore();
  }
});

test("a missing account is seven zeros, not an error", () => {
  const state = withState();
  try {
    const [days] = state.run([["days", null]]);
    assert.equal(days.length, 7);
    assert.ok(days.every((row) => row.prompt === 0 && row.completion === 0 && row.requests === 0));
  } finally {
    state.restore();
  }
});
