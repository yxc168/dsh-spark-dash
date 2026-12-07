import assert from "node:assert/strict";
import { test } from "node:test";
import { mapSparkdashMetrics } from "../lib/dashboard.js";

/**
 * The dashboard mapping, against the real answer captured from this Spark's
 * sparkDash. The point of the mapping is that every important reading survives —
 * live decode rate, temperature, power, energy, memory with its OOM risk — and
 * that a reading the engine does not publish stays null instead of becoming 0.
 */

const METRICS = {
  online: true,
  uptime: 2171240,
  hardware: { device: "NVIDIA DGX Spark", cpuModel: "GB10", cpuCores: 20, gpuChip: "GB10" },
  metrics: {
    gpu: {
      temperature: 48,
      usage: 0,
      power: { draw: 11.91, limit: 120, systemDraw: 38 },
      vram: { used: 63974, total: 122541, percentage: 52, available: 48662 },
      throttle: { active: false, reason: "ok" },
    },
    cpu: { usage: 0, temperature: 50.8, draw: 5.4, tdp: 65 },
    ram: { used: 73897, total: 122541, percentage: 60 },
    unifiedMemory: { total: 122541, used: 73881, available: 48660, percentage: 60, oomRisk: "low" },
    storage: [{ device: "nvme0n1p2", label: "/", used: 657888, total: 3845092, available: 2991853, percentage: 18 }],
    network: { primaryInterface: "wlP9s9", interfaces: [{ name: "wlP9s9", rxSpeed: 1024, txSpeed: 2048, ip: "192.168.31.150" }] },
    llm: [
      {
        port: 8888,
        available: true,
        backend: "tensorfold",
        modelId: "Qwen4-35B-FP8",
        engineVersion: "1.3.8",
        contextLength: 524288,
        slotsActive: 0,
        slotsTotal: 16,
        generationTps: 0,
        perStreamTps: 140.45,
        prefillTps: 0,
        decodeActive: false,
        requestsRunning: 0,
        requestsWaiting: 0,
        totalOutputTokens: 121632,
        totalPromptTokens: 13044403,
        ttftSeconds: 3.946,
        ttftP95Seconds: 20.5,
      },
    ],
  },
};

const ENERGY = {
  estimated: true,
  currentWatts30s: 40.6304,
  energy24hKwh: 1.010944789403843,
  energy31dKwh: 11.104521443027748,
  whPerOutputToken24h: 0.0055620679775956,
  outputTokens24h: 181757,
};

test("the tile numbers survive the mapping", () => {
  const d = mapSparkdashMetrics(METRICS, ENERGY);
  assert.equal(d.source, "sparkdash");
  assert.equal(d.gpu.temperatureC, 48);
  assert.equal(d.gpu.powerW, 11.91);
  assert.equal(d.gpu.systemPowerW, 38);
  assert.equal(d.cpu.temperatureC, 50.8);
  assert.equal(d.memory.percentage, 60);
  assert.equal(d.memory.oomRisk, "low");
  assert.equal(d.storage[0].label, "/");
  assert.equal(d.storage[0].usedGb, 642.5);
  assert.equal(d.storage[0].totalGb, 3755);
  assert.equal(d.llm.modelId, "Qwen4-35B-FP8");
  assert.equal(d.llm.contextLength, 524288);
  assert.equal(d.llm.perStreamTps, 140.45);
  assert.equal(d.llm.slotsTotal, 16);
  assert.equal(d.llm.ttftP95Seconds, 20.5);
  assert.equal(d.energy.kwh24h, 1.010944789403843);
  assert.equal(d.energy.kwh31d, 11.104521443027748);
  assert.equal(d.energy.watts30s, 40.6304);
});

test("a reading the engine does not publish stays null, never zero", () => {
  const d = mapSparkdashMetrics({ online: true, metrics: { gpu: { temperature: 50 } } }, null);
  assert.equal(d.gpu.powerW, null);
  assert.equal(d.gpu.usagePct, null);
  assert.equal(d.memory.percentage, null);
  assert.equal(d.energy, null);
  assert.equal(d.storage.length, 0);
  assert.equal(d.llm, null);
});

test("a throttled GPU is reported with its reason", () => {
  const d = mapSparkdashMetrics(
    { online: true, metrics: { gpu: { temperature: 90, throttle: { active: true, reason: "thermal" } } } },
    null
  );
  assert.equal(d.gpu.throttle, "thermal");
});
