import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * The signed-in account on this machine. The session file is a credential, so the
 * rules that matter are: it expires, it survives a restart, and clearing it really
 * removes it.
 */
function withTempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-session-"));
  const previous = process.env.HOME;
  const previousState = process.env.SPARK_DASH_HOME;
  process.env.HOME = dir;
  // os.homedir() ignores HOME on Windows; the state root honours this instead
  process.env.SPARK_DASH_HOME = path.join(dir, ".dsh", "spark-dash");
  return {
    dir,
    restore: () => {
      process.env.HOME = previous;
      if (previousState === undefined) delete process.env.SPARK_DASH_HOME;
      else process.env.SPARK_DASH_HOME = previousState;
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

const fresh = () => import(`../lib/gateway.js?session=${Math.random().toString(36).slice(2)}`);

test("a saved session is read back, an expired one is ignored", async () => {
  const home = withTempHome();
  try {
    const gw = await fresh();
    const state = path.join(home.dir, ".dsh", "spark-dash");
    fs.mkdirSync(state, { recursive: true });
    gw.saveSession({ token: "t".repeat(64), username: "u", role: "admin", expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    assert.equal(gw.sessionInfo().username, "u");

    gw.saveSession({ token: "t".repeat(64), username: "u", role: "admin", expiresAt: Math.floor(Date.now() / 1000) - 10 });
    assert.equal(gw.sessionInfo(), null, "an expired session must not count");
  } finally {
    home.restore();
  }
});

test("logging out removes the session file", async () => {
  const home = withTempHome();
  try {
    const gw = await fresh();
    const state = path.join(home.dir, ".dsh", "spark-dash");
    fs.mkdirSync(state, { recursive: true });
    gw.saveSession({ token: "x".repeat(64), username: "u", role: "member", expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    assert.ok(gw.sessionInfo());
    await gw.logout();
    assert.equal(gw.sessionInfo(), null);
    assert.equal(fs.existsSync(path.join(state, "session.json")), false);
  } finally {
    home.restore();
  }
});

test("the session file is created owner-only", async () => {
  const home = withTempHome();
  try {
    const gw = await fresh();
    gw.saveSession({ token: "y".repeat(64), username: "u", role: "member", expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    const file = path.join(home.dir, ".dsh", "spark-dash", "session.json");
    assert.ok(fs.existsSync(file), "the session is persisted");
    if (process.platform !== "win32") {
      // Windows has no POSIX mode bits; the check is only meaningful elsewhere
      assert.equal(fs.statSync(file).mode & 0o777, 0o600, "a credential must not be world readable");
    }
  } finally {
    home.restore();
  }
});
