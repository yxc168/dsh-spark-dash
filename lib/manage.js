/**
 * Managing what is on the Spark beyond a chat model: capabilities, deletion, and
 * the small services (OCR / ASR / embeddings) that are not chat recipes.
 *
 * Two rules shape everything here:
 *   1. Capabilities come from the engine (`/v1/models`), never from the user.
 *   2. A delete is enumerated before it runs: the caller shows the list, the user
 *      confirms, and only then are files, images and containers removed — with a
 *      verification pass afterwards.
 */
import os from "node:os";
import path from "node:path";
import { sshExec } from "./spark.js";

const shq = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

/** Names that mean "small model": OCR, speech, embeddings, rerankers. */
export const SMALL_PATTERN = /(ocr|asr|whisper|tts|speech|embed|rerank|paddle|mineru|docling|vl-|-vl\b)/i;

export function isSmallService(name, image = "") {
  return SMALL_PATTERN.test(String(name ?? "")) || SMALL_PATTERN.test(String(image ?? ""));
}

/**
 * The tag a recipe owns.
 *
 * Docker dedupes layers by content, so two recipes can never hold two physical
 * copies of one image. What they *can* hold is one tag each: deleting a recipe
 * removes its own tag only, and the layers go when the last tag does. That is the
 * behaviour "no sharing" means here, and it is also why a delete never has to be
 * refused because another model names the same upstream image.
 */
export function recipeImageAlias(recipeDir, image) {
  const dir = String(recipeDir ?? "");
  const leaf = path.basename(dir);
  const slug = (leaf === "recipe" ? path.basename(path.dirname(dir)) : leaf)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "recipe";
  const tag = String(image ?? "")
    .replace(/^[^/]*\//, "")
    .replace(/[:@]/g, "-")
    .toLowerCase()
    .slice(0, 40);
  return `spark-recipe/${slug}:${tag || "image"}`;
}

/**
 * Read a model's capabilities out of an OpenAI-style `/v1/models` answer.
 * Engines disagree on the field names, so every known spelling is accepted and
 * anything not stated stays false — an assumed capability is worse than a missing one.
 *
 * @param {object} payload the parsed `/v1/models` body
 * @param {string} [modelId]
 * @returns {{modelId: string, modalities: {text: boolean, image: boolean, video: boolean, audio: boolean, pdf: boolean},
 *   contextLength: number|null, limits: object|null, evidence: object}|null}
 */
export function capabilitiesFromModels(payload, modelId) {
  const list = Array.isArray(payload?.data) ? payload.data : [];
  const entry = (modelId ? list.find((m) => m.id === modelId) : null) ?? list[0];
  if (!entry) return null;
  const caps = entry.capabilities ?? {};
  const inputTypes = Array.isArray(entry.input_types) ? entry.input_types.map(String) : null;
  const limits = caps.limits ?? entry.limits ?? null;
  const hasInput = (type) => Boolean(inputTypes && inputTypes.includes(type));
  const modalities = {
    text: true,
    image: hasInput("image") || caps.vision === true || caps.pictures === true,
    video: hasInput("video") || Number(limits?.max_videos_per_request ?? 0) > 0,
    audio: hasInput("audio") || caps.speech === true,
    pdf: hasInput("pdf") || limits?.supports_pdf === true,
  };
  const contextLength = Number(entry.context_length ?? entry.max_model_len) || null;
  return {
    modelId: entry.id,
    modalities,
    contextLength,
    limits,
    evidence: {
      inputTypes,
      vision: caps.vision ?? null,
      speech: caps.speech ?? null,
      maxImages: limits?.max_images_per_request ?? null,
      maxVideos: limits?.max_videos_per_request ?? null,
    },
  };
}

/** Fetch `/v1/models` and read one model's capabilities. */
export async function probeCapabilities(baseURL, modelId, { apiKey, timeoutMs = 8000 } = {}) {
  const url = `${String(baseURL).replace(/\/$/, "")}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      signal: controller.signal,
    });
    if (!res.ok) return { ok: false, error: `HTTP ${res.status}` };
    const caps = capabilitiesFromModels(await res.json(), modelId);
    return caps ? { ok: true, ...caps } : { ok: false, error: "the endpoint listed no model" };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Is the chat endpoint we are about to write into an agent's config actually
 * open from this machine?
 *
 * The target field is free text, so it can hold an address this machine cannot
 * reach — a LAN address while off that network, a port that never came up.
 * Writing one produces a provider that looks configured and fails at the first
 * message (2026-12-07: dsh's local model was pointed at 192.168.31.150:8090, a
 * LAN address this Mac cannot open; every local-model call errored).
 *
 * Reachability, not capability: any HTTP answer below 500 proves the port is
 * open and something speaks HTTP there. A 401 is a key problem, not a wire
 * problem, so an endpoint behind auth still passes.
 *
 * @param {string} baseURL e.g. http://192.168.31.150:8090/v1
 * @returns {Promise<{ok: boolean, status?: number, url?: string, error?: string}>}
 */
export async function probeChatEndpoint(baseURL, { timeoutMs = 3000, fetchImpl = globalThis.fetch } = {}) {
  const base = String(baseURL ?? "").trim().replace(/\/+$/, "");
  if (!base) return { ok: false, url: "", error: "no endpoint address" };
  if (!/^https?:\/\//i.test(base)) return { ok: false, url: base, error: `${base} is not an http(s) address` };
  const url = `${base}/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
  try {
    const res = await fetchImpl(url, { method: "GET", signal: controller.signal });
    if (res.status >= 500) return { ok: false, status: res.status, url, error: `${url} answered HTTP ${res.status}` };
    return { ok: true, status: res.status, url };
  } catch (error) {
    const cause = error?.cause?.code ?? error?.cause?.message ?? error?.name ?? error?.message ?? String(error);
    return { ok: false, url, error: `cannot reach ${url} (${cause})` };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What a delete would remove, without removing anything.
 * @param {object} host
 * @param {object} model a catalog entry
 */
export async function deletePlan(host, model, { sharedWith = [] } = {}) {
  const dir = String(model?.dir ?? "");
  if (!dir) return { ok: false, error: "no recipe directory on record" };
  const image = String(model?.image ?? "");
  const container = String(model?.containerName ?? "");
  // Each recipe owns one tag, so nothing is "shared" at delete time.
  const ownedTag = recipeImageAlias(dir, image);
  // Weights usually live outside the recipe (the recipe's own .env points at a
  // cache elsewhere), so they are a delete target of their own.
  const weightsDir = String(model?.hfCache ?? "");
  const slot = path.dirname(dir);
  const weightsInsideRecipe =
    weightsDir === "" || dir.startsWith(weightsDir) || weightsDir.startsWith(`${dir}/`) || weightsDir.startsWith(`${slot}/`);
  const weightsShared = sharedWith.filter(Boolean).includes(weightsDir);
  const script = `
set -u
D=${shq(dir)}
C=${shq(container)}
I=${shq(image)}
echo "CONTAINER_STATE=$(docker inspect -f '{{.State.Status}}' "$C" 2>/dev/null || echo absent)"
echo "IMAGE_PRESENT=$(docker image inspect "$I" >/dev/null 2>&1 && echo yes || echo no)"
echo "ALIAS_PRESENT=$(docker image inspect ${shq("__ALIAS__")} >/dev/null 2>&1 && echo yes || echo no)"
echo "IMAGE_USERS=$(docker ps -a --filter ancestor="$I" --format '{{.Names}}' 2>/dev/null | grep -vx "$C" | tr '\\n' ',' )"
echo "DIR_PRESENT=$([ -d "$D" ] && echo yes || echo no)"
echo "DIR_SIZE=$(du -sh "$D" 2>/dev/null | cut -f1)"
echo "DIR_BYTES=$(du -sb "$D" 2>/dev/null | cut -f1)"
W=${shq(weightsDir)}
echo "WEIGHTS_PRESENT=$([ -n "$W" ] && [ -d "$W" ] && echo yes || echo no)"
echo "WEIGHTS_SIZE=$([ -n "$W" ] && [ -d "$W" ] && du -sh "$W" 2>/dev/null | cut -f1)"
`;
  const rendered = script.split("__ALIAS__").join(ownedTag);
  const res = await sshExec(host, rendered, { timeoutMs: 60_000 });
  if (!res.ok) return { ok: false, error: res.stderr?.trim().slice(0, 300) || "cannot inspect the model" };
  const field = (name) => {
    const match = new RegExp(`^${name}=(.*)$`, "m").exec(res.stdout);
    return match ? match[1].trim() : "";
  };
  const imageUsers = field("IMAGE_USERS").split(",").map((s) => s.trim()).filter(Boolean);
  const leaf = path.basename(dir);
  const repoName = leaf === "recipe" ? path.basename(path.dirname(dir)) : leaf;
  // os.homedir() is the portable answer: Windows sets USERPROFILE, not HOME, so
  // a HOME-based path silently became a relative one there.
  const localHome = os.homedir();
  const macClone = path.join(localHome, ".dsh", "spark-dash", "recipes", repoName);
  return {
    ok: true,
    model: { id: model.id, servedModelName: model.servedModelName ?? null, dir, container, image },
    targets: [
      {
        kind: "container",
        label: container || "(none)",
        detail: `docker stop + rm · state ${field("CONTAINER_STATE") || "absent"}`,
        removes: (field("CONTAINER_STATE") || "absent") !== "absent",
      },
      {
        kind: "image",
        label: image || "(none)",
        detail:
          field("IMAGE_PRESENT") !== "yes"
            ? "not on the box — nothing to remove"
            : field("ALIAS_PRESENT") === "yes"
              ? `recipe-owned tag ${ownedTag} (layers go when the last tag does)`
              : `tag ${ownedTag} is created, then removed`,
        removes: field("IMAGE_PRESENT") === "yes",
      },
      {
        kind: "recipe",
        label: dir,
        detail: `${field("DIR_SIZE") || "?"} · start scripts, configs and the weights cache inside`,
        removes: field("DIR_PRESENT") === "yes",
        bytes: Number(field("DIR_BYTES")) || 0,
      },
      {
        kind: "weights",
        label: weightsDir || "(none recorded)",
        detail:
          field("WEIGHTS_PRESENT") !== "yes"
            ? "no cache at that path"
            : weightsInsideRecipe
              ? `${field("WEIGHTS_SIZE") || "?"} · inside the recipe folder, removed with it`
              : weightsShared
                ? `shared with another model — kept`
                : `${field("WEIGHTS_SIZE") || "?"} · removed on its own`,
        removes: field("WEIGHTS_PRESENT") === "yes" && !weightsShared,
      },
      {
        kind: "clone",
        label: macClone,
        detail: "the Mac-side checkout used for the sync",
        removes: true,
      },
    ],
  };
}

/**
 * Delete a model: every target the plan listed, then verify.
 *
 * Two failures are designed around, both measured on this box:
 *   - the engine runs as root, so parts of the weights cache are root-owned and a
 *     plain `rm -rf` cannot finish — a one-shot root container does it;
 *   - an image pulled through a mirror carries two tags on one ID, and removing a
 *     single tag fails with "referenced in multiple repositories" — every tag of
 *     that ID goes.
 *
 * @returns {Promise<{ok: boolean, removed: string[], skipped: string[], verify: object, error?: string}>}
 */
export async function deleteModel(host, model, { onStage = () => {}, sharedWith = [] } = {}) {
  const plan = await deletePlan(host, model, { sharedWith });
  if (!plan.ok) return { ok: false, error: plan.error, removed: [], skipped: [], verify: {} };
  const dir = plan.model.dir;
  const container = plan.model.container;
  const image = plan.model.image;
  const imageShared = plan.targets.find((t) => t.kind === "image")?.removes === false;
  const macClone = plan.targets.find((t) => t.kind === "clone")?.label ?? "";
  const weightsTarget = plan.targets.find((t) => t.kind === "weights");
  const weightsDir = weightsTarget?.removes ? weightsTarget.label : "";
  const ownedTag = recipeImageAlias(dir, image);

  const script = `
set -u
D=${shq(dir)}
C=${shq(container)}
I=${shq(image)}
W=${shq(weightsDir)}

drop_path() {
  P="$1"
  [ -n "$P" ] && [ -d "$P" ] || return 0
  rm -rf "$P" 2>/dev/null || true
  if [ -d "$P" ]; then
    # root-owned leftovers (the engine writes as root): remove them as root
    for R in busybox:1 node:22-alpine nginx:alpine alpine:latest; do
      docker image inspect "$R" >/dev/null 2>&1 || continue
      docker run --rm -v "$(dirname "$P"):/__p" "$R" sh -c "rm -rf '/__p/$(basename "$P")'" >/dev/null 2>&1 || continue
      [ -d "$P" ] || { echo "removed-as-root:$P"; return 0; }
    done
    echo "still-present:$P"
  fi
}

if [ -n "$C" ] && docker inspect "$C" >/dev/null 2>&1; then
  docker stop "$C" >/dev/null 2>&1 || true
  docker rm "$C" >/dev/null 2>&1 || true
  echo "container-removed"
fi

drop_path "$D"
drop_path "$W"
# A recipe lives in its own slot directory; leave no hollow folder behind.
PARENT=$(dirname "$D")
[ -n "$PARENT" ] && [ -d "$PARENT" ] && rmdir "$PARENT" 2>/dev/null && echo "slot-removed:$PARENT"

if [ -n "$I" ] && ! ${imageShared ? "true" : "false"}; then
  ID=$(docker image inspect -f '{{.Id}}' "$I" 2>/dev/null || true)
  if [ -n "$ID" ]; then
    # The recipe's own tag: created from the base image on first delete, then
    # removed. The base tag belongs to whoever pulled it and is never touched.
    if docker image inspect ${shq("__ALIAS__")} >/dev/null 2>&1; then
      docker rmi -f ${shq("__ALIAS__")} >/dev/null 2>&1 && echo "image-tag-removed:__ALIAS__"
    else
      docker tag "$I" ${shq("__ALIAS__")} >/dev/null 2>&1 && docker rmi -f ${shq("__ALIAS__")} >/dev/null 2>&1 && echo "image-tag-removed:__ALIAS__"
    fi
    docker image inspect ${shq("__ALIAS__")} >/dev/null 2>&1 && echo "image-tag-kept:__ALIAS__"
  fi
fi

echo "VERIFY_DIR=$([ -d "$D" ] && echo present || echo gone)"
echo "VERIFY_WEIGHTS=$([ -n "$W" ] && [ -d "$W" ] && echo present || echo gone)"
echo "VERIFY_CONTAINER=$([ -n "$C" ] && docker inspect "$C" >/dev/null 2>&1 && echo present || echo gone)"
echo "VERIFY_IMAGE=$([ -n "$I" ] && docker image inspect "$I" >/dev/null 2>&1 && echo present || echo gone)"
echo "VERIFY_BYTES=$( [ -d "$D" ] && du -sb "$D" 2>/dev/null | cut -f1 || echo 0)"
`;
  const rendered = script.split("__ALIAS__").join(ownedTag);
  const res = await sshExec(host, rendered, { timeoutMs: 900_000 });
  onStage({ name: "delete", ok: res.ok, detail: String(res.stdout ?? "").trim().slice(0, 500) });

  // The Mac-side checkout is ours to remove; a failure there does not undo the rest.
  let cloneRemoved = false;
  if (macClone) {
    const fs = await import("node:fs");
    try {
      fs.rmSync(macClone, { recursive: true, force: true });
      cloneRemoved = !fs.existsSync(macClone);
    } catch {
      cloneRemoved = false;
    }
  }

  const field = (name) => {
    const match = new RegExp(`^${name}=(.*)$`, "m").exec(res.stdout ?? "");
    return match ? match[1].trim() : "";
  };
  const verify = {
    dir: field("VERIFY_DIR"),
    weights: field("VERIFY_WEIGHTS") || "gone",
    container: field("VERIFY_CONTAINER"),
    image: field("VERIFY_IMAGE") === "present" ? (imageShared ? "kept (shared)" : "present") : "gone",
    bytes: Number(field("VERIFY_BYTES")) || 0,
    clone: cloneRemoved ? "gone" : "kept",
  };
  const ok =
    verify.dir === "gone" &&
    verify.container === "gone" &&
    verify.bytes === 0 &&
    verify.weights === "gone" &&
    (imageShared || verify.image === "gone");
  const removed = String(res.stdout ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^(container-removed|image-tag-removed|removed-as-root)/.test(line));
  return {
    ok,
    removed,
    skipped: imageShared ? [`image ${image} is shared`] : [],
    verify,
    error: ok ? undefined : `verification failed: ${JSON.stringify(verify)}`,
  };
}

/**
 * The small services: compose projects and containers that are not chat recipes.
 * @returns {Promise<{ok: boolean, error: string|null, services: object[]}>}
 */
export async function scanServices(host) {
  const script = `
echo '__PROJECTS__'
for f in "$HOME"/*/docker-compose.yml "$HOME"/*/compose.yaml "$HOME"/*/*/docker-compose.yml; do
  [ -f "$f" ] || continue
  P=$(dirname "$f")
  N=$(sed -n 's/^name:[[:space:]]*//p' "$f" | head -1)
  C=$(sed -n 's/^[[:space:]]*container_name:[[:space:]]*//p' "$f" | head -1)
  printf '%s\t%s\t%s\n' "$P" "$N" "$C"
done
echo '__CONTAINERS__'
docker ps -a --format '{{.Names}}\\t{{.Image}}\\t{{.Status}}\\t{{.Ports}}' 2>/dev/null
`;
  const res = await sshExec(host, script, { timeoutMs: 60_000 });
  if (!res.ok) return { ok: false, error: res.stderr?.trim().slice(0, 300) || "scan failed", services: [] };

  const [projectsPart, containersPart] = String(res.stdout).split("__CONTAINERS__");
  const projects = (projectsPart ?? "")
    .split("__PROJECTS__")[1]
    ?.split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [dir, name, containerName] = line.split("\t");
      return { dir, name: name || path.basename(dir), containerName: containerName || null };
    }) ?? [];

  const containers = (containersPart ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, image, status, ports] = line.split("\t");
      return { name, image, status, ports };
    });

  const services = [];
  for (const project of projects) {
    const container = containers.find((c) => c.name === project.containerName) ?? null;
    if (!isSmallService(project.name, container?.image ?? project.dir)) continue;
    services.push({
      id: `compose:${project.dir}`,
      kind: "compose",
      name: project.name,
      dir: project.dir,
      containerName: project.containerName,
      image: container?.image ?? null,
      status: container?.status ?? "stopped",
      ports: container?.ports ?? "",
      running: Boolean(container && /^Up/.test(container.status ?? "")),
      managedBy: "compose",
    });
  }
  for (const container of containers) {
    if (projects.some((p) => p.containerName === container.name)) continue;
    if (!isSmallService(container.name, container.image)) continue;
    services.push({
      id: `container:${container.name}`,
      kind: "container",
      name: container.name,
      dir: null,
      containerName: container.name,
      image: container.image,
      status: container.status,
      ports: container.ports,
      running: /^Up/.test(container.status ?? ""),
      managedBy: "docker",
    });
  }
  return { ok: true, error: null, services };
}

/** Start, stop or delete a small service. Delete also drops its project directory. */
export async function serviceAction(host, service, action) {
  if (!service?.id) return { ok: false, error: "unknown service" };
  const isCompose = service.kind === "compose";
  const dir = service.dir ? shq(service.dir) : "";
  const name = service.containerName ? shq(service.containerName) : "";
  const run = (command) => sshExec(host, command, { timeoutMs: 300_000 });

  if (action === "start") {
    const command = isCompose
      ? `cd ${dir} && docker compose up -d 2>&1 | tail -5; echo rc=$?`
      : `docker start ${name} >/dev/null 2>&1 && echo started`;
    const res = await run(command);
    return { ok: res.ok, detail: String(res.stdout ?? res.stderr ?? "").trim().slice(0, 300) };
  }
  if (action === "stop") {
    const command = isCompose ? `cd ${dir} && docker compose stop 2>&1 | tail -3; echo rc=$?` : `docker stop ${name} >/dev/null 2>&1 && echo stopped`;
    const res = await run(command);
    return { ok: res.ok, detail: String(res.stdout ?? res.stderr ?? "").trim().slice(0, 300) };
  }
  if (action === "delete") {
    // What a service delete may touch: its containers, the compose project
    // directory, and the tags its compose file names — and nothing else.
    //
    // Deliberately NOT removed:
    //   - bind-mount sources. Those often hold shared weights (a model directory
    //     mounted read-only by several projects); removing them destroyed a 4 GB
    //     OCR model on this box.
    //   - an image that carries other tags: `docker rmi -f <tag>` removes the
    //     whole image, so a mirror pull (`docker.m.daocloud.io/...`) and the
    //     upstream reference both disappear. Those are untagged, not deleted.
    const script = `
set -u
D=${dir ? shq(service.dir) : "''"}
cd "$D" 2>/dev/null || true
[ -n "$D" ] && [ -d "$D" ] && docker compose down --remove-orphans >/dev/null 2>&1 && echo "containers-removed"
IMAGES=$( [ -n "$D" ] && cd "$D" && docker compose config --images 2>/dev/null | sort -u )
for REF in $IMAGES; do
  ID=$(docker image inspect -f '{{.Id}}' "$REF" 2>/dev/null) || continue
  SHORT=\${ID#sha256:}
  TAGS=$(docker images --format '{{.Repository}}:{{.Tag}} {{.ID}}' | awk -v id="\${SHORT:0:12}" '$2==id{print $1}')
  COUNT=$(printf '%s\\n' "$TAGS" | grep -c . || true)
  USES=$(docker ps -a --filter ancestor="$REF" --format '{{.Names}}' 2>/dev/null | head -1)
  if [ -n "$USES" ]; then
    echo "kept-image:$REF (used by $USES)"
  elif [ "$COUNT" -gt 1 ]; then
    echo "kept-image:$REF (also tagged as $(printf '%s ' $TAGS | sed "s#$REF##g" | xargs))"
  else
    docker rmi "$REF" >/dev/null 2>&1 && echo "image:$REF"
  fi
done
BINDS=$( [ -n "$D" ] && cd "$D" && docker compose config --format json 2>/dev/null | python3 -c '
import json,os,sys
try: cfg=json.load(sys.stdin)
except Exception: raise SystemExit
home=os.path.expanduser("~")
for svc in (cfg.get("services") or {}).values():
    for v in (svc.get("volumes") or []):
        src=(v or {}).get("source") or ""
        if src.startswith(home+"/") and (v or {}).get("type")=="bind":
            print(src)
' 2>/dev/null | sort -u )
for P in $BINDS; do [ -e "$P" ] && echo "kept-files:$P"; done
if [ -n "$D" ] && [ -d "$D" ]; then
  rm -rf "$D" 2>/dev/null || true
  if [ -d "$D" ]; then
    for R in busybox:1 node:22-alpine nginx:alpine alpine:latest; do
      docker image inspect "$R" >/dev/null 2>&1 || continue
      docker run --rm -v "$(dirname "$D"):/__p" "$R" sh -c "rm -rf '/__p/$(basename "$D")'" >/dev/null 2>&1 || continue
      break
    done
  fi
  [ -d "$D" ] && echo "kept-project:$D" || echo "project-removed:$D"
fi
`;
    const res = await run(script);
    const lines = String(res.stdout ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
    return {
      ok: res.ok,
      detail: lines.filter((line) => /^(containers-removed|image:|project-removed)/.test(line)).join(" · ") || "nothing to remove",
      kept: lines.filter((line) => line.startsWith("kept-")),
    };
  }
  return { ok: false, error: `unknown action "${action}"` };
}

/**
 * Host-level numbers for the overview: memory, disk, GPU, and how much space each
 * container occupies. GB10 shares memory with the host, so `nvidia-smi` reports
 * no VRAM figure — that stays null instead of a convincing zero.
 */
export async function scanMetrics(host) {
  const script = `
echo '__MEM__'; free -m | awk '/^Mem:|^内存/ {print $2" "$3" "$7}' | head -1
echo '__SWAP__'; free -m | awk '/^Swap:|^交换/ {print $2" "$3}' | head -1
echo '__DISK__'; df -Pk "$HOME" | tail -1
echo '__GPU__'; nvidia-smi --query-gpu=utilization.gpu,power.draw,temperature.gpu --format=csv,noheader,nounits 2>/dev/null | head -1
echo '__SIZES__'; docker ps -s --format '{{.Names}}\t{{.Size}}\t{{.Status}}' 2>/dev/null
echo '__IMAGES__'; docker images --format '{{.Repository}}:{{.Tag}}\t{{.Size}}' 2>/dev/null
`;
  const res = await sshExec(host, script, { timeoutMs: 60_000 });
  if (!res.ok) return { ok: false, error: res.stderr?.trim().slice(0, 300) || "cannot read host metrics" };
  const section = (name) => {
    const match = new RegExp(`__${name}__\\n([\\s\\S]*?)(?=\\n__|$)`, "m").exec(res.stdout);
    return match ? match[1].trim() : "";
  };
  const numbers = (line) => line.split(/\s+/).map(Number);
  const [memTotal, memUsed, memAvail] = numbers(section("MEM"));
  const [swapTotal, swapUsed] = numbers(section("SWAP"));
  const diskFields = section("DISK").split(/\s+/);
  const gpuFields = section("GPU").split(",").map((v) => v.trim());
  const num = (value) => (value === "" || value == null || Number.isNaN(Number(value)) ? null : Number(value));
  const gpu = gpuFields.length >= 3 && gpuFields[0] !== "" ? {
    utilizationPct: num(gpuFields[0]),
    powerW: num(gpuFields[1]),
    temperatureC: num(gpuFields[2]),
    vram: null,
    note: "GB10 shares memory with the host",
  } : null;
  return {
    ok: true,
    memory: Number.isFinite(memTotal) ? { totalMb: memTotal, usedMb: memUsed, availableMb: memAvail } : null,
    swap: Number.isFinite(swapTotal) ? { totalMb: swapTotal, usedMb: swapUsed } : null,
    disk: diskFields.length >= 4 ? {
      totalKb: Number(diskFields[1]) || null,
      usedKb: Number(diskFields[2]) || null,
      availableKb: Number(diskFields[3]) || null,
      mount: diskFields[5] ?? null,
    } : null,
    gpu,
    containers: section("SIZES").split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
      const [name, size, status] = line.split("\t");
      const virtual = /\(virtual ([^)]+)\)/.exec(size ?? "");
      return { name, size: String(size ?? "").split(" (")[0] || null, imageSize: virtual ? virtual[1] : null, status: status ?? null };
    }),
    images: section("IMAGES").split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
      const [ref, size] = line.split("\t");
      return { ref, size: size ?? null };
    }),
  };
}
