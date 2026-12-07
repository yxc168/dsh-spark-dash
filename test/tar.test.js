import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { extractTgz } from "../lib/tar.js";

/** The upgrade unpacks npm tarballs in-process; the result must match `tar`. */
test("an npm tarball is unpacked without the system tar", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "tar-test-"));
  try {
    const pkg = path.join(work, "package");
    fs.mkdirSync(path.join(pkg, "lib"), { recursive: true });
    fs.writeFileSync(path.join(pkg, "package.json"), '{"name":"x","version":"1.2.3"}\n');
    fs.writeFileSync(path.join(pkg, "lib", "a.js"), "export const a = 1;\n");
    const tarball = path.join(work, "plugin.tgz");
    execFileSync("tar", ["-czf", tarball, "-C", work, "package"], { stdio: "pipe" });

    const out = path.join(work, "unpacked");
    fs.mkdirSync(out, { recursive: true });
    const stats = extractTgz(tarball, out);
    assert.ok(stats.files >= 2, `expected files, got ${JSON.stringify(stats)}`);
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, "package.json"), "utf8")).version, "1.2.3");
    assert.equal(fs.readFileSync(path.join(out, "lib", "a.js"), "utf8"), "export const a = 1;\n");
    assert.ok(!fs.existsSync(path.join(out, "package")), "the wrapper directory is stripped");
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
});
