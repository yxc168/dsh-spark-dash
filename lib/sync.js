import { localExec, sshExec } from "./spark.js";
import { shq } from "./shell.js";

/**
 * Paths a sync must never delete on the Spark, even with `--delete`: the weights
 * cache, the hand-managed `.env`, and runtime droppings.
 */
export const RSRYNC_KEEP_ON_SPARK = Object.freeze([
  ".git",
  ".DS_Store",
  ".env",
  ".cache",
  "*.log",
  ".state",
  ".spark-recipe.json",
  ".build",
]);

/** GitHub mirrors tried only after a direct clone fails. */

/** Push the checkout to the Spark through rsync (same host it will run on). */
export async function rsyncRecipe({ host, localDir, remoteDir, timeoutMs = 600_000 }) {
  const target = `${host.user}@${host.host}:${remoteDir.replace(/\/$/, "")}/`;
  const sshCmd = ["ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new"];
  if (host.port) sshCmd.push("-p", String(host.port));
  if (host.keyPath) sshCmd.push("-i", host.keyPath);
  // `--delete` keeps the remote copy equal to the checkout, so anything the Spark
  // owns must be excluded: without `.cache` a re-sync would delete tens of GB of
  // weights, and without `.env` it would wipe the hand-managed port/context pins.
  const KEEP_ON_SPARK = RSRYNC_KEEP_ON_SPARK;
  const args = [
    "-a",
    "--delete",
    ...KEEP_ON_SPARK.flatMap((pattern) => ["--exclude", pattern]),
    "-e",
    sshCmd.join(" "),
    `${localDir.replace(/\/$/, "")}/`,
    target,
  ];
  const mk = await sshExec(host, `mkdir -p ${shq(remoteDir)}`);
  if (!mk.ok) return { ok: false, log: mk.stderr || "cannot create the remote directory" };
  const res = await localExec("rsync", args, { timeoutMs });
  return { ok: res.ok, log: (res.stdout + res.stderr).slice(-800) };
}

/**
 * Poll the engine on the Spark until /v1/models answers 200.
 *
 * `containerName` turns a twenty-minute wait into a fast, honest failure: a
 * recipe that dies in its own preflight (weights missing, bad image, port taken)
 * never creates the container, so after two quiet ticks we stop instead of
 * waiting for an engine that was never launched.
 */
/** GET /v1/models → the first served model id, or null. */

/**
 * Give a recipe its own weights home: `<deployRoot>/<slug>/weights`, written into
 * the recipe's `.env` as `HF_CACHE`.
 *
 * One recipe, one folder: the weights sit next to the recipe instead of inside a
 * shared `~/.cache`, so deleting the recipe deletes exactly its own tree, and the
 * recipe checkout stays a pure git copy that a sync may prune.
 */
export async function ensureWeightsHome(host, { recipeDir, weightsDir }) {
  const script = `
D=${shq(recipeDir)}
W=${shq(weightsDir)}
mkdir -p "$W" || exit 1
cd "$D" || exit 1
if [ ! -f ./.env ] && [ -f ./.env.example ]; then cp ./.env.example ./.env; fi
touch ./.env
if grep -q '^HF_CACHE=' ./.env 2>/dev/null; then
  sed -i "s#^HF_CACHE=.*#HF_CACHE=$W#" ./.env
else
  printf 'HF_CACHE=%s\\n' "$W" >> ./.env
fi
grep -q '^HF_HUB_OFFLINE=' ./.env 2>/dev/null || printf 'HF_HUB_OFFLINE=1\\n' >> ./.env
grep -E '^(HF_CACHE|HF_HUB_OFFLINE)=' ./.env | tr '\\n' ' '
`;
  const res = await sshExec(host, script, { timeoutMs: 120_000 });
  return { ok: res.ok, weightsDir, detail: String(res.stdout ?? res.stderr ?? "").trim().slice(0, 200) };
}

/**
 * Seed a recipe's weights cache from a cache that already holds the same model.
 *
 * One recipe, one folder: the copy lands in this recipe's own `HF_CACHE`, so
 * deleting the recipe deletes exactly its own tree. The copy is a hardlink copy
 * when the filesystem allows it (instant, no extra space, and unlinking one side
 * leaves the other intact), falling back to a real byte copy.
 *
 * @param {object} host
 * @param {{recipeDir: string, repos: string[]}} input
 */

/**
 * Seed a recipe's weights cache from a cache that already holds the same model.
 *
 * One recipe, one folder: the copy lands in this recipe's own `HF_CACHE`, so
 * deleting the recipe deletes exactly its own tree. The copy is a hardlink copy
 * when the filesystem allows it (instant, no extra space, and unlinking one side
 * leaves the other intact), falling back to a real byte copy.
 *
 * @param {object} host
 * @param {{recipeDir: string, repos: string[]}} input
 */
export async function seedWeights(host, { recipeDir, repos }) {
  const list = [...new Set((repos ?? []).map((r) => String(r ?? "").trim()).filter((r) => /^[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(r)))];
  if (list.length === 0) return { ok: true, seeded: [], present: [], missing: [], detail: "no model repo to seed" };
  const script = `
D=${shq(recipeDir)}
(
  cd "$D" 2>/dev/null || exit 0
  set -a
  [ -f ./.env ] && . ./.env >/dev/null 2>&1
  [ -f ./scripts/config.sh ] && . ./scripts/config.sh >/dev/null 2>&1
  set +a
  HK="\${HF_CACHE:-$HOME/.cache/huggingface}"
  mkdir -p "$HK/hub" 2>/dev/null
  for REPO in ${list.map((r) => shq(r)).join(" ")}; do
    NAME=models--$(printf '%s' "$REPO" | sed 's#/#--#g')
    if [ -e "$HK/hub/$NAME" ]; then echo "PRESENT\t$REPO"; continue; fi
    SRC=""
    for C in "$HOME"/.cache/huggingface/hub "$HOME"/recipes/*/.cache/huggingface/hub "$HOME"/spark-deploy/*/recipe/.cache/huggingface/hub; do
      if [ -e "$C/$NAME" ]; then SRC="$C/$NAME"; break; fi
    done
    if [ -z "$SRC" ]; then echo "MISSING\t$REPO"; continue; fi
    cp -al "$SRC" "$HK/hub/$NAME" 2>/dev/null || cp -a "$SRC" "$HK/hub/$NAME" 2>/dev/null
    if [ -e "$HK/hub/$NAME" ]; then echo "SEEDED\t$REPO\t$SRC"; else echo "FAILED\t$REPO"; fi
  done
)
`;
  const res = await sshExec(host, script, { timeoutMs: 1_800_000 });
  const rows = String(res.stdout ?? "").split("\n").map((line) => line.trim()).filter(Boolean);
  const pick = (tag) => rows.filter((line) => line.startsWith(tag + "\t")).map((line) => line.split("\t"));
  const seeded = pick("SEEDED").map(([, repo, from]) => ({ repo, from }));
  const present = pick("PRESENT").map(([, repo]) => repo);
  const missing = pick("MISSING").map(([, repo]) => repo);
  const detail = [
    seeded.length ? `${seeded.length} seeded from an existing cache` : null,
    present.length ? `${present.length} already in place` : null,
    missing.length ? `${missing.length} not on the box (the recipe will download)` : null,
  ].filter(Boolean).join(" · ") || "nothing to do";
  return { ok: res.ok, seeded, present, missing, detail };
}

/**
 * The whole pipeline.
 * @returns {Promise<object>} stages + the endpoint to use afterwards
 */
