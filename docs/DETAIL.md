# Spark dash — how it works

This plugin turns a DGX Spark into something you can drive from a conversation:
a model deployed from a GitHub recipe link, the local coding agents pointed at
it, and a 128K benchmark that tells you whether it was worth it.

It adds four tools and no background service. Nothing runs when you are not
using it.

## The four tools

### `spark_deploy` — recipe link to a running engine

1. **Clone on the Mac.** The Spark cannot reach GitHub on a typical home
   network, so the recipe is cloned here: direct first, through the configured
   proxy, then through GitHub mirrors (`gh-proxy.com`, `ghfast.top`,
   `ghproxy.net`). An existing checkout is pulled instead of re-cloned.
2. **Read the plan.** Recipes disagree on where they keep their defaults: an
   `.env.example`, a `scripts/config.sh` of `${VAR:-default}` lines with
   conditional branches, or nothing but `docker run` flags. The config script is
   *sourced* in a throwaway shell first — text matching reads the wrong branch of
   an `if CYBER=1` — then env files, then `start.sh` flags. A missing `.env` is
   created from `.env.example`.
3. **Sync.** `rsync -a --delete` (excluding `.git`) to
   `<deployRoot>/<slug>/recipe` on the Spark.
4. **Start.** `LC_ALL=C SKIP_PULL=1 HF_ENDPOINT=… nohup ./start.sh`, with its pid
   recorded, then poll `/v1/models`. If no container exists and that pid is gone,
   the recipe died in its own preflight and the wait ends in seconds; a recipe
   that is merely slow keeps waiting. On failure the recipe's own log tail is
   returned instead of a guess.
5. **Prove it.** One real chat completion; the tool only reports success when a
   token comes back.

`planOnly: true` runs steps 1–3 and stops: it reports the parsed plan and the
directory the recipe reached, so a deploy's size and port can be checked without
interrupting the engine that is already serving.

### `spark_write_agents` — the model, in your agents

One write, four files, one rule: exactly one entry for the Spark afterwards.

| Agent | File | Edit |
|---|---|---|
| DSH | `~/.dsh/profiles/desktop/cordis.patch.yml` | inserts the `dgx-spark-local` provider under `llm-pi-ai`, line-edited so comments survive |
| Hermes | `~/.hermes/config.yaml` | provider + `model_aliases` entry + `model.default/provider/base_url` + a reasoning override |
| ZCode | `~/.zcode/v2/config.json` and `provider_config.json` | both files, kept mirrored, provider cloned from an existing custom provider |
| MiMo Desktop | `~/.config/mimocode/mimocode.jsonc` | provider entry `dgx-spark-local`, JSONC comments dropped when rewritten (reported) |

Any provider whose `baseURL` points at a local machine (loopback, RFC1918, or
the frp relay) is removed first. Public providers are never touched. Each file
gets a `.bak-sparkdash-<timestamp>` copy, and the tool returns per agent:
status, how many local entries remain (must be 1), residue of the old model id
(must be 0), and whether the file still parses.

`mode: "remove"` reverses it and restores Hermes' fallback model. `dryRun: true`
reports `present` / `stale` / `absent` per agent and writes nothing.

### `spark_bench_128k` — what 128K context actually costs

Two passes, both streamed, both on a freshly generated 128K prompt:

- **prefill** — one prompt, measured to the first token; the rate is
  `prompt_tokens / time-to-first-token` using the server's own token count.
- **decode** — a second fresh prompt, then the reply; the rate excludes the
  first token, so it is generation speed rather than startup cost.

Fresh filler text on every pass is what makes the number meaningful: repeated
text would be served from the prefix cache and the model would look faster than
it is. `concurrency` runs 1–4 parallel streams; the reported decode rate is the
mean of their individual rates.

The tool reports the prompt size the server counted, not the size requested, so
a tokenizer that disagrees is visible in the result.

### `spark_status` — before and after

Engine containers, listening ports, which endpoint answers with which model id
and context length, and which of the four agents already carry a Spark provider.

## The management page

A ⚡ Spark button sits at the sidebar foot (icon only when the rail is narrow).
It opens a sheet with four tabs: **Overview** (hosts, engine containers, the
answering endpoint with its model, context and discovery path, and what each
agent points at), **Agents** (target URL/model/context, then preview, write or
roll back), **128K bench** (run it, read both rates plus the last runs) and
**Models** (what is already on the box: weights and image both present, with a
switch that stops the engine holding the port first) and **Deploy** (paste a
recipe link, check it without touching the running engine, or deploy with live
stage progress).

Three implementation facts worth keeping:

- The page's routes are `/spark-dash/api/…` because `/api/…` is the harness's
  own RPC surface and swallows unknown paths with 401.
- Web routes are registered through `ctx.inject(['webServer'], …)`, which keeps
  the plugin loadable in a profile that has no web server.
- The write form is seeded from the endpoint that actually answered. A LAN
  address is the tempting default and the wrong one whenever this Mac is away
  from home.
- Readiness is decided from the filesystem and `docker images`, never by running
  `start.sh`. A recipe that does not implement `DRY_RUN` treats it as "go", and a
  second engine on the same box competes for the memory the first one needs.

## One recipe, one folder

A recipe is one directory: `recipe/` (the git checkout a sync rewrites) and
`weights/` (its own HuggingFace cache). A deploy sets `HF_CACHE` in the recipe's
`.env` to that `weights/` path before starting, so weights never live in a shared
home cache and no recipe points at another's directory. Deleting the recipe
removes both halves and the empty slot directory.

The image gets a recipe-owned tag (`spark-recipe/<slug>:<image>`), and a delete
removes that tag only. Layers are deduped by Docker itself, so the tag — not a
second copy — is what gives each recipe its own delete.

Weights already on the box are copied into the new recipe's cache instead of being
downloaded again: hardlinked when possible (instant, no extra space, unlink-safe),
byte-copied otherwise.

## What it deliberately does not do

- It does not stop the engine that is already running. A Spark runs one engine
  at a time; stop it yourself before deploying a model that needs the port.
- It does not invent weights: it seeds the recipe's cache from an existing one when
  the model is already on the box, and otherwise leaves the download to the
  recipe's `start.sh` with the mirror environment set for it.
- It does not invent a benchmark rate for a request the server rejected, and it
  does not claim a syntax check it could not perform (no ruby → `unchecked`).
- It does not write a bench history database. Each call returns its own result.

## Security notes

- The plugin speaks to the Spark over the SSH alias you already configured, with
  `BatchMode=yes` (no password prompts, no interactive agents).
- Every agent config edit is preceded by a backup file next to the original.
- Only repository URLs of the form `https://github.com/<owner>/<repo>` are
  cloned, and only local-provider entries are removed from agent configs.
