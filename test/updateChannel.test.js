import assert from "node:assert/strict";
import { test } from "node:test";
import { isNewer } from "../lib/update-channel.js";

/**
 * The update channel. `isNewer` decides whether the panel offers an update, so a
 * wrong answer either hides a real update or offers a downgrade. Versions here are
 * dotted numbers; a suffix must not make an older build look newer.
 */
test("a higher dotted version is newer, a lower one is not", () => {
  assert.equal(isNewer("0.10.1", "0.10.0"), true);
  assert.equal(isNewer("0.11.0", "0.10.9"), true);
  assert.equal(isNewer("1.0.0", "0.99.99"), true);
  assert.equal(isNewer("0.10.0", "0.10.1"), false);
  assert.equal(isNewer("0.10.0", "0.10.0"), false);
});

test("numeric parts are compared as numbers, not as strings", () => {
  assert.equal(isNewer("0.9.10", "0.9.9"), true, "10 > 9, not '10' < '9'");
  assert.equal(isNewer("0.10.0", "0.9.0"), true);
});

test("a build suffix never makes a version newer", () => {
  assert.equal(isNewer("0.10.1-rc.5", "0.10.1"), false);
  assert.equal(isNewer("0.10.1", "0.10.1-rc.5"), false);
});

/**
 * The Windows installer pins the profile dependency to a local tarball, so pnpm
 * links `node_modules/dsh-spark-dash` into `.dsh-plugins/…`. Node resolves that link
 * when it loads the module, and the self-updater then believed it lived outside the
 * profile and refused to update. The resolver must find the link that points back.
 */
test("the install directory is found through a profile symlink", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { resolvePluginDir, isInstalledCopy } = await import("../lib/update-channel.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "symlink-home-"));
  try {
    const real = path.join(home, ".dsh-plugins", "dsh-spark-dash-9.9.9");
    fs.mkdirSync(path.join(real, "lib"), { recursive: true });
    fs.writeFileSync(path.join(real, "package.json"), JSON.stringify({ name: "dsh-spark-dash", version: "9.9.9" }));
    const profileModules = path.join(home, ".dsh", "profiles", "desktop", "node_modules");
    fs.mkdirSync(profileModules, { recursive: true });
    const link = path.join(profileModules, "dsh-spark-dash");
    try {
      fs.symlinkSync(real, link, "dir");
    } catch (error) {
      // Windows without developer mode cannot create symlinks; the case is still
      // covered by the workspace-install test below.
      if (["EPERM", "EACCES", "UNKNOWN"].includes(error?.code)) return;
      throw error;
    }

    const resolved = resolvePluginDir(real, home);
    assert.equal(resolved, link, "the profile link, not the tarball directory");
    assert.equal(isInstalledCopy(resolved), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/**
 * The upgrade button is gated on `installed`. That flag asked "is this inside a
 * profile", so a portable install (plugin next to the workspace) reported false and
 * the button was hidden — new versions were published and never offered.
 */
test("a workspace install reports itself as installable", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { isPluginCopy, isInstalledCopy } = await import("../lib/update-channel.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "workspace-install-"));
  try {
    const plugin = path.join(dir, "default-workspace", "dsh-spark-dash");
    fs.mkdirSync(plugin, { recursive: true });
    fs.writeFileSync(path.join(plugin, "package.json"), JSON.stringify({ name: "dsh-spark-dash", version: "1.0.0" }));
    assert.equal(isInstalledCopy(plugin), false, "not a profile layout");
    assert.equal(isPluginCopy(plugin), true, "but it is our package, so it can update");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * The resolver once stepped one level too far: it returned `node_modules` instead of
 * the package directory, so `ownPackage()` read a package.json that does not exist
 * and every update check failed with ENOENT — which the panel renders as "no update".
 */
test("the package root is the directory that holds package.json", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { resolvePluginDir } = await import("../lib/update-channel.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pkgroot-"));
  try {
    const plugin = path.join(dir, "node_modules", "dsh-spark-dash");
    fs.mkdirSync(path.join(plugin, "lib"), { recursive: true });
    fs.writeFileSync(path.join(plugin, "package.json"), JSON.stringify({ name: "dsh-spark-dash", version: "1.0.0" }));
    // the contract is a package root; the module passes the parent of its own lib/
    const resolved = resolvePluginDir(plugin, path.join(dir, "nohome"));
    assert.equal(resolved, plugin, "the package directory, never node_modules");
    assert.ok(fs.existsSync(path.join(resolved, "package.json")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * A stale rollback slot must never block an upgrade.
 *
 * In the field (0.15.5 on Windows) `applyUpdate` first deleted
 * `.dsh-spark-dash.bak-<from>`, that directory refused removal with EPERM, and
 * every retry died on the same line - the machine could never upgrade again.
 * The slot is now taken by the next free name instead of being deleted.
 */
test("an occupied backup slot takes the next free name and keeps its files", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { freeBackupPath } = await import("../lib/update-channel.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-slot-"));
  try {
    const base = path.join(dir, ".dsh-spark-dash.bak-0.15.5");
    assert.equal(freeBackupPath(dir, "0.15.5"), base, "a free slot keeps the plain name");

    fs.mkdirSync(base, { recursive: true });
    fs.writeFileSync(path.join(base, "package.json"), JSON.stringify({ name: "dsh-spark-dash", version: "0.15.5" }));
    const second = freeBackupPath(dir, "0.15.5");
    assert.equal(second, `${base}-2`, "an occupied slot is not reused");
    assert.equal(fs.existsSync(path.join(base, "package.json")), true, "the old backup is untouched, never deleted");

    fs.mkdirSync(second, { recursive: true });
    assert.equal(freeBackupPath(dir, "0.15.5"), `${base}-3`, "and the next attempt moves on again");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("every backup name is still recognised as a rollback point", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { newestBackup } = await import("../lib/update-channel.js");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "backup-newest-"));
  try {
    const nodeModules = path.join(dir, "node_modules");
    fs.mkdirSync(nodeModules, { recursive: true });
    for (const name of [".dsh-spark-dash.bak-0.44.1", ".dsh-spark-dash.bak-0.44.1-2"]) {
      fs.mkdirSync(path.join(nodeModules, name), { recursive: true });
      fs.writeFileSync(path.join(nodeModules, name, "package.json"), "{}");
    }
    // mtime decides, so a suffixed slot can be the newest rollback point.
    const newest = path.join(nodeModules, ".dsh-spark-dash.bak-0.44.1-2");
    fs.utimesSync(newest, new Date(), new Date(Date.now() + 5_000));
    assert.equal(newestBackup(path.join(nodeModules, "dsh-spark-dash"))?.path, newest);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
