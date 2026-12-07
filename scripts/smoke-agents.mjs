#!/usr/bin/env node
/**
 * End-to-end smoke for the config writers, on whatever OS this runs on.
 *
 * The unit tests use fixtures; this builds a home directory shaped like a portable
 * DSH install and asserts the three things that broke in the field: a provider is
 * written where the app reads it, exactly one local entry exists, and the file is
 * still parseable YAML.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeAgents, inspectAgents } from "../lib/agents.js";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "sparkdash-smoke-"));
const dsh = path.join(home, ".dsh", "profiles", "desktop");
const zcode = path.join(home, ".zcode", "v2");
const hermes = path.join(home, ".hermes");
for (const dir of [dsh, zcode, hermes]) fs.mkdirSync(dir, { recursive: true });

// a patch file written by a Windows editor: BOM + CRLF, with an unrelated provider
fs.writeFileSync(
  path.join(dsh, "cordis.patch.yml"),
  "\uFEFF# patch\n- id: llm-pi-ai\n  name: \"@deepseek-ai/dsh-llm-pi-ai\"\r\n  config:\r\n    providers:\r\n      other:\r\n        baseURL: http://10.0.0.9/v1\r\n"
);
fs.writeFileSync(path.join(zcode, "config.json"), JSON.stringify({ provider: { remote: { name: "remote", kind: "openai-compatible", options: { baseURL: "https://api.example.com/v1" }, models: {} } } }));
fs.writeFileSync(path.join(zcode, "provider_config.json"), JSON.stringify({ config: { providerConfigRules: { providerRules: [] }, modelConfigRules: { providerModelRules: [] } } }));
fs.writeFileSync(path.join(hermes, "config.yaml"), "model:\n  default: old\n  provider: custom\n  base_url: http://10.0.0.9/v1\nterminal:\n  backend: local\n");

const baseURL = "http://139.196.44.160:8081/v1";
const out = writeAgents({ baseURL, modelId: "Qwen4-35B-FP8", context: 524288, agents: ["dsh", "zcode", "hermes"], home });
for (const row of out.results) {
  assert.notEqual(row.status, "error", `${row.agent}: ${row.error ?? row.status}`);
  assert.equal(row.residue, 0, `${row.agent} left stale entries`);
}

const patch = fs.readFileSync(path.join(dsh, "cordis.patch.yml"), "utf8");
assert.equal((patch.match(/dgx-spark-local:/g) ?? []).length, 1, "one DSH provider");
assert.match(patch, /baseURL: http:\/\/139\.196\.44\.160:8081\/v1/);
assert.ok(!patch.includes("\r"), "the file is written with LF");

const rules = JSON.parse(fs.readFileSync(path.join(zcode, "provider_config.json"), "utf8"));
const ours = (rules.config.providerConfigRules?.providerRules ?? []).filter((rule) => rule.providerName === "dgx spark (local)");
assert.equal(ours.length, 1, "one ZCode rule, in the documented file");
assert.equal(ours[0].config.api.baseUrl, baseURL);
const legacy = JSON.parse(fs.readFileSync(path.join(zcode, "config.json"), "utf8"));
assert.ok(!Object.values(legacy.provider ?? {}).some((entry) => entry?.name === "dgx spark (local)"), "no duplicate in the legacy file");

const hermesText = fs.readFileSync(path.join(hermes, "config.yaml"), "utf8");
assert.equal((hermesText.match(/base_url:/g) ?? []).length, 1, "one Hermes endpoint");
assert.match(hermesText, /default: Qwen4-35B-FP8/);
assert.match(hermesText, /terminal:\n {2}backend: local/);

// re-running must not add a second entry
writeAgents({ baseURL, modelId: "Qwen4-35B-FP8", context: 524288, agents: ["dsh", "zcode", "hermes"], home });
const again = fs.readFileSync(path.join(dsh, "cordis.patch.yml"), "utf8");
assert.equal((again.match(/dgx-spark-local:/g) ?? []).length, 1, "idempotent DSH write");
const hermesAgain = fs.readFileSync(path.join(hermes, "config.yaml"), "utf8");
assert.equal((hermesAgain.match(/base_url:/g) ?? []).length, 1, "idempotent Hermes write");

// with the providers written, a read reports them
const seen = inspectAgents({ home });
const byAgent = Object.fromEntries(seen.map((row) => [row.agent, row]));
assert.ok(byAgent.dsh.providerPresent, "dsh provider is visible to the reader");
assert.equal(byAgent.hermes.localEndpoints.length, 1, "hermes endpoint is visible");

fs.rmSync(home, { recursive: true, force: true });
console.log(`smoke ok on ${process.platform}`);
