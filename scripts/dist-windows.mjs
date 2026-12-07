#!/usr/bin/env node
/**
 * Build the Windows install package and publish it to our own host.
 *
 * The package is a ZIP holding the plugin tarball plus a one-click script. It is
 * deliberately self-contained: the colleagues' machines cannot reach GitHub, so
 * nothing here downloads anything at install time.
 *
 *   node scripts/dist-windows.mjs ["release notes"]
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..");
const REMOTE = "/var/www/spark-dash-dist";
const BASE = "https://ai.cangjiyuncang.cn/spark-dash-dist";
const NOTES = process.argv.slice(2).join(" ") || "";

const sh = (cmd, args, options = {}) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });

const version = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const work = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-win-"));

try {
  // 1. the plugin itself
  const packed = sh("npm", ["pack", "--silent", "--pack-destination", work], { cwd: ROOT }).trim().split("\n").pop();
  const tgz = path.join(work, `dsh-spark-dash-${version}.tgz`);
  fs.renameSync(path.join(work, packed), tgz);

  // 2. the one-click package
  const stage = path.join(work, `SparkDSH-Windows-${version}`);
  fs.mkdirSync(stage, { recursive: true });
  for (const file of ["install-plugin.ps1", "install.cmd", "README.txt"]) {
    const bytes = fs.readFileSync(path.join(ROOT, "scripts", "windows", file), "utf8");
    // Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI, which mangles the
    // Chinese messages (and can break parsing); a UTF-8 BOM makes it read UTF-8.
    if (file.endsWith(".ps1")) {
      fs.writeFileSync(path.join(stage, file), Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(bytes, "utf8")]));
    } else {
      fs.writeFileSync(path.join(stage, file), bytes, "utf8");
    }
  }
  fs.copyFileSync(tgz, path.join(stage, `dsh-spark-dash-${version}.tgz`));

  const zipName = `SparkDSH-Windows-${version}.zip`;
  const zipPath = path.join(work, zipName);
  // Do not use ditto: it stores non-ASCII names without the UTF-8 flag (Windows
  // shows them as mojibake or drops them) and adds __MACOSX entries. Every name in
  // this package is ASCII, and python's zipfile writes them plainly.
  sh("python3", [
    "-c",
    `
import os, sys, zipfile
stage, out = sys.argv[1], sys.argv[2]
with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
    for root, dirs, files in os.walk(stage):
        dirs.sort()
        for name in sorted(files):
            full = os.path.join(root, name)
            archive.write(full, os.path.relpath(full, os.path.dirname(stage)))
names = [i.filename for i in zipfile.ZipFile(out).infolist()]
bad = [n for n in names if any(ord(ch) > 127 for ch in n)]
if bad:
    raise SystemExit("non-ASCII entry names: " + repr(bad))
print("entries:", len(names))
`,
    stage,
    zipPath,
  ]);

  const bytes = fs.readFileSync(zipPath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");

  // 3. publish (the tgz as well, so the panel's updater can fetch it by URL)
  sh("ssh", ["-o", "ConnectTimeout=10", "root@139.196.44.160", `mkdir -p ${REMOTE}/windows ${REMOTE}/packages`]);
  sh("scp", ["-o", "ConnectTimeout=10", tgz, `root@139.196.44.160:${REMOTE}/packages/dsh-spark-dash-${version}.tgz`]);
  sh("scp", ["-o", "ConnectTimeout=10", zipPath, `root@139.196.44.160:${REMOTE}/windows/${zipName}`]);

  const manifest = {
    name: "dsh-spark-dash",
    version,
    zip: `windows/${zipName}`,
    sha256,
    size: bytes.length,
    publishedAt: new Date().toISOString(),
    notes: NOTES,
    install: "unzip, run 装上插件.cmd, restart DeepSeek Harness",
  };
  const manifestFile = path.join(work, "latest-windows.json");
  fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  sh("scp", ["-o", "ConnectTimeout=10", manifestFile, `root@139.196.44.160:${REMOTE}/latest-windows.json`]);

  // 4. verify through the public URL
  const fetched = JSON.parse(sh("curl", ["-fsS", "-m", "20", `${BASE}/latest-windows.json`]));
  const downloaded = path.join(work, "remote.zip");
  sh("curl", ["-fsS", "-m", "180", "-o", downloaded, `${BASE}/${manifest.zip}`]);
  const remote = fs.readFileSync(downloaded);
  const remoteSha = createHash("sha256").update(remote).digest("hex");
  const ok = fetched.version === version && fetched.sha256 === sha256 && remoteSha === sha256;
  console.log(
    JSON.stringify(
      { ok, version, size: bytes.length, sha256, remoteSha256: remoteSha, zip: `${BASE}/${manifest.zip}`, manifest: `${BASE}/latest-windows.json` },
      null,
      2
    )
  );
  if (!ok) process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
