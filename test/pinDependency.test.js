import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pinProfileDependency } from "../lib/update-channel.js";

/**
 * After a self-update the files are new but the profile's record is not. A later
 * `pnpm install` would restore whatever the record says — undoing the update
 * silently. Pinning the dependency to a tarball kept inside the profile makes the
 * record agree with the files, offline.
 */
test("pinning writes the tarball and points the dependency at it", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-pin-"));
  try {
    const profile = path.join(dir, "desktop");
    fs.mkdirSync(path.join(profile, "node_modules", "dsh-spark-dash"), { recursive: true });
    fs.writeFileSync(
      path.join(profile, "package.json"),
      JSON.stringify({ name: "p", dependencies: { "dsh-spark-dash": "github:yxc168/dsh-spark-dash" }, dsh: { profile: { bundles: ["@deepseek-ai/dsh-base"] } } }, null, 2)
    );
    const out = pinProfileDependency(profile, Buffer.from("tarball-bytes"), "9.9.9");
    assert.ok(out, "pinning must succeed");
    assert.equal(out.dependency, "file:.dsh-plugins/dsh-spark-dash-9.9.9.tgz");
    assert.ok(fs.existsSync(out.tarball));
    const pkg = JSON.parse(fs.readFileSync(path.join(profile, "package.json"), "utf8"));
    assert.equal(pkg.dependencies["dsh-spark-dash"], "file:.dsh-plugins/dsh-spark-dash-9.9.9.tgz");
    assert.ok(pkg.dsh.profile.bundles.includes("dsh-spark-dash"), "the bundle stays registered");
    assert.ok(pkg.dsh.profile.bundles.includes("@deepseek-ai/dsh-base"), "other bundles survive");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a profile without a package.json is left alone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-pin-"));
  try {
    assert.equal(pinProfileDependency(path.join(dir, "missing"), Buffer.from("x"), "1.0.0"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
