import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * The client half of the authorisation gateway. A machine is the *admin* only if
 * it holds the admin token; otherwise its role comes from the signed-in account.
 * The role decides what the panel may show, so it is worth pinning: a member that
 * looked like an admin would get a tab full of buttons the gateway refuses anyway.
 */

function withTempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-gw-"));
  // os.homedir() ignores HOME on Windows, so point the state at the fixture directly
  const previous = process.env.HOME;
  const previousState = process.env.SPARK_DASH_HOME;
  process.env.HOME = dir;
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

async function freshGatewayModule() {
  // gateway.js resolves its paths at import time, so a fresh import per case
  return import(`../lib/gateway.js?home=${Math.random().toString(36).slice(2)}`);
}

test("with no token at all the machine is unpaired", async () => {
  const home = withTempHome();
  try {
    const gw = await freshGatewayModule();
    assert.equal(gw.gatewayConfig().mode, "unpaired");
  } finally {
    home.restore();
  }
});

test("an admin token makes the machine the admin, a session makes it a member", async () => {
  const home = withTempHome();
  try {
    const state = path.join(home.dir, ".dsh", "spark-dash");
    fs.mkdirSync(state, { recursive: true });
    fs.writeFileSync(path.join(state, "admin.token"), "a".repeat(64));
    const gw = await freshGatewayModule();
    assert.equal(gw.gatewayConfig().mode, "admin");

    fs.rmSync(path.join(state, "admin.token"));
    const guest = await freshGatewayModule();
    assert.equal(guest.gatewayConfig().mode, "unpaired", "no token and no session");

    guest.saveSession({ token: "c".repeat(64), username: "zhangsan", role: "member", expiresAt: Math.floor(Date.now() / 1000) + 3600 });
    const signed = await freshGatewayModule();
    assert.equal(signed.gatewayConfig().mode, "member", "the session carries the role");
  } finally {
    home.restore();
  }
});

test("the device identity is generated once and then reused", async () => {
  const home = withTempHome();
  try {
    const gw = await freshGatewayModule();
    const first = gw.deviceIdentity();
    const agentagain = gw.deviceIdentity();
    assert.match(first.deviceId, /^dev-[a-z0-9]+$/);
    assert.equal(first.deviceId, agentagain.deviceId, "a second call must not mint a new device");
    assert.ok(fs.existsSync(path.join(home.dir, ".dsh", "spark-dash", "device.json")));
  } finally {
    home.restore();
  }
});

test("a machine with no session may not read", async () => {
  const home = withTempHome();
  try {
    const gw = await freshGatewayModule();
    const out = await gw.readOp("models");
    assert.equal(out.ok, false);
    assert.match(out.error, /sign in first/);
  } finally {
    home.restore();
  }
});
