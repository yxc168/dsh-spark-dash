/**
 * Restart the DeepSeek Harness application from inside its Host process.
 *
 * The Host is a child of the Electron app and cannot call `app.quit()`. What it can
 * do is spawn a detached relauncher that waits for this process to disappear and
 * then opens the app again, and then ask the app to exit. The relauncher is
 * detached so it survives its parent being killed.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The .app bundle (macOS) or executable (Windows) that starts the app. */
export function appLauncher(execPath = process.execPath) {
  if (process.platform === "darwin") {
    const parts = execPath.split(path.sep);
    const bundle = parts.findIndex((part) => part.endsWith(".app"));
    if (bundle >= 0) return parts.slice(0, bundle + 1).join(path.sep);
    return null;
  }
  if (process.platform === "win32") return fs.existsSync(execPath) ? execPath : null;
  return null;
}

/** The command that waits, then opens the app again. */
export function relaunchCommand(launcher, delaySeconds = 4) {
  if (!launcher) return null;
  if (process.platform === "darwin") {
    return `sleep ${delaySeconds}; open ${JSON.stringify(launcher)}`;
  }
  if (process.platform === "win32") {
    // `timeout` needs a console; ping is the portable sleep in a hidden shell
    return `ping -n ${delaySeconds + 1} 127.0.0.1 >nul & start "" ${JSON.stringify(launcher)}`;
  }
  return null;
}

/**
 * Schedule the relaunch and ask the app to quit.
 * @returns {{ok: boolean, launcher: string|null, command: string|null, error?: string}}
 */
export function scheduleRestart({ delaySeconds = 4, dryRun = process.env.SPARK_DASH_RESTART_DRY === "1", execPath = process.execPath } = {}) {
  const launcher = appLauncher(execPath);
  if (!launcher) return { ok: false, launcher: null, command: null, error: "cannot locate the application binary" };
  const command = relaunchCommand(launcher, delaySeconds);
  if (!command) return { ok: false, launcher, command: null, error: `restart is not supported on ${process.platform}` };
  if (dryRun) return { ok: true, launcher, command, dryRun: true };

  // 1. the relauncher: detached, its own session, no inherited stdio
  const child =
    process.platform === "win32"
      ? spawn("cmd.exe", ["/c", command], { detached: true, stdio: "ignore", windowsHide: true })
      : spawn("/bin/sh", ["-c", command], { detached: true, stdio: "ignore" });
  child.unref();

  // 2. ask the app to exit: the parent is the Electron main process
  const parent = process.ppid;
  setTimeout(() => {
    try {
      if (process.platform === "win32") {
        spawn("taskkill", ["/PID", String(parent), "/T", "/F"], { detached: true, stdio: "ignore", windowsHide: true }).unref();
      } else {
        process.kill(parent, "SIGTERM");
      }
    } catch {
      /* the app may already be gone */
    }
  }, 300).unref();

  return { ok: true, launcher, command };
}
