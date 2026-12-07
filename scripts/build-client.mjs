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

const result = await build({
  entryPoints: [path.join(root, "src/client/index.js")],
  outfile,
  bundle: true,
  format: "iife",
  target: ["chrome100", "firefox100", "safari15"],
  legalComments: "none",
  logLevel: "warning",
});

const bytes = fs.statSync(outfile).size;
const version = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version;
console.log(JSON.stringify({ ok: !result.errors.length, outfile: "client.js", bytes, version }));
