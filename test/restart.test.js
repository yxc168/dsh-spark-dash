import assert from "node:assert/strict";
import { test } from "node:test";
import { appLauncher, relaunchCommand, scheduleRestart } from "../lib/restart.js";

/**
 * Restarting the app is the one action that, if it goes wrong, leaves the user with
 * no window at all. The pieces are pure string work until the very last step, so
 * they are pinned here: the bundle is found from the Host's own executable, and the
 * relauncher waits before opening it (the current process must be gone first).
 */
test("the app bundle is found from the Host executable", () => {
  const mac = "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness";
  assert.equal(appLauncher(mac), "/Applications/DeepSeek Harness.app");
  assert.equal(appLauncher("/usr/local/bin/node"), null, "no bundle, no restart");
});

test("the relauncher waits, then opens the same bundle", () => {
  const command = relaunchCommand("/Applications/DeepSeek Harness.app", 4);
  if (process.platform === "darwin") {
    assert.match(command, /^sleep 4; open "/);
    assert.match(command, /DeepSeek Harness\.app"$/);
  }
  assert.equal(relaunchCommand(null), null);
});

test("a dry run reports the command without touching the process", () => {
  const out = scheduleRestart({ execPath: "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness", dryRun: true });
  assert.equal(out.ok, true);
  assert.equal(out.dryRun, true);
  assert.match(out.command, /open/);
});
