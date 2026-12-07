import assert from "node:assert/strict";
import { test } from "node:test";
import { multiplexOptions } from "../lib/spark.js";

/**
 * The same plugin ships to macOS and Windows, but SSH is not the same tool there:
 * Windows OpenSSH rejects ControlMaster/ControlPath, so every command would fail
 * with "unsupported option" while the plugin looked fine on a Mac.
 */
test("Windows never gets multiplexing options", () => {
  assert.deepEqual(multiplexOptions("win32", "/home/u/.dsh/spark-dash/cm-%C"), []);
});

test("macOS and Linux get multiplexing when the socket path fits", () => {
  const options = multiplexOptions("darwin", "/Users/u/.dsh/spark-dash/cm-%C");
  assert.ok(options.includes("ControlMaster=auto"));
  assert.ok(options.some((option) => option.startsWith("ControlPath=")));
});

test("a socket path too long for ssh turns multiplexing off instead of failing", () => {
  const long = `/Users/${"x".repeat(120)}/.dsh/spark-dash/cm-%C`;
  assert.deepEqual(multiplexOptions("darwin", long), []);
});
