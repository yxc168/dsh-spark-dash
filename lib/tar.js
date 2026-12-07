/**
 * A minimal tar reader.
 *
 * The self-updater used to shell out to `tar`. That binary is present on macOS and
 * on recent Windows builds, but not guaranteed anywhere — when it is missing the
 * upgrade dies with ENOENT before anything useful can be reported. Parsing the
 * gzipped archive in-process removes the dependency and the whole failure class.
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function readString(block, start, length) {
  const slice = block.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString("utf8");
}

function readOctal(block, start, length) {
  const raw = readString(block, start, length).trim();
  return raw ? parseInt(raw, 8) : 0;
}

/**
 * Extract a .tar.gz into `destination`, dropping the first path segment.
 * Returns the number of files and directories written.
 */
export function extractTgz(tarball, destination) {
  const archive = zlib.gunzipSync(fs.readFileSync(tarball));
  let offset = 0;
  let files = 0;
  let directories = 0;
  let pendingName = null;
  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const name = pendingName ?? readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    const full = prefix ? `${prefix}/${name}` : name;
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 48);
    const data = archive.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
    pendingName = null;

    if (type === "L") {
      // GNU long name: the payload is the real name of the next entry
      pendingName = data.toString("utf8").replace(/\0.*$/, "");
      continue;
    }
    if (type === "x" || type === "g" || type === "K") continue; // pax metadata
    // npm tarballs wrap content in `package/`: that first segment is dropped
    const relative = full.split("/").slice(1).join("/");
    if (!relative) continue;
    const target = path.join(destination, relative);
    if (!target.startsWith(path.resolve(destination))) continue; // no escaping the root
    if (type === "5") {
      fs.mkdirSync(target, { recursive: true });
      directories += 1;
      continue;
    }
    if (type === "0" || type === "7" || type === "\\0") {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, data);
      const mode = readOctal(header, 100, 8);
      if (mode) {
        try {
          fs.chmodSync(target, mode & 0o777);
        } catch {
          /* Windows has no mode bits */
        }
      }
      files += 1;
    }
  }
  return { files, directories };
}
