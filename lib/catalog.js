/**
 * Which models on this Spark can be started right now.
 *
 * A model is "ready" when both halves are already on disk: the container image
 * the recipe names, and the weights cache it points at. Something that would
 * download 57 GB is listed as not-ready with the reason, not hidden.
 *
 * Detection never runs `start.sh`: a recipe that does not honour `DRY_RUN` would
 * start a second engine and eat the memory of the one already serving (measured
 * the hard way). The scan only *sources* the recipe's config files, which just
 * assign variables.
 */
import path from "node:path";
import { sshExec } from "./spark.js";
import { isSmallService } from "./manage.js";
import { waitForEngine } from "./deploy.js";

const shq = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

/**
 * One round trip: every recipe directory, its effective config (from `.env` and
 * `scripts/config.sh`, sourced, never executed), then images and running
 * containers.
 */
const SCAN_SCRIPT = `
for d in "$HOME"/spark-deploy/*/recipe "$HOME"/recipes/*; do
  [ -f "$d/start.sh" ] || continue
  (
    cd "$d" 2>/dev/null || exit 0
    set -a
    [ -f ./.env ] && . ./.env >/dev/null 2>&1
    [ -f ./scripts/config.sh ] && . ./scripts/config.sh >/dev/null 2>&1
    [ -f ./env.sh ] && . ./env.sh >/dev/null 2>&1
    set +a
    K=$(head -1 "$PWD/.sparkdash-kind" 2>/dev/null || true)
    HK="\${HF_CACHE:-}"
    MID="\${MODEL_ID:-}"
    if [ -z "$MID" ] && [ -n "\${MODEL_PATH:-}" ]; then
      MID=$(printf '%s' "$MODEL_PATH" | sed -n 's#.*models--\\([^/]*\\)/snapshots/.*#\\1#p')
    fi
    CN="\${CONTAINER_NAME:-}"
    if [ -z "$CN" ] && [ -f ./compose.yaml ]; then
      CN=$(sed -n 's/^[[:space:]]*container_name:[[:space:]]*//p' ./compose.yaml | head -1 | tr -d '\"')
    fi
    N=0
    [ -n "$HK" ] && N=$(ls -d "$HK"/hub/models--* 2>/dev/null | wc -l | tr -d ' ')
    SZ=""
    [ "$N" != "0" ] && SZ=$(du -sh "$HK"/hub 2>/dev/null | cut -f1)
    printf 'REC\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' \\
      "$PWD" "\${SERVED_NAME:-\${SERVED_MODEL_NAME:-}}" "\${PORT:-}" \\
      "\${CONTEXT:-\${MAX_MODEL_LEN:-}}" "$CN" "\${IMAGE:-\${VLLM_IMAGE:-}}" \\
      "$HK" "$MID" "$N" "$SZ" "$K"
  )
done
echo '__IMAGES__'
docker images --format '{{.Repository}}:{{.Tag}}' 2>/dev/null
echo '__RUNNING__'
docker ps --format '{{.Names}}\\t{{.Ports}}' 2>/dev/null
`;

/** An image reference counts as present when it, or its mirror alias, is local. */
export function imagePresent(image, images) {
  if (!image) return false;
  if (images.includes(image)) return true;
  const bare = image.replace(/^docker\.m\.daocloud\.io\//, "").replace(/^hub\.rat\.dev\//, "");
  return images.some((tag) => tag === bare || tag === `docker.m.daocloud.io/${bare}` || tag.endsWith(`/${bare}`));
}

/** Ports a `docker ps` PORT string publishes on the host. */
export function publishedPorts(ports) {
  const out = [];
  for (const chunk of String(ports ?? "").split(",")) {
    const match = /:(\d+)->/.exec(chunk) ?? /^(\d+)\/tcp$/.exec(chunk.trim());
    if (match) out.push(Number(match[1]));
  }
  return out;
}

/**
 * @param {object} host resolved SSH host
 * @returns {Promise<{ok: boolean, error: string|null, models: object[]}>}
 */
export async function scanModels(host) {
  if (!host?.host) return { ok: false, error: "no host", models: [] };
  const res = await sshExec(host, SCAN_SCRIPT, { timeoutMs: 120_000 });
  if (!res.ok) return { ok: false, error: res.stderr?.trim().slice(0, 300) || "scan failed", models: [] };
  return { ok: true, error: null, models: parseScan(res.stdout) };
}

/**
 * Turn the scan's tab-separated output into models. Pure, so the format is
 * pinned by a test rather than by a live Spark.
 * @param {string} text
 */
export function parseScan(text) {
  const [recordsPart, rest] = String(text ?? "").split("__IMAGES__");
  const [imagesPart, runningPart] = (rest ?? "").split("__RUNNING__");
  const images = (imagesPart ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const running = new Map();
  for (const line of (runningPart ?? "").split("\n")) {
    const [name, ports] = line.trim().split("\t");
    if (name) running.set(name, ports ?? "");
  }

  const models = [];
  for (const line of (recordsPart ?? "").split("\n")) {
    if (!line.startsWith("REC\t")) continue;
    const [, dir, served, port, context, container, image, hfCache, modelId, weightDirs, size, marker] = line.split("\t");
    const weightsPresent = Number(weightDirs) > 0;
    const hasImage = imagePresent(image, images);
    // Look at every name the recipe has, not just the container: a small model
    // often only says so in its served name.
    const kind =
      marker === "small" || marker === "llm"
        ? marker
        : isSmallService([container, served, image].filter(Boolean).join(" "), image)
          ? "small"
          : "llm";
    models.push({
      id: `${path.basename(path.dirname(dir))}:${container || served || "model"}`,
      kind,
      dir,
      servedModelName: served || null,
      port: Number(port) || null,
      contextLength: Number(context) || null,
      containerName: container || null,
      image: image || null,
      hfCache: hfCache || null,
      modelId: modelId || null,
      weightDirs: Number(weightDirs) || 0,
      weightsSize: size || null,
      imagePresent: hasImage,
      weightsPresent,
      running: container ? running.has(container) : false,
      ready: hasImage && weightsPresent,
      blocker: !hasImage
        ? `image not on the box: ${image || "unnamed"}`
        : !weightsPresent
          ? "weights are not cached on this Spark"
          : null,
    });
  }

  // Two directories can describe the same container (a recipe copied into
  // ~/spark-deploy). Keep one per container/port pair, preferring the managed one.
  const seen = new Map();
  const ordered = [...models].sort((a, b) => Number(b.dir.includes("/spark-deploy/")) - Number(a.dir.includes("/spark-deploy/")));
  for (const model of ordered) {
    const key = `${model.containerName || model.dir}|${model.port ?? ""}`;
    if (seen.has(key)) continue;
    seen.set(key, model);
  }
  return [...seen.values()];
}

/**
 * Start one of the scanned models: stop whatever holds its container name or its
 * port, then launch the recipe the same detached way a deploy does.
 *
 * @param {object} input {host, model, timeoutMs?}
 * @param {{onStage?: (stage: {name: string, ok: boolean, detail: string}) => void}} [hooks]
 */
export async function switchModel({ host, model, timeoutMs = 20 * 60_000 }, { onStage = () => {} } = {}) {
  if (!host?.host) return { ok: false, error: "no host" };
  if (!model?.dir) return { ok: false, error: "no recipe directory" };
  if (!model.ready) return { ok: false, error: model.blocker ?? "this model is not ready to start" };

  const stopTargets = [model.containerName].filter(Boolean);
  if (stopTargets.length > 0) {
    const stop = await sshExec(
      host,
      stopTargets.map((name) => `docker stop ${shq(name)} >/dev/null 2>&1 && docker rm ${shq(name)} >/dev/null 2>&1; echo stopped ${shq(name)}`).join("; "),
      { timeoutMs: 90_000 }
    );
    onStage({ name: "stop", ok: stop.ok, detail: String(stop.stdout ?? "").trim().slice(0, 200) });
  }
  // A container with another name can still hold the port; drop those too.
  if (model.port) {
    const holders = await sshExec(
      host,
      `for C in $(docker ps --format '{{.Names}}\\t{{.Ports}}' | awk -F'\\t' 'index($2, ":${model.port}->")>0 {print $1}'); do docker stop "$C" >/dev/null 2>&1 && docker rm "$C" >/dev/null 2>&1; echo "evicted $C"; done`,
      { timeoutMs: 90_000 }
    );
    onStage({ name: "port", ok: holders.ok, detail: String(holders.stdout ?? "").trim().slice(0, 200) || `port ${model.port} free` });
  }

  const launch = await sshExec(
    host,
    `cd ${shq(model.dir)} && LC_ALL=C HF_ENDPOINT=https://hf-mirror.com HF_HUB_DISABLE_XET=1 ` +
      `setsid nohup ./start.sh > start.log 2>&1 < /dev/null & echo $! > .start.pid; echo started`,
    { timeoutMs: 60_000 }
  );
  onStage({ name: "start", ok: launch.ok, detail: launch.ok ? `launched ${model.dir}` : launch.stderr });

  if (!launch.ok || !model.port) {
    return { ok: false, error: launch.stderr?.trim().slice(0, 300) || "launch failed" };
  }
  const ready = await waitForEngine({ host, port: model.port, containerName: model.containerName, recipeDir: model.dir, timeoutMs });
  onStage({ name: "ready", ok: ready.ok, detail: ready.ok ? `:${model.port} → 200` : `${ready.error}${ready.logTail ? ` | ${ready.logTail}` : ""}` });
  if (!ready.ok) return { ok: false, error: ready.error };
  return { ok: true, endpoint: { baseURL: `http://${host.host}:${model.port}/v1`, model: model.servedModelName ?? null, port: model.port } };
}
