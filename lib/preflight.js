import { sshExec } from "./spark.js";
import { shq } from "./shell.js";
import { loadDeployProfile, preflightVerdict } from "./deployProfile.js";

/**
 * Poll the engine on the Spark until /v1/models answers 200.
 *
 * `containerName` turns a twenty-minute wait into a fast, honest failure: a
 * recipe that dies in its own preflight (weights missing, bad image, port taken)
 * never creates the container, so after two quiet ticks we stop instead of
 * waiting for an engine that was never launched.
 */
/** GET /v1/models → the first served model id, or null. */
export async function readServedModel(host, port) {
  const res = await sshExec(host, `curl -fsS -m 8 http://127.0.0.1:${port}/v1/models 2>/dev/null`, { timeoutMs: 20_000 });
  if (!res.ok) return null;
  try {
    return JSON.parse(String(res.stdout ?? "")).data?.[0]?.id ?? null;
  } catch {
    return null;
  }
}

/**
 * Facts the deploy gate needs (REQ-036): memory headroom, the port's current
 * occupant, disk, image presence and the biggest memory holders. Read-only.
 */

/**
 * Facts the deploy gate needs (REQ-036): memory headroom, the port's current
 * occupant, disk, image presence and the biggest memory holders. Read-only.
 */
export async function readPreflight({ host, plan = {} }) {
  const port = Number(plan.port) || 8888;
  const image = plan.image ? shq(plan.image) : "''";
  const script = `
P=${port}
IMG=${image}
MEM=$(awk '/^MemAvailable:/{printf "%.1f", $2/1048576}' /proc/meminfo 2>/dev/null)
DISK=$(df -Pk "$HOME" 2>/dev/null | awk 'NR==2{printf "%.1f", $4/1048576}')
IMG_PRESENT=0
[ -n "$IMG" ] && docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null | grep -Fx "$IMG" >/dev/null && IMG_PRESENT=1
PORT_USED=0
ss -ltn 2>/dev/null | grep -q ":$P " && PORT_USED=1
SERVED=""
if [ "$PORT_USED" = "1" ]; then
  SERVED=$(curl -fsS -m 5 "http://127.0.0.1:$P/v1/models" 2>/dev/null | sed -n 's/.*"id": *"\\([^"]*\\)".*/\\1/p' | head -1)
fi
HOLDERS=$(docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' 2>/dev/null | head -3 | tr '\n' '|')
printf 'MEM_GIB=%s\nDISK_FREE_GIB=%s\nIMAGE_PRESENT=%s\nPORT=%s\nPORT_USED=%s\nSERVED=%s\nHOLDERS=%s\n' "$MEM" "$DISK" "$IMG_PRESENT" "$P" "$PORT_USED" "$SERVED" "$HOLDERS"
`;
  const res = await sshExec(host, script, { timeoutMs: 60_000 });
  const kv = {};
  for (const line of String(res.stdout ?? "").split("\n")) {
    const idx = line.indexOf("=");
    if (idx > 0) kv[line.slice(0, idx)] = line.slice(idx + 1);
  }
  return {
    ok: res.ok,
    error: res.ok ? null : String(res.stderr ?? "").trim().slice(0, 300) || "ssh failed",
    memory: {
      availableGiB: Number(kv.MEM_GIB),
      holders: String(kv.HOLDERS ?? "").split("|").map((value) => value.trim()).filter(Boolean),
    },
    disk: { freeGiB: Number(kv.DISK_FREE_GIB) },
    image: { name: plan.image ?? null, present: kv.IMAGE_PRESENT === "1" },
    port: { number: Number(kv.PORT) || port, used: kv.PORT_USED === "1", servedModel: kv.SERVED || null },
  };
}

/** preflight facts + the preset verdict, in one call the panel and an LLM both use. */

/** preflight facts + the preset verdict, in one call the panel and an LLM both use. */
export async function preflightDeploy({ host, plan = {}, profile = loadDeployProfile(), stopFirst = false }) {
  const facts = await readPreflight({ host, plan });
  if (!facts.ok) {
    return { ok: false, blockers: [`preflight 读取失败：${facts.error}`], warnings: [], detail: `preflight 读取失败：${facts.error}`, facts };
  }
  // Who is serving this port right now? The catalog knows each recipe's
  // container name, including host-network containers whose `docker ps` port
  // column is empty.
  let stopper = null;
  if (facts.port.used) {
    try {
      const { scanModels } = await import("./catalog.js");
      const scan = await scanModels(host);
      const match = (scan.models ?? []).find(
        (model) => Number(model.port) === Number(facts.port.number) && model.running && model.containerName
      );
      if (match) stopper = { container: match.containerName, model: match.servedModelName || match.containerName };
    } catch {
      stopper = null;
    }
  }
  const verdict = preflightVerdict({ plan, ...facts, profile, stopper, stopFirst });
  const holders = facts.memory.holders.length ? `（占用：${facts.memory.holders.join("、")}）` : "";
  const stopping = stopFirst && stopper ? ` · 将先停掉「${stopper.model}」` : "";
  const detail = verdict.ok
    ? `可部署 · 内存 ${Number(facts.memory.availableGiB || 0).toFixed(1)} GiB / 需 ${verdict.requiredGiB} GiB${holders} · 端口 ${facts.port.number} ${facts.port.used ? `被「${facts.port.servedModel || "未知引擎"}」占用` : "空闲"}${stopping}${verdict.warnings.length ? ` · 注意：${verdict.warnings.join("；")}` : ""}`
    : verdict.blockers.join("；");
  return { ...verdict, facts, stopper, detail };
}

/**
 * Stop whatever serves the port so a bigger recipe can take the memory and the
 * port. Only called after the owner confirmed "stop the old one, deploy the new".
 */

/**
 * Stop whatever serves the port so a bigger recipe can take the memory and the
 * port. Only called after the owner confirmed "stop the old one, deploy the new".
 */
export async function stopPortHolder({ host, port, stopper = null }) {
  const parts = [];
  if (stopper?.container) {
    parts.push(
      `docker stop ${shq(stopper.container)} >/dev/null 2>&1; docker rm ${shq(stopper.container)} >/dev/null 2>&1; echo stopped ${shq(stopper.container)}`
    );
  }
  if (port) {
    parts.push(
      `for C in $(docker ps --format '{{.Names}}\t{{.Ports}}' 2>/dev/null | awk -F'\t' 'index($2, ":${port}->")>0 {print $1}'); do docker stop "$C" >/dev/null 2>&1; echo "evicted $C"; done`
    );
  }
  if (parts.length === 0) return { ok: false, detail: "no engine identified on the port" };
  const res = await sshExec(host, parts.join("; "), { timeoutMs: 90_000 });
  return { ok: res.ok, detail: String(res.stdout ?? res.stderr ?? "").trim().slice(0, 300) || "stopped" };
}

/** Wait until stopping the old engine actually frees the memory the recipe needs. */

/** Wait until stopping the old engine actually frees the memory the recipe needs. */
export async function waitForMemory(host, requiredGiB, { timeoutMs = 180_000, intervalMs = 5_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    const res = await sshExec(host, "awk '/^MemAvailable:/{printf \"%.1f\", $2/1048576}' /proc/meminfo", { timeoutMs: 15_000 });
    last = Number(String(res.stdout ?? "").trim());
    if (Number.isFinite(last) && last >= Number(requiredGiB)) return { ok: true, availableGiB: last };
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return { ok: false, availableGiB: last, error: `停掉旧引擎后内存仍只有 ${last ?? "?"} GiB，需 ${requiredGiB} GiB` };
}

/**
 * Wait for the engine this recipe started -- not merely for *an* engine on the
 * port. A 200 from the previous engine (REQ-035) used to count as success.
 */
