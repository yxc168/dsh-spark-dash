import assert from "node:assert/strict";
import { test } from "node:test";
import { autoUpdateOnBoot, isInstalledCopy, readUpdateState } from "../lib/update-channel.js";

/**
 * Automatic updates must never run from a source checkout: replacing the plugin's
 * directory there would rewrite a developer's working tree. The guard is the first
 * thing the boot hook checks, so it is pinned here.
 */

test("a source checkout never auto-updates itself", async () => {
  assert.equal(isInstalledCopy(), false, "this test runs from the repository");
  const result = await autoUpdateOnBoot();
  assert.equal(result.skipped, "not an installed copy");
});

test("update state is readable even when it was never written", () => {
  const state = readUpdateState();
  assert.equal(typeof state, "object");
  assert.ok(state !== null);
});
