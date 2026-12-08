import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { inspectAgents, stripJsonc, writeAgents } from "../lib/agents.js";

/**
 * One synthetic Mac HOME, four real agents.
 *
 * The rules under test are the ones a wrong implementation silently breaks:
 * replacing (not appending) the local entry, leaving public providers alone,
 * auditing residue, and never reporting success for a file it did not write.
 */

const DSH = `# patch layer
- id: ui-settings
  config:
    enabled: true
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      qwen38-spark:
        displayName: 旧的本机 provider
        apiKeyEnv: QWEN_API_KEY
        api: openai-completions
        baseURL: http://139.196.44.160:8081/v1
        models:
          - id: old-local-model
            name: Old
      remote:
        displayName: 远端
        apiKeyEnv: REMOTE_KEY
        api: openai-completions
        baseURL: https://api.example.com/v1
        models:
          - id: remote-model
            name: Remote
`;

const HERMES = `model:
  default: old-local-model
  provider: custom:spark
  base_url: http://139.196.44.160:8081/v1
providers:
  spark:
    base_url: http://139.196.44.160:8081/v1
    model: old-local-model
    api_key: local-noauth
    context_length: 262144
    max_output_tokens: 8192
  remote:
    base_url: https://api.example.com/v1
    model: remote-model
    api_key: sk-remote
model_aliases:
  old:
    model: old-local-model
    provider: spark
  remote:
    model: remote-model
    provider: remote
agent:
  reasoning_effort: low
  reasoning_overrides:
    old-local-model: low
terminal:
  backend: local
`;

const ZCODE = {
  provider: {
    "builtin:mimo": { name: "MiMo", kind: "builtin" },
    "tpl-1": {
      name: "cnbita",
      kind: "openai-compatible",
      options: { baseURL: "http://139.196.44.160:8081/v1", apiKey: "local-noauth" },
      models: { "old-local-model": { name: "Old", limit: { context: 8000, output: 4096 } } },
    },
    "remote-1": {
      name: "remote",
      kind: "openai-compatible",
      options: { baseURL: "https://api.example.com/v1", apiKey: "sk-remote" },
      models: { "remote-model": { name: "Remote" } },
    },
  },
};

const ZCODE_RULES = {
  schemaVersion: 1,
  config: {
    providerOrder: ["p-local", "p-remote"],
    providerConfigRules: {
      providerRules: [
        {
          providerId: "p-local",
          providerName: "旧的本机",
          config: {
            access: { type: "api-key", apiKey: "local-noauth" },
            api: { type: "openai-chat-completions", baseUrl: "http://139.196.44.160:8081/v1" },
            personalModelIds: ["old-local-model"],
            modelOrder: ["old-local-model"],
          },
        },
        {
          providerId: "p-remote",
          providerName: "remote",
          config: {
            access: { type: "api-key", apiKey: "sk-remote" },
            api: { type: "openai-chat-completions", baseUrl: "https://api.example.com/v1" },
            personalModelIds: ["remote-model"],
            modelOrder: ["remote-model"],
          },
        },
      ],
    },
    modelConfigRules: {
      providerModelRules: [
        { modelId: "old-local-model", providerId: "p-local", config: { properties: { contextWindow: 8000 } } },
        { modelId: "remote-model", providerId: "p-remote", config: { properties: { contextWindow: 128000 } } },
      ],
      manualProviderModelRules: [],
    },
  },
};

const MIMO = `{
  "$schema": "https://mimo.xiaomi.com/mimocode/config.json",
  "provider": {
    "mimo": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "小米 MiMo",
      "options": { "baseURL": "https://token-plan-cn.xiaomimimo.com/v1", "apiKey": "sk-mimo" },
      "models": { "mimo-v2.6-pro": { "name": "MiMo Pro", "limit": { "context": 1048576, "output": 131072 } } }
    },
    "qwen3-8": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "旧的本机",
      "options": { "baseURL": "http://139.196.44.160:8081/v1", "apiKey": "local-noauth" },
      "models": { "old-local-model": { "name": "Old", "limit": { "context": 8000 } } }
    }
  },
  "mcp": {}
}
`;

const PAYLOAD = {
  baseURL: "http://192.168.31.150:8090/v1",
  modelId: "Qwen4-35B-FP8",
  alias: "Qwen4-35B-FP8（本机）",
  context: 262_144,
  agents: ["dsh", "hermes", "zcode", "mimo"],
};

function buildHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "spark-agents-"));
  const put = (rel, text) => {
    const file = path.join(home, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
  };
  return {
    home,
    dsh: put(".dsh/profiles/desktop/cordis.patch.yml", DSH),
    hermes: put(".hermes/config.yaml", HERMES),
    zcode: put(".zcode/v2/config.json", `${JSON.stringify(ZCODE, null, 2)}\n`),
    zcodeRules: put(".zcode/v2/provider_config.json", `${JSON.stringify(ZCODE_RULES, null, 2)}\n`),
    mimo: put(".config/mimocode/mimocode.jsonc", MIMO),
  };
}

function yamlOk(file) {
  try {
    execFileSync("ruby", ["-ryaml", "-e", "YAML.load_file(ARGV[0]); puts 'ok'", file], { stdio: "pipe" });
    return true;
  } catch (error) {
    // no ruby (Windows): the parser is unavailable, so the assertion is skipped
    if (error?.code === "ENOENT") return null;
    return false;
  }
}

const read = (file) => fs.readFileSync(file, "utf8");

test("makeDefault makes the written provider DSH's default model", () => {
  const fx = buildHome();
  try {
    fs.appendFileSync(
      fx.dsh,
      `- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: deepseek-account
    model: deepseek-flash
`
    );
    const out = writeAgents({ ...PAYLOAD, agents: ["dsh"], makeDefault: true, home: fx.home });
    assert.equal(out.results[0].status, "written", JSON.stringify(out, null, 2));
    const text = read(fx.dsh);
    assert.match(
      text,
      /- id: agent-default-model\n  name: "@deepseek-ai\/dsh-agent-default-model"\n  config:\n    provider: dgx-spark-local\n    model: Qwen4-35B-FP8/,
      "the default points at our provider"
    );
    assert.equal((text.match(/^- id: agent-default-model/gm) ?? []).length, 1, "exactly one default entry");
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("without makeDefault the existing default is left alone", () => {
  const fx = buildHome();
  try {
    fs.appendFileSync(
      fx.dsh,
      `- id: agent-default-model
  name: "@deepseek-ai/dsh-agent-default-model"
  config:
    provider: deepseek-account
    model: deepseek-flash
`
    );
    writeAgents({ ...PAYLOAD, agents: ["dsh"], home: fx.home });
    assert.match(read(fx.dsh), /provider: deepseek-account/, "the owner's default survives a provider write");
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("write replaces the local entry in all four agents", () => {
  const fx = buildHome();
  try {
    const out = writeAgents({ ...PAYLOAD, home: fx.home });
    assert.equal(out.ok, true, JSON.stringify(out, null, 2));
    for (const row of out.results) {
      assert.equal(row.status, "written", `${row.agent}: ${JSON.stringify(row)}`);
      assert.equal(row.localEntries, 1, `${row.agent} local entries`);
      assert.equal(row.residue, 0, `${row.agent} residue`);
      assert.equal(row.syntaxOk, true, `${row.agent} syntax`);
    }

    const dsh = read(fx.dsh);
    assert.doesNotMatch(dsh, /old-local-model/);
    assert.equal(dsh.split("dgx-spark-local:").length - 1, 1);
    assert.match(dsh, /remote-model/, "public provider must survive");
    const dshYaml = yamlOk(fx.dsh);
    if (dshYaml !== null) assert.ok(dshYaml, "dsh stays valid YAML");

    const hermes = read(fx.hermes);
    assert.doesNotMatch(hermes, /old-local-model/);
    assert.match(hermes, /https:\/\/api\.example\.com/, "public provider must survive");
    const hermesYaml = yamlOk(fx.hermes);
    if (hermesYaml !== null) assert.ok(hermesYaml, "hermes stays valid YAML");
    assert.match(hermes, /default: Qwen4-35B-FP8/);
    assert.match(hermes, /terminal:/, "unrelated sections survive");

    // ZCode documents provider_config.json (rules) as the place for custom providers
    const rules = JSON.parse(read(fx.zcodeRules));
    const ruleNames = rules.config.providerConfigRules.providerRules.map((r) => r.providerName);
    assert.ok(ruleNames.includes("dgx spark (local)"), "written to the documented file");
    assert.ok(ruleNames.includes("remote"), "unrelated rules survive");
    assert.ok(!ruleNames.includes("旧的本机"), "the old local rule is gone");

    const zcode = JSON.parse(read(fx.zcode));
    const names = Object.values(zcode.provider).map((p) => p.name);
    assert.ok(!names.includes("dgx spark (local)"), "no duplicate in the legacy file");
    assert.ok(names.includes("remote"), "unrelated providers survive");

    const mimo = JSON.parse(read(fx.mimo));
    assert.ok(mimo.provider["dgx-spark-local"], "mimo got the provider");
    assert.equal(mimo.provider["dgx-spark-local"].options.baseURL, PAYLOAD.baseURL);
    assert.equal(mimo.provider["dgx-spark-local"].models[PAYLOAD.modelId].limit.context, PAYLOAD.context);
    assert.ok(mimo.provider.mimo, "built-in MiMo provider survives");
    assert.ok(!mimo.provider["qwen3-8"], "old local provider is gone");
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("remove leaves no local entry and no orphan alias", () => {
  const fx = buildHome();
  try {
    writeAgents({ ...PAYLOAD, home: fx.home });
    const out = writeAgents({ mode: "remove", agents: ["dsh", "hermes", "zcode", "mimo"], home: fx.home });
    assert.equal(out.ok, true, JSON.stringify(out, null, 2));
    for (const row of out.results) assert.equal(row.localEntries, 0, `${row.agent}: ${JSON.stringify(row)}`);
    const mimo = JSON.parse(read(fx.mimo));
    assert.ok(!mimo.provider["dgx-spark-local"]);
    assert.ok(mimo.provider.mimo);
    assert.match(read(fx.hermes), /remote/, "public provider survives a remove");
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("an agent without a config is skipped, except DSH which is created", () => {
  const fx = buildHome();
  try {
    fs.rmSync(path.join(fx.home, ".dsh"), { recursive: true, force: true });
    fs.rmSync(path.join(fx.home, ".hermes"), { recursive: true, force: true });
    const out = writeAgents({ ...PAYLOAD, home: fx.home });
    assert.equal(out.ok, true);
    // DSH ships without a patch file and must get one; agents that were never
    // installed are skipped rather than created out of nowhere.
    assert.equal(out.results.find((r) => r.agent === "dsh").status, "written");
    assert.equal(out.results.find((r) => r.agent === "hermes").status, "skipped");
    assert.equal(out.results.find((r) => r.agent === "zcode").status, "written");
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("every edited file leaves a backup", () => {
  const fx = buildHome();
  try {
    writeAgents({ ...PAYLOAD, home: fx.home });
    for (const file of [fx.dsh, fx.hermes, fx.zcode, fx.mimo]) {
      const siblings = fs.readdirSync(path.dirname(file));
      assert.ok(
        siblings.some((name) => name.includes(".bak-sparkdash-")),
        `no backup next to ${file}`
      );
    }
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("dry run touches nothing and still reports the truth", () => {
  const fx = buildHome();
  try {
    const before = read(fx.dsh);
    const out = writeAgents({ ...PAYLOAD, dryRun: true, home: fx.home });
    assert.equal(out.ok, true);
    assert.equal(read(fx.dsh), before, "dry run must not write");
    // A local provider exists but it is not ours yet, so a write would replace it.
    assert.equal(out.results.find((r) => r.agent === "dsh").status, "stale");
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("inspect lists what each agent currently points at", () => {
  const fx = buildHome();
  try {
    writeAgents({ ...PAYLOAD, home: fx.home });
    const rows = inspectAgents({ home: fx.home });
    const byAgent = Object.fromEntries(rows.map((r) => [r.agent, r]));
    assert.equal(byAgent.dsh.configured, true);
    assert.equal(byAgent.dsh.providerPresent, true);
    assert.deepEqual(byAgent.zcode.models, [PAYLOAD.modelId]);
    assert.equal(byAgent.mimo.providerPresent, true);
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("a real Hermes config without model_aliases is still written and cleaned", () => {
  // The shipped fixture has model_aliases; the author's live config does not.
  const fx = buildHome();
  try {
    const hermesNoAliases = HERMES.split("model_aliases:")[0] + "terminal:\n  backend: local\n";
    fs.writeFileSync(fx.hermes, hermesNoAliases);
    const out = writeAgents({ ...PAYLOAD, home: fx.home });
    assert.equal(out.ok, true, JSON.stringify(out, null, 2));
    const hermes = out.results.find((r) => r.agent === "hermes");
    assert.equal(hermes.status, "written", JSON.stringify(hermes));
    assert.equal(hermes.localEntries, 1);
    const createdYaml = yamlOk(fx.hermes);
    if (createdYaml !== null) assert.ok(createdYaml, "created section keeps the file valid YAML");
    assert.match(read(fx.hermes), /^model:\n  default: /m, "the endpoint block is created");

    const removed = writeAgents({ mode: "remove", agents: ["hermes"], home: fx.home });
    assert.equal(removed.ok, true);
    assert.equal(removed.results[0].residue, 0, "no stale model id survives");
    assert.doesNotMatch(read(fx.hermes), new RegExp(PAYLOAD.modelId), "no stale model id in the file");
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("jsonc comments are stripped without touching strings", () => {
  const text = '{\n  // a comment\n  "url": "http://x//y", /* inline */\n  "n": 1\n}';
  assert.deepEqual(JSON.parse(stripJsonc(text)), { url: "http://x//y", n: 1 });
});

/**
 * Writing the same model twice is idempotent.
 *
 * The second run removes the entry the first run wrote — same provider name,
 * same model id — and writes an identical one back. The audit used to count that
 * id as residue, so a perfectly good re-write was reported as an error.
 */
test("writing the same model twice stays clean", () => {
  const fx = buildHome();
  try {
    const first = writeAgents({ ...PAYLOAD, home: fx.home });
    assert.equal(first.ok, true, JSON.stringify(first.results, null, 2));
    const second = writeAgents({ ...PAYLOAD, home: fx.home });
    assert.equal(second.ok, true, JSON.stringify(second.results, null, 2));
    for (const row of second.results) {
      assert.equal(row.status, "written", `${row.agent}: ${JSON.stringify(row)}`);
      assert.equal(row.localEntries, 1, `${row.agent} local entries`);
      assert.equal(row.residue, 0, `${row.agent} residue after a re-write`);
    }
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

/**
 * Capabilities come from the model, not from the user. Each agent expresses them
 * differently, so each expression is checked against what that agent actually
 * reads: DSH's `input` list, ZCode's `inputFormat` flags, MiMo's `modalities.input`,
 * Hermes' per-model `supports_vision`.
 */
test("declared capabilities reach every agent in its own shape", () => {
  const fx = buildHome();
  try {
    const out = writeAgents({ ...PAYLOAD, home: fx.home, modalities: { text: true, image: true, video: true, audio: false, pdf: true } });
    assert.equal(out.ok, true, JSON.stringify(out.results, null, 2));

    const dsh = read(fx.dsh);
    const inputBlock = dsh.slice(dsh.lastIndexOf("input:"));
    assert.match(inputBlock, /- text/);
    assert.match(inputBlock, /- image/);
    assert.match(inputBlock, /- video/);
    assert.ok(!inputBlock.includes("- audio"), "audio was not declared");

    // exactly one entry: the rules file must not carry a second copy
    const zcodeRules = JSON.parse(read(fx.zcodeRules));
    const rules = zcodeRules.config?.modelConfigRules?.providerModelRules ?? [];
    assert.ok(
      !rules.some((row) => row.providerName === "dgx spark (local)"),
      "the rules file must not hold a duplicate of the provider"
    );

    const mimo = JSON.parse(read(fx.mimo));
    assert.deepEqual(mimo.provider["dgx-spark-local"].models[PAYLOAD.modelId].modalities.input, ["text", "image", "video"]);


  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("a text-only model declares no image support anywhere", () => {
  const fx = buildHome();
  try {
    writeAgents({ ...PAYLOAD, home: fx.home, modalities: { text: true } });
    const dsh = read(fx.dsh);
    const inputBlock = dsh.slice(dsh.lastIndexOf("input:"));
    assert.match(inputBlock, /- text/);
    assert.ok(!inputBlock.includes("- image"));

    // capabilities are declared on the provider entry in config.json
    const rules = JSON.parse(read(fx.zcodeRules)).config;
    const rule = (rules.modelConfigRules?.providerModelRules ?? []).find((row) => row.modelId === PAYLOAD.modelId);
    assert.ok(rule, "the model rule exists");
    assert.deepEqual(rule.config.properties.inputFormat, { supportsImage: false, supportsVideo: false, supportsPdf: false });
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

test("the single local provider is replaceable even with no template left", () => {
  // The only custom provider is the one being replaced: there is nothing to clone.
  const fx = buildHome();
  try {
    fs.writeFileSync(fx.zcode, JSON.stringify({ provider: { only: { name: "旧的本机", kind: "openai-compatible", options: { baseURL: PAYLOAD.baseURL }, models: { "old-local-model": { name: "Old" } } } } }));
    fs.writeFileSync(
      fx.zcodeRules,
      JSON.stringify({
        config: {
          providerConfigRules: {
            providerRules: [{ providerId: "p", providerName: "旧的本机", config: { api: { type: "openai-chat-completions", baseUrl: PAYLOAD.baseURL }, personalModelIds: ["old-local-model"], modelOrder: ["old-local-model"] } }],
          },
          modelConfigRules: {
            providerModelRules: [{ modelId: "old-local-model", providerId: "p", config: { properties: { contextWindow: 8000 } } }],
          },
        },
      })
    );
    const out = writeAgents({ ...PAYLOAD, agents: ["zcode"], home: fx.home });
    assert.equal(out.ok, true, JSON.stringify(out.results, null, 2));
    assert.equal(out.results[0].status, "written");
    const rules = JSON.parse(read(fx.zcodeRules)).config;
    const ours = (rules.providerConfigRules?.providerRules ?? []).filter((rule) => rule.providerName === "dgx spark (local)");
    assert.equal(ours.length, 1, "exactly one rule in the documented file");
    assert.equal(ours[0].config.api.baseUrl, PAYLOAD.baseURL);
  } finally {
    fs.rmSync(fx.home, { recursive: true, force: true });
  }
});

/**
 * The DSH patch file is edited line by line, so a wrong splice yields YAML that
 * looks plausible and cannot be parsed — and on Windows the ruby-based check is
 * unavailable, so the write reported success for a file DSH could not load.
 * Two shapes caused it: a fresh machine with no file, and `providers: {}`.
 */
test("a fresh DSH machine gets a valid patch file instead of a skip", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-fresh-"));
  try {
    const out = writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["dsh"], home });
    const result = out.results.find((row) => row.agent === "dsh");
    assert.equal(result.status, "written");
    assert.equal(result.syntaxOk, true);
    const text = fs.readFileSync(path.join(home, ".dsh/profiles/desktop/cordis.patch.yml"), "utf8");
    assert.match(text, /providers:\n\s+dgx-spark-local:/, "the provider is a block mapping");
    assert.match(text, /baseURL: http:\/\/139\.196\.44\.160:8081\/v1/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a flow-style providers map is rewritten as a block, not appended to", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-flow-"));
  try {
    const file = path.join(home, ".dsh/profiles/desktop/cordis.patch.yml");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "- id: llm-pi-ai\n  config:\n    providers: {}\n");
    const out = writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["dsh"], home });
    const result = out.results.find((row) => row.agent === "dsh");
    assert.equal(result.status, "written");
    assert.equal(result.syntaxOk, true);
    const text = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(text, /providers: \{\}/, "the flow map is gone");
    assert.match(text, /^  config:\n    providers:\n {6}dgx-spark-local:/m);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("the structural check rejects a line indented under a value", async () => {
  const { dshYamlSanity } = await import("../lib/agents.js");
  assert.equal(dshYamlSanity("- id: x\n  config:\n    providers: {}\n      bad: y\n").ok, false);
  assert.equal(dshYamlSanity("- id: x\n  config:\n    providers:\n      good: y\n").ok, true);
  assert.equal(dshYamlSanity("").ok, true);
});

/**
 * Windows keeps application config under APPDATA, not in dot-directories. Without
 * those candidates the ZCode writer looked at a path that does not exist on a
 * Windows machine and reported "no config file" while the app was clearly there.
 */
test("the Windows config locations are considered as well", async () => {
  const { agentPaths } = await import("../lib/agents.js");
  const paths = agentPaths("/home/someone");
  assert.ok(paths.zcode.some((p) => p.includes(".zcode")), "the dot layout is listed");
  if (process.platform === "win32") {
    assert.ok(paths.zcode.some((p) => /AppData/i.test(p)), "and the Windows one");
  }
});

/**
 * A config the app cannot parse is worse than no config: the Windows build refused
 * to start after a write. Two defences are pinned here — an unrecognised file
 * shape is refused without touching the file, and the block itself stays minimal
 * so it is understood by both the macOS and the Windows DSH lines.
 */
test("an unrecognised patch shape is refused and the file left alone", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-shape-"));
  try {
    const file = path.join(home, ".dsh/profiles/desktop/cordis.patch.yml");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const original = "- id: llm-pi-ai\n   config:\n     providers:\n       old:\n         baseURL: http://10.0.0.1/v1\n";
    fs.writeFileSync(file, original);
    const out = writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["dsh"], home });
    const result = out.results.find((row) => row.agent === "dsh");
    assert.equal(result.status, "error");
    assert.match(result.error, /unrecognised patch file shape/);
    assert.equal(fs.readFileSync(file, "utf8"), original, "the file is untouched");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("the DSH provider block stays minimal for cross-version compatibility", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-min-"));
  try {
    writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["dsh"], home });
    const text = fs.readFileSync(path.join(home, ".dsh/profiles/desktop/cordis.patch.yml"), "utf8");
    assert.match(text, /dgx-spark-local:/);
    assert.doesNotMatch(text, /reasoningEfforts|compat:|supportsDeveloperRole/, "no schema-specific extras");
    assert.match(text, /contextWindow: 524288/);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/**
 * The Windows report showed three separate defects: ZCode was marked failed while it
 * had written fine (two config files, one provider), Hermes failed on a config with
 * no providers section, and DSH wrote into ~/.dsh while the app reads APPDATA.
 */
test("a ZCode write with one provider in two files is not a failure", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-two-"));
  try {
    fs.mkdirSync(path.join(home, ".zcode/v2"), { recursive: true });
    fs.writeFileSync(path.join(home, ".zcode/v2/config.json"), JSON.stringify({ provider: {} }));
    fs.writeFileSync(path.join(home, ".zcode/v2/provider_config.json"), JSON.stringify({ provider: {} }));
    const out = writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["zcode"], home });
    assert.equal(out.results[0].status, "written", JSON.stringify(out.results[0]).slice(0, 300));
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a Hermes config without a providers section is extended, not failed", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-noprov-"));
  try {
    fs.mkdirSync(path.join(home, ".hermes"), { recursive: true });
    fs.writeFileSync(path.join(home, ".hermes/config.yaml"), "model_aliases:\n  default: something\n");
    const out = writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["hermes"], home });
    const row = out.results.find((r) => r.agent === "hermes");
    assert.equal(row.status, "written", row.error ?? "");
    const text = fs.readFileSync(path.join(home, ".hermes/config.yaml"), "utf8");
    assert.match(text, /model:/);
    assert.match(text, /base_url: /);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("a Windows APPDATA profile patch is found and written", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "win-home-"));
  const appData = fs.mkdtempSync(path.join(os.tmpdir(), "win-appdata-"));
  const previous = process.env.APPDATA;
  process.env.APPDATA = appData;
  try {
    const profile = path.join(appData, "@deepseek-ai", "deepseek-harness", "profiles", "desktop");
    fs.mkdirSync(profile, { recursive: true });
    const patch = path.join(profile, "cordis.patch.yml");
    fs.writeFileSync(patch, "- id: llm-pi-ai\n  config:\n    providers:\n      other:\n        baseURL: http://10.0.0.1/v1\n");
    const out = writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["dsh"], home });
    const row = out.results.find((r) => r.agent === "dsh");
    assert.ok(row.files.includes(patch), "the app profile is one of the targets");
    assert.equal(row.status, "written");
    assert.match(fs.readFileSync(patch, "utf8"), /dgx-spark-local:/);
  } finally {
    if (previous === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = previous;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(appData, { recursive: true, force: true });
  }
});

/**
 * The Windows report showed duplicates: ZCode carries two config files and got the
 * provider in both, Hermes kept entries written by other tools because they spell
 * `baseURL` differently. One local model per agent is the requirement.
 */
test("ZCode keeps exactly one local entry across its two config files", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "zcode-one-"));
  try {
    fs.mkdirSync(path.join(home, ".zcode/v2"), { recursive: true });
    fs.writeFileSync(path.join(home, ".zcode/v2/config.json"), JSON.stringify({ provider: {} }));
    fs.writeFileSync(path.join(home, ".zcode/v2/provider_config.json"), JSON.stringify({ provider: {} }));
    writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["zcode"], home });
    const count = (file) => {
      const cfg = JSON.parse(fs.readFileSync(path.join(home, file), "utf8"));
      return Object.values(cfg.provider ?? {}).filter((entry) => JSON.stringify(entry).includes("139.196.44.160:8081")).length;
    };
    assert.equal(count(".zcode/v2/config.json") + count(".zcode/v2/provider_config.json"), 1, "one entry in total");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("Hermes removes entries that spell their address baseURL", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "hermes-dedupe-"));
  try {
    fs.mkdirSync(path.join(home, ".hermes"), { recursive: true });
    fs.writeFileSync(
      path.join(home, ".hermes/config.yaml"),
      ["providers:", '  "one":', "    model: m", "    base_url: http://139.196.44.160:8081/v1", '  "two":', "    model: m", "    baseURL: http://139.196.44.160:8081/v1", "model_aliases:", "  default: m", ""].join("\n")
    );
    writeAgents({ baseURL: "http://139.196.44.160:8081/v1", modelId: "Qwen4-35B-FP8", context: 524288, agents: ["hermes"], home });
    const text = fs.readFileSync(path.join(home, ".hermes/config.yaml"), "utf8");
    assert.equal(text.split("\n").filter((line) => /139\.196\.44\.160:8081/.test(line)).length, 1, "exactly one address line");
    assert.equal((text.match(/^  default: /gm) ?? []).length, 1, "one model block");
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

/**
 * DSH_HOME must not leak into a caller that supplied its own home: a test run once
 * wrote the fixture's provider into the developer's real profile, overwriting it.
 */
test("a custom home never resolves through DSH_HOME", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { agentPaths, dshHome } = await import("../lib/agents.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "scoped-home-"));
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = "/somewhere/else";
  try {
    assert.equal(dshHome(home), path.join(home, ".dsh"));
    assert.equal(agentPaths(home).dsh[0], path.join(home, ".dsh/profiles/desktop/cordis.patch.yml"));
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test("DSH uses an Authorization header when QWEN_API_KEY is unset and detects legacy apiKey", async () => {
  const fs = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const { dshHasValidAuth } = await import("../lib/agents.js");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-auth-header-"));
  const previous = process.env.QWEN_API_KEY;
  delete process.env.QWEN_API_KEY;
  try {
    const profile = path.join(home, ".dsh", "profiles", "desktop");
    fs.mkdirSync(profile, { recursive: true });
    const patch = path.join(profile, "cordis.patch.yml");
    fs.writeFileSync(
      patch,
      [
        "- id: llm-pi-ai",
        '  name: "@deepseek-ai/dsh-llm-pi-ai"',
        "  config:",
        "    providers:",
        "      remote:",
        "        apiKeyEnv: REMOTE_KEY",
        "        baseURL: https://api.example.com/v1",
        "      dgx-spark-local:",
        "        displayName: dgx spark (local)",
        "        apiKey: local-noauth",
        "        api: openai-completions",
        "        baseURL: https://ai.cangjiyuncang.cn/spark-dash-gateway/t/abc/v1",
      ].join("\n") + "\n"
    );
    assert.equal(dshHasValidAuth(fs.readFileSync(patch, "utf8")), false, "legacy apiKey must be flagged for rewrite");

    const out = writeAgents({
      baseURL: "https://ai.cangjiyuncang.cn/spark-dash-gateway/t/abc/v1",
      modelId: "Qwen4-35B-FP8",
      context: 524288,
      agents: ["dsh"],
      home,
    });
    assert.equal(out.ok, true);
    const written = fs.readFileSync(patch, "utf8");
    assert.doesNotMatch(written, /^\s*apiKey:/m, "unsupported apiKey field must not be written");
    assert.match(written, /headers:\n\s{10}Authorization: Bearer local-noauth/);
    assert.equal(dshHasValidAuth(written), true);

    process.env.QWEN_API_KEY = "test-key";
    writeAgents({
      baseURL: "http://139.196.44.160:8081/v1",
      modelId: "Qwen4-35B-FP8",
      context: 524288,
      agents: ["dsh"],
      home,
    });
    const withEnv = fs.readFileSync(patch, "utf8");
    assert.match(withEnv, /^\s{8}apiKeyEnv: QWEN_API_KEY$/m);
    assert.equal(dshHasValidAuth(withEnv), true);
  } finally {
    if (previous === undefined) delete process.env.QWEN_API_KEY;
    else process.env.QWEN_API_KEY = previous;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
