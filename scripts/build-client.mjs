#!/usr/bin/env node
/**
 * Bundle the client half.
 *
 * The harness evaluates a client plugin with `new Function(code)`, so the
 * browser half must arrive as ONE classic script that calls
 * `window.__ModuleLoader__.load(...)`. Source lives in `src/client/`; this
 * script produces `client.js`, the file the package exports.
 */
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const outfile = path.join(root, "client.js");
// One source of truth for the version the page reports: the same package.json the
// host reads. A hand-maintained constant in the bundle once stayed on 0.48.0
// through three releases, so the version badge and the probe slot id lied.
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;

const result = await build({
  entryPoints: [path.join(root, "src/client/index.js")],
  outfile,
  bundle: true,
  format: "iife",
  target: ["chrome100", "firefox100", "safari15"],
  legalComments: "none",
  logLevel: "warning",
  define: { __BUNDLE_VERSION__: JSON.stringify(version) },
});

const bytes = fs.statSync(outfile).size;
console.log(JSON.stringify({ ok: !result.errors.length, outfile: "client.js", bytes, version }));
