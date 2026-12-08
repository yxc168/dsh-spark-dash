#!/usr/bin/env node
/**
 * Publish the plugin — one pack, one hash, one truth.
 *
 * Two defects taught this file its shape:
 *   - the Windows packer wrote its own artifacts but not `latest.json`, so the
 *     install channel silently stayed on an old version while the plugin moved on;
 *   - packing twice produced two byte-different tarballs for the same version
 *     (`npm pack` embeds file times), so a manifest hash no longer matched the
 *     file at its URL and every install failed its checksum.
 *
 * So: pack once, hash that exact buffer, upload it, write every manifest from the
 * same numbers, then verify by fetching everything back through the public URL.
 *
 *   node scripts/publish.mjs ["release notes"]
 */
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkVerification, codeHashOfDir, readVerification } from "../lib/release-verify.js";

const ROOT = path.join(import.meta.dirname, "..");
const REMOTE = "/var/www/spark-dash-dist";
const HOST = "ai.cangjiyuncang.cn";
const BASE = `https://${HOST}/spark-dash-dist`;
const argv = process.argv.slice(2);
const forceIndex = argv.indexOf("--force");
const FORCED_REASON = forceIndex >= 0 ? String(argv[forceIndex + 1] ?? "").trim() : "";
const NOTES = argv.filter((arg, index) => index !== forceIndex && index !== forceIndex + 1).join(" ") || "";

const sh = (cmd, args, options = {}) =>
  execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], ...options });

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");

// The client half is generated from src/client; publishing a stale bundle is the
// one way "the release contains what the tests passed" can quietly stop being true.
sh("node", [path.join(ROOT, "scripts", "build-client.mjs")]);

const version = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;

/**
 * The release gate: an artifact may only go out after the plugin was actually
 * opened in a real DSH host and a real browser. A version string proves nothing;
 * the record is bound to the shipped files by hash, so editing code after the run
 * invalidates it.
 */
const codeHash = codeHashOfDir(ROOT);
const gate = checkVerification(readVerification(ROOT, version), { version, codeHash });
if (!gate.ok) {
  if (!FORCED_REASON) {
    console.error(
      JSON.stringify(
        {
          ok: false,
          version,
          codeHash,
          gate: gate.reason,
          fix: `node scripts/e2e-panel.mjs --record   # then publish again`,
          override: `node scripts/publish.mjs --force "<why>" "<notes>"`,
        },
        null,
        2
      )
    );
    process.exit(1);
  }
  console.error(`WARNING: publishing without a verification record (${gate.reason}); override reason: ${FORCED_REASON}`);
}
const verification = gate.ok ? { codeHash, at: readVerification(ROOT, version)?.at ?? null } : { codeHash, overridden: FORCED_REASON };
const work = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-publish-"));

try {
  // 1. pack exactly once
  const packed = sh("npm", ["pack", "--silent", "--pack-destination", work], { cwd: ROOT }).trim().split("\n").pop();
  const tgzName = `dsh-spark-dash-${version}.tgz`;
  const tgzPath = path.join(work, tgzName);
  fs.renameSync(path.join(work, packed), tgzPath);
  const tgzBytes = fs.readFileSync(tgzPath);
  const tgzSha = sha256(tgzBytes);

  // 2. the Windows one-click package, from those same bytes
  const stage = path.join(work, `SparkDSH-Windows-${version}`);
  fs.mkdirSync(stage, { recursive: true });
  for (const file of ["install-plugin.ps1", "install.cmd", "README.txt"]) {
    const bytes = fs.readFileSync(path.join(ROOT, "scripts", "windows", file), "utf8");
    // Windows PowerShell 5.1 reads a BOM-less .ps1 as ANSI, mangling Chinese text.
    fs.writeFileSync(
      path.join(stage, file),
      file.endsWith(".ps1") ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(bytes, "utf8")]) : bytes,
      file.endsWith(".ps1") ? undefined : "utf8"
    );
  }
  fs.copyFileSync(tgzPath, path.join(stage, tgzName));
  const zipName = `SparkDSH-Windows-${version}.zip`;
  const zipPath = path.join(work, zipName);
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
`,
    stage,
    zipPath,
  ]);
  const zipBytes = fs.readFileSync(zipPath);
  const zipSha = sha256(zipBytes);

  // 3. upload, then write the manifests from those numbers
  sh("ssh", ["-o", "ConnectTimeout=10", `root@${HOST.replace(/^ai\./, "")}`, `mkdir -p ${REMOTE}/packages ${REMOTE}/windows`].map((a) => (a.startsWith("root@") ? `root@139.196.44.160` : a)));
  const DR = "root@139.196.44.160";
  sh("scp", ["-o", "ConnectTimeout=10", tgzPath, `${DR}:${REMOTE}/packages/${tgzName}`]);
  sh("scp", ["-o", "ConnectTimeout=10", zipPath, `${DR}:${REMOTE}/windows/${zipName}`]);
  sh("scp", ["-o", "ConnectTimeout=10", path.join(ROOT, "scripts", "windows", "install.ps1"), `${DR}:${REMOTE}/windows/install.ps1`]);
  // A portable install keeps the plugin outside a profile, where the plugin's own
  // updater cannot reach it; this script replaces it in place.
  sh("scp", ["-o", "ConnectTimeout=10", path.join(ROOT, "scripts", "windows", "upgrade.ps1"), `${DR}:${REMOTE}/windows/upgrade.ps1`]);
  // collects every environment fact in one run and uploads it
  sh("scp", ["-o", "ConnectTimeout=10", path.join(ROOT, "scripts", "windows", "doctor.ps1"), `${DR}:${REMOTE}/windows/doctor.ps1`]);

  const publishedAt = new Date().toISOString();
  const channel = {
    name: "dsh-spark-dash",
    version,
    tgz: `packages/${tgzName}`,
    sha256: tgzSha,
    size: tgzBytes.length,
    publishedAt,
    notes: NOTES,
  };
  const windows = {
    name: "dsh-spark-dash",
    version,
    zip: `windows/${zipName}`,
    sha256: zipSha,
    size: zipBytes.length,
    publishedAt,
    notes: NOTES,
    install: "one line: irm https://ai.cangjiyuncang.cn/spark-dash-dist/windows/install.ps1 | iex",
    upgrade: "force update: irm https://ai.cangjiyuncang.cn/spark-dash-dist/windows/upgrade.ps1 | iex",
    manifest: "windows/latest.json",
  };
  const channelFile = path.join(work, "latest.json");
  const windowsFile = path.join(work, "latest-windows.json");
  fs.writeFileSync(channelFile, `${JSON.stringify(channel, null, 2)}\n`);
  fs.writeFileSync(windowsFile, `${JSON.stringify(windows, null, 2)}\n`);
  sh("scp", ["-o", "ConnectTimeout=10", channelFile, `${DR}:${REMOTE}/latest.json`]);
  sh("scp", ["-o", "ConnectTimeout=10", windowsFile, `${DR}:${REMOTE}/latest-windows.json`]);

  // 4. verify through the public URL: manifest version, manifest hash, downloaded hash
  const fetchedChannel = JSON.parse(sh("curl", ["-fsS", "-m", "20", `${BASE}/latest.json`]));
  const fetchedWindows = JSON.parse(sh("curl", ["-fsS", "-m", "20", `${BASE}/latest-windows.json`]));
  const remoteTgz = path.join(work, "remote.tgz");
  const remoteZip = path.join(work, "remote.zip");
  sh("curl", ["-fsS", "-m", "180", "-o", remoteTgz, `${BASE}/${channel.tgz}`]);
  sh("curl", ["-fsS", "-m", "180", "-o", remoteZip, `${BASE}/${windows.zip}`]);
  const remoteTgzSha = sha256(fs.readFileSync(remoteTgz));
  const remoteZipSha = sha256(fs.readFileSync(remoteZip));

  const checks = {
    channelVersion: fetchedChannel.version === version,
    channelHash: fetchedChannel.sha256 === tgzSha,
    tgzDownload: remoteTgzSha === tgzSha,
    windowsVersion: fetchedWindows.version === version,
    windowsHash: fetchedWindows.sha256 === zipSha,
    zipDownload: remoteZipSha === zipSha,
  };
  const ok = Object.values(checks).every(Boolean);
  console.log(
    JSON.stringify(
      {
        ok,
        version,
        verification,
        checks,
        tgz: { url: `${BASE}/${channel.tgz}`, sha256: tgzSha, size: tgzBytes.length },
        zip: { url: `${BASE}/${windows.zip}`, sha256: zipSha, size: zipBytes.length },
        oneLine: `${BASE}/windows/install.ps1`,
        manifests: [`${BASE}/latest.json`, `${BASE}/latest-windows.json`],
      },
      null,
      2
    )
  );
  if (!ok) process.exitCode = 1;
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
