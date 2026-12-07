#!/usr/bin/env node
/**
 * Publish the plugin to our own distribution channel.
 *
 * The colleagues' machines cannot reach GitHub, so neither the bundled installer
 * nor the in-app update may depend on it. This script produces
 *
 *   packages/dsh-spark-dash-<version>.tgz   the plugin tarball
 *   latest.json                             version, sha256, size, notes
 *
 * uploads both to the private path served by our own HTTPS host, and verifies the
 * result through that public URL rather than trusting the upload.
 *
 *   node scripts/dist.mjs ["release notes"]
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const HOST = "ai.cangjiyuncang.cn";
const REMOTE = "/var/www/spark-dash-dist";
const BASE = `https://${HOST}/spark-dash-dist`;
const NOTES = process.argv.slice(2).join(" ") || "";

function sh(cmd, args, options = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const version = pkg.version;
const work = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-dist-"));

try {
  // 1. pack
  const packed = sh("npm", ["pack", "--silent", "--pack-destination", work], { cwd: ROOT }).trim().split("\n").pop();
  const tgz = path.join(work, packed);
  const bytes = fs.readFileSync(tgz);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const target = path.join(work, `dsh-spark-dash-${version}.tgz`);
  fs.renameSync(tgz, target);

  // 2. manifest
  const manifest = {
    name: "dsh-spark-dash",
    version,
    tgz: `packages/dsh-spark-dash-${version}.tgz`,
    sha256,
    size: bytes.length,
    publishedAt: new Date().toISOString(),
    notes: NOTES,
  };
  const manifestFile = path.join(work, "latest.json");
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);

  // 3. upload
  sh("ssh", ["-o", "ConnectTimeout=10", "root@139.196.44.160", `mkdir -p ${REMOTE}/packages`]);
  sh("scp", ["-o", "ConnectTimeout=10", target, `root@139.196.44.160:${REMOTE}/${manifest.tgz}`]);
  sh("scp", ["-o", "ConnectTimeout=10", manifestFile, `root@139.196.44.160:${REMOTE}/latest.json`]);

  // 4. verify through the public URL, not the upload's exit code
  const fetched = JSON.parse(sh("curl", ["-fsS", "-m", "20", `${BASE}/latest.json`]));
  const downloaded = path.join(work, "remote.tgz");
  sh("curl", ["-fsS", "-m", "120", "-o", downloaded, `${BASE}/${manifest.tgz}`]);
  const remoteBytes = fs.readFileSync(downloaded);
  const remoteSha = remoteBytes.length;
  const remoteSha256 = createHash("sha256").update(remoteBytes).digest("hex");
  const sameManifest = fetched.version === version && fetched.sha256 === sha256;
  const sameSize = remoteSha === bytes.length && remoteSha256 === sha256;
  console.log(JSON.stringify({ ok: sameManifest && sameSize, version, sha256, remoteSha256, size: bytes.length, remoteSize: remoteSha, url: `${BASE}/${manifest.tgz}`, manifest: `${BASE}/latest.json` }, null, 2));
  if (!sameManifest || !sameSize) process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
