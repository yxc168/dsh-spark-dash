import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { appLauncher, relaunchCommand, scheduleRestart } from "../lib/restart.js";

/**
 * Restarting the app is the one action that, if it goes wrong, leaves the user with
 * no window at all. The pieces are pure string work until the very last step, so
 * they are pinned per platform: the bundle is found from the Host's own executable,
 * and the relauncher waits before opening it (the old process must be gone first).
 */
const MAC_EXE = "/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness";

test("the application binary is found from the Host executable", () => {
  if (process.platform === "darwin") {
    assert.equal(appLauncher(MAC_EXE), "/Applications/DeepSeek Harness.app");
    assert.equal(appLauncher("/usr/local/bin/node"), null, "no bundle, no restart");
    return;
  }
  if (process.platform === "win32") {
    const exe = path.join(os.tmpdir(), `fake-app-${Date.now()}.exe`);
    fs.writeFileSync(exe, "");
    try {
      assert.equal(appLauncher(exe), exe);
      assert.equal(appLauncher(path.join(os.tmpdir(), "missing.exe")), null);
    } finally {
      fs.rmSync(exe, { force: true });
    }
    return;
  }
  assert.equal(appLauncher(MAC_EXE), null, "unsupported platform");
});

test("the relauncher waits, then opens the same binary", () => {
  if (process.platform === "darwin") {
    const command = relaunchCommand("/Applications/DeepSeek Harness.app", 4);
    assert.match(command, /^sleep 4; open "/);
    assert.match(command, /DeepSeek Harness\.app"$/);
  } else if (process.platform === "win32") {
    const command = relaunchCommand("C:\\Apps\\DeepSeek Harness.exe", 4);
    assert.match(command, /^ping -n 5/);
    assert.match(command, /start "" "C:\\\\Apps\\\\DeepSeek Harness\.exe"$/);
  }
  assert.equal(relaunchCommand(null), null);
});

test("a dry run reports the command without touching the process", () => {
  const execPath = process.platform === "win32" ? path.join(os.tmpdir(), "app.exe") : MAC_EXE;
  if (process.platform === "win32") fs.writeFileSync(execPath, "");
  try {
    const out = scheduleRestart({ execPath, dryRun: true });
    if (process.platform === "darwin" || process.platform === "win32") {
      assert.equal(out.ok, true, JSON.stringify(out));
      assert.equal(out.dryRun, true);
      assert.ok(out.command, "a command is prepared");
    } else {
      assert.equal(out.ok, false, "unsupported platform refuses");
    }
  } finally {
    if (process.platform === "win32") fs.rmSync(execPath, { force: true });
  }
});
