/**
 * The overview dashboard.
 *
 * sparkDash already aggregates the numbers that matter — live decode rate, GPU
 * temperature, power draw, unified memory with its OOM risk, storage, slots and
 * queue depth — and it does so on the Spark itself. Rather than re-deriving those
 * numbers, this module asks sparkDash for its own snapshot over SSH (the service
 * binds loopback, and its token never leaves the box), and falls back to reading
 * the engine counters directly when sparkDash is not running.
 *
 * Everything is normalised to one shape, and every value that cannot be read is
 * null rather than a convincing zero.
 */
import { scanMetrics } from "./manage.js";
import { sshExec } from "./spark.js";

const SPARKDASH_PORT = 5555;

/** sparkDash reports storage in MB; keep the unit we are given and say so. */
const mbToGb = (mb) => (Number.isFinite(mb) ? Math.round((mb / 1024) * 10) / 10 : null);

/**
 * Map sparkDash's `/api/sparks/<id>/metrics` payload to the dashboard shape.
 * Pure: the fixture in the tests is a captured real answer.
 */
export function mapSparkdashMetrics(payload, energy = null) {
  const m = payload?.metrics ?? {};
  const gpu = m.gpu ?? {};
  const cpu = m.cpu ?? {};
  const unified = m.unifiedMemory ?? m.ram ?? {};
  const llm = Array.isArray(m.llm) ? m.llm.find((entry) => entry?.available) ?? m.llm[0] ?? null : null;
  const storage = Array.isArray(m.storage) ? m.storage : [];
  const iface = (m.network?.interfaces ?? []).find((i) => i?.name === m.network?.primaryInterface) ?? (m.network?.interfaces ?? [])[0] ?? null;
  return {
    source: "sparkdash",
    at: Date.now(),
    online: payload?.online !== false,
    hardware: {
      device: payload?.hardware?.device ?? null,
      cpuModel: payload?.hardware?.cpuModel ?? null,
      cores: payload?.hardware?.cpuCores ?? null,
      gpuChip: payload?.hardware?.gpuChip ?? null,
      uptimeSeconds: Number(payload?.uptime) || null,
    },
    gpu: {
      usagePct: num(gpu.usage),
      temperatureC: num(gpu.temperature),
      powerW: num(gpu.power?.draw),
      systemPowerW: num(gpu.power?.systemDraw),
      powerLimitW: num(gpu.power?.limit),
      throttle: gpu.throttle?.active === true ? gpu.throttle?.reason ?? "throttled" : null,
    },
    cpu: { usagePct: num(cpu.usage), temperatureC: num(cpu.temperature), drawW: num(cpu.draw) },
    memory: {
      usedMb: num(unified.used),
      totalMb: num(unified.total),
      availableMb: num(unified.available),
      percentage: num(unified.percentage),
      oomRisk: unified.oomRisk ?? null,
    },
    storage: storage.map((entry) => ({
      label: entry?.label ?? null,
      usedGb: mbToGb(num(entry?.used)),
      totalGb: mbToGb(num(entry?.total)),
      percentage: num(entry?.percentage),
    })),
    network: iface ? { name: iface.name ?? null, rxSpeed: num(iface.rxSpeed), txSpeed: num(iface.txSpeed) } : null,
    energy: energy
      ? {
          watts30s: num(energy.currentWatts30s),
          kwh24h: num(energy.energy24hKwh),
          kwh31d: num(energy.energy31dKwh),
          whPerOutputToken24h: num(energy.whPerOutputToken24h),
          outputTokens24h: num(energy.outputTokens24h),
          estimated: energy.estimated === true,
        }
      : null,
    llm: llm
      ? {
          modelId: llm.modelId ?? null,
          engineVersion: llm.engineVersion ?? null,
          contextLength: num(llm.contextLength),
          generationTps: num(llm.generationTps),
          perStreamTps: num(llm.perStreamTps),
          prefillTps: num(llm.prefillTps),
          slotsActive: num(llm.slotsActive),
          slotsTotal: num(llm.slotsTotal),
          requestsRunning: num(llm.requestsRunning),
          requestsWaiting: num(llm.requestsWaiting),
          totalOutputTokens: num(llm.totalOutputTokens),
          totalPromptTokens: num(llm.totalPromptTokens),
          ttftSeconds: num(llm.ttftSeconds),
          ttftP95Seconds: num(llm.ttftP95Seconds),
          decodeActive: llm.decodeActive === true,
        }
      : null,
  };
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Ask sparkDash for its snapshot, over SSH.
 *
 * The service binds 127.0.0.1 on the Spark, so the request runs there. When no
 * token is configured it is read from the container's own environment inside the
 * same command — it is never printed, and only the metrics JSON comes back.
 */
export async function fetchSparkdash(host, { token = "", port = SPARKDASH_PORT } = {}) {
  const provided = String(token ?? "").trim();
  const script = `
T=${provided ? shq(provided) : "$(docker inspect sparkDash --format '{{range .Config.Env}}{{println .}}{{end}}' 2>/dev/null | sed -n 's/^SPARKDASH_TOKEN=//p' | head -1)"}
[ -n "$T" ] || { echo '{"error":"no token"}'; exit 0; }
ID=$(curl -s -m 8 -H "Authorization: Bearer $T" http://127.0.0.1:${port}/api/sparks | python3 -c 'import sys,json;d=json.load(sys.stdin);print((d.get("sparks") or [{}])[0].get("id",""))' 2>/dev/null)
[ -n "$ID" ] || { echo '{"error":"no spark id"}'; exit 0; }
echo '__METRICS__'
curl -s -m 10 -H "Authorization: Bearer $T" "http://127.0.0.1:${port}/api/sparks/$ID/metrics"
echo
echo '__ENERGY__'
curl -s -m 8 -H "Authorization: Bearer $T" "http://127.0.0.1:${port}/api/fleet-energy"
`;
  const res = await sshExec(host, script, { timeoutMs: 60_000 });
  const raw = String(res.stdout ?? "");
  if (!raw.trim()) return { ok: false, error: res.stderr?.trim().slice(0, 200) || "sparkDash did not answer" };
  const parts = raw.split(/__METRICS__|__ENERGY__/);
  const parse = (text) => {
    try {
      return JSON.parse(String(text ?? "").trim());
    } catch {
      return null;
    }
  };
  const payload = parse(parts[1]);
  const energy = parse(parts[2]);
  if (!payload) return { ok: false, error: payload === null && energy === null ? "sparkDash answered with something that is not JSON" : "sparkDash returned no metrics" };
  if (payload.error) return { ok: false, error: `sparkDash: ${payload.error}` };
  return { ok: true, payload, energy };
}

const shq = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

/**
 * Fallback when sparkDash is not running: the host numbers plus the engine's own
 * counters, sampled twice to turn a monotonic total into a live rate.
 */
export async function dashFromHost(host) {
  const hostMetrics = await scanMetrics(host);
  const sample = `
read_tokens() {
  curl -s -m 4 http://127.0.0.1:8888/metrics 2>/dev/null | awk -F' ' '/^tensorfold:generation_tokens_total/ {g=$2} /^tensorfold:prompt_tokens_total/ {p=$2} /^tensorfold:requests_running/ {r=$2} /^tensorfold:generation_tokens_running/ {a=$2} END {print (g?g:0), (p?p:0), (r?r:0), (a?a:0)}'
}
read_tokens
sleep 1.5
read_tokens
curl -s -m 4 http://127.0.0.1:8888/v1/models 2>/dev/null | python3 -c 'import sys,json;
try:
  d=json.load(sys.stdin); m=(d.get("data") or [{}])[0]; print(m.get("id",""), m.get("context_length") or m.get("max_model_len") or "")
except Exception: print("")'
`;
  const res = await sshExec(host, sample, { timeoutMs: 45_000 });
  const lines = String(res.stdout ?? "").trim().split("\n").map((line) => line.trim()).filter(Boolean);
  const first = (lines[0] ?? "").split(/\s+/).map(Number);
  const second = (lines[1] ?? "").split(/\s+/).map(Number);
  const [modelId, context] = (lines[2] ?? "").split(" ");
  const deltaTokens = Number.isFinite(first[0]) && Number.isFinite(second[0]) ? Math.max(0, second[0] - first[0]) : null;
  const generationTps = deltaTokens == null ? null : Math.round((deltaTokens / 1.5) * 10) / 10;
  const storage = hostMetrics.disk
    ? [{ label: hostMetrics.disk.mount ?? "/", usedGb: mbToGb((hostMetrics.disk.usedKb ?? 0) / 1024), totalGb: mbToGb((hostMetrics.disk.totalKb ?? 0) / 1024), percentage: hostMetrics.disk.totalKb ? Math.round((hostMetrics.disk.usedKb / hostMetrics.disk.totalKb) * 100) : null }]
    : [];
  return {
    source: "host",
    at: Date.now(),
    online: Boolean(hostMetrics.ok),
    hardware: null,
    gpu: {
      usagePct: hostMetrics.gpu?.utilizationPct ?? null,
      temperatureC: hostMetrics.gpu?.temperatureC ?? null,
      powerW: hostMetrics.gpu?.powerW ?? null,
      systemPowerW: null,
      powerLimitW: null,
      throttle: null,
    },
    cpu: { usagePct: null, temperatureC: null, drawW: null },
    memory: hostMetrics.memory
      ? {
          usedMb: hostMetrics.memory.usedMb,
          totalMb: hostMetrics.memory.totalMb,
          availableMb: hostMetrics.memory.availableMb,
          percentage: hostMetrics.memory.totalMb ? Math.round((hostMetrics.memory.usedMb / hostMetrics.memory.totalMb) * 100) : null,
          oomRisk: null,
        }
      : null,
    storage,
    network: null,
    energy: null,
    llm: {
      modelId: modelId || null,
      engineVersion: null,
      contextLength: Number(context) || null,
      generationTps,
      perStreamTps: null,
      prefillTps: null,
      slotsActive: Number.isFinite(second[3]) ? second[3] : null,
      slotsTotal: null,
      requestsRunning: Number.isFinite(second[2]) ? second[2] : null,
      requestsWaiting: null,
      totalOutputTokens: Number.isFinite(second[0]) ? second[0] : null,
      totalPromptTokens: Number.isFinite(second[1]) ? second[1] : null,
      ttftSeconds: null,
      ttftP95Seconds: null,
      decodeActive: deltaTokens != null && deltaTokens > 0,
    },
    containers: hostMetrics.containers ?? [],
  };
}

/** Container sizes move slowly; a per-request du would make the 5s refresh expensive. */
let containerCache = { at: 0, value: [] };

/** sparkDash first, host counters second; the caller renders whichever answered. */
export async function getDashboard(host, cfg = {}) {
  const dash = await fetchSparkdash(host, { token: cfg.sparkdashToken, port: Number(cfg.sparkdashPort) || SPARKDASH_PORT });
  if (dash.ok) {
    const mapped = mapSparkdashMetrics(dash.payload, dash.energy);
    let containers = containerCache.value;
    if (Date.now() - containerCache.at > 30_000) {
      const hostMetrics = await scanMetrics(host);
      containers = hostMetrics.containers ?? [];
      containerCache = { at: Date.now(), value: containers };
    }
    return { ...mapped, containers, fallbackError: null };
  }
  const fallback = await dashFromHost(host);
  return { ...fallback, fallbackError: dash.error };
}
