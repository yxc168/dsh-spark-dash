/**
 * The release gate.
 *
 * Two regressions shipped because the tests never ran the plugin inside a real
 * DSH host: 0.48.0's panel threw in the real client context while every unit
 * test passed against a friendlier fake, and a hardcoded version constant lied
 * for three releases. So a release now needs a recorded pass from
 * `scripts/e2e-panel.mjs`, which boots a real `dsh web` with this exact code and
 * drives a real browser against it.
 *
 * A record is bound to the code by hash, not by version string: editing a file
 * after the run invalidates it automatically.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Everything that ships and affects behaviour; tests and docs are excluded. */
const TRACKED = ["index.js", "client.js", "package.json", "cordis.patch.yml", "lib", "locale"];

function listFiles(root, rel) {
  const full = path.join(root, rel);
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    return [];
  }
  if (stat.isFile()) return [rel];
  const out = [];
  for (const entry of fs.readdirSync(full, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const child = path.join(rel, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(root, child));
    else if (entry.isFile()) out.push(child);
  }
  return out;
}

/**
 * A hash of the shipped files, so a verification record and the artifact it
 * vouches for can be compared without trusting a version number.
 */
export function codeHashOfDir(dir) {
  const files = TRACKED.flatMap((entry) => listFiles(dir, entry)).sort();
  const hash = createHash("sha256");
  for (const rel of files) {
    const digest = createHash("sha256").update(fs.readFileSync(path.join(dir, rel))).digest("hex");
    // normalise separators: a Windows record must match a macOS-built artifact
    hash.update(rel.split(path.sep).join("/")).update("\0").update(digest).update("\n");
  }
  return hash.digest("hex");
}

export function verificationPath(root, version) {
  return path.join(root, "verification", `${version}.json`);
}

export function readVerification(root, version) {
  try {
    return JSON.parse(fs.readFileSync(verificationPath(root, version), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Is this record good enough to publish the artifact with this hash?
 * @returns {{ok: boolean, reason: string}}
 */
export function checkVerification(record, { version, codeHash, maxAgeMs = 24 * 60 * 60 * 1000, now = Date.now() } = {}) {
  if (!record) return { ok: false, reason: "no end-to-end verification record for this version" };
  if (record.version !== version) return { ok: false, reason: `the record is for ${record.version}, not ${version}` };
  if (!record.ok) return { ok: false, reason: "the recorded end-to-end run failed" };
  if (record.codeHash !== codeHash) return { ok: false, reason: "the code changed after the end-to-end run" };
  const at = Date.parse(record.at ?? "");
  if (!Number.isFinite(at)) return { ok: false, reason: "the record carries no usable timestamp" };
  if (now - at > maxAgeMs) return { ok: false, reason: `the record is older than ${Math.round(maxAgeMs / 3600000)}h` };
  if (at - now > 5 * 60 * 1000) return { ok: false, reason: "the record is stamped in the future" };
  return { ok: true, reason: "verified against a real host" };
}
