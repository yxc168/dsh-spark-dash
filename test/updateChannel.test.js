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
