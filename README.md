# dsh-spark-dash

Manage a **NVIDIA DGX Spark** from inside **DeepSeek Harness**: deploy a model
from a GitHub recipe link, point the AI agents on your Mac at it, and benchmark
128K throughput — in a conversation, with no extra service to run.

## What it gives you

| Tool | What it does |
|---|---|
| `spark_deploy` | GitHub recipe link → clone on the Mac → sync to the Spark → run its `start.sh` → wait for `/v1/models` → one real completion. `planOnly: true` stops after the sync and reports the model, image, port and context a deploy would use |
| `spark_write_agents` | Writes the model's parameters into the local `dsh`, `zcode`, `hermes` and `mimo` configs, replacing the previous local entry, with a backup and a residue audit |
| `spark_bench_128k` | Prefill tokens/s (time to first token) and decode tokens/s, both from a fresh 128K-token prompt |
| `spark_status` | Containers on the Spark, which endpoint answers with which model id, and which agents are wired to it |
| `spark_models` | Every model **already on the box** (weights + image present, so nothing to download), with a `switchTo` that stops whatever holds the port and starts the chosen one |

## Install

From GitHub (deepseek-harness resolves `github:` specs):

```bash
dsh plugin add github:yxc168/dsh-spark-dash
```

Or in the app: **Plugins → Add plugin** → paste the repository URL, or point it
at a local checkout directory. The plugin needs the profile restarted once from
the Plugin Manager row; new tools appear in new sessions.

## Configure

Nothing is required — the defaults match this setup. To change them, edit the
plugin row in your profile's `cordis.patch.yml`:

```yaml
- id: spark-dash
  name: 'dsh-spark-dash'
  config:
    defaultHost: spark            # alias in ~/.dsh/dsh-ssh.json
    deployRoot: /home/yxc168/spark-deploy
    proxy: http://127.0.0.1:7897  # used only for the Mac-side git clone
    agents: [dsh, zcode, hermes, mimo]
    benchContextTokens: 131072
    llmPorts: [8888, 8090]
```

The Spark host itself comes from `~/.dsh/dsh-ssh.json` — the same file the rest
of your SSH tooling uses — so a Spark you already configured is visible here
without a second copy of the address or key.

## The management page

The sidebar footer gains a **⚡ Spark** button (icon only in the collapsed rail).
It opens a full sheet, all fed by the Host through the same functions the tools
use:

| Tab | What it does |
|---|---|
| **Overview** | a live dashboard — decode tokens/s, GPU utilisation and temperature, power draw, 24h/31d energy, unified memory with its OOM risk, disk, context, slots/queue, TTFT — read from sparkDash's own snapshot over SSH, falling back to the engine counters when sparkDash is not running; plus engine containers, the answering endpoint (and how it was found), and what each agent points at |
| **Models** | everything already on the box — weights and image present — with its port, context and size, which one is running, and a **Switch** button that stops the engine holding the port and starts the chosen one |
| **Agents** | one card per model; the running one is written into DSH, ZCode, Hermes and MiMo with one click, and one rollback undoes it |
| **128K bench** | run the measurement, see prefill / decode / TTFT with the prompt size the server counted, and the last runs |
| **Deploy** | paste a recipe link, **check only** (clone + sync, starts nothing) or deploy with live stage progress |
| **Company sites** | the two warehouse web apps (Three Squirrels Hefei / Changsha); a click opens the default browser |

Who sees what: the **owner's machine** (admin token) gets every tab. A **member**
gets Overview, Agents and Company sites — no model switching, no deploy, and the
account page lives behind the chip in the panel's own status bar rather than a
tab, because it is the panel's session, not the harness's.

### Accounts and per-user token use (0.19.0)

- **A member is usable the moment they sign in.** The host writes the running
  model into their DSH profile and makes it the default model, so they can type a
  message without a DeepSeek account. The Agents tab is a grid of model cards — the running one is written with a
  click, and the parameters behind it stay out of the way.
- **Registration is an approval request.** A colleague signs up with a username
  and password; the owner sees the request under *Accounts → Waiting for
  approval* and clicks **Approve**. No invite codes.
- **Tokens are counted per account.** A member's agents are pointed at a private
  path through the gateway — `https://ai.cangjiyuncang.cn/spark-dash-gateway/t/<token>/v1`.
  The gateway relays the call to the engine and folds the `usage` it returns into
  that account's totals, so *Overview → My tokens* and the admin account list show
  prompt / completion / requests per person. Traffic that bypasses the gateway
  (the owner's direct SSH path, a hand-written script) is counted by the engine's
  global metrics only.
- The gateway that serves this is `gateway/gateway.py` on the Spark
  (`spark-dash-gateway.service`, state in `~/.spark-dash-gateway/`). Its nginx
  mount must keep `proxy_buffering off` and a long read timeout, or streaming
  answers are cut.

The endpoint the page seeds into the write form is the one that actually
answered — writing a LAN address that this Mac cannot reach is the fastest way
to break all four agents at once, and that is exactly the mistake the form
prevents.

### Dev preview: see the member view

The owner's header carries a **Member view** toggle. It renders the panel with a
member's permissions (no Models/Services/Benchmark, member account page, member
overview) while every request still runs as the owner, so the numbers stay real.
The choice survives a reload; click **Exit preview** to return.

### Notes for maintainers

- Panel routes live under `/spark-dash/api/…`, **not** `/api/…`: that prefix
  belongs to the harness RPC connection and answers 401 to strangers.
- Register web routes through `ctx.inject(['webServer'], …)`; a bare
  `ctx.get('webServer')` is not guaranteed to resolve.
- Reinstalling a linked checkout does not re-import changed modules when the
  version is unchanged — bump `version` in `package.json` to force a reload.
- Model detection **never runs `start.sh`**: a recipe that ignores `DRY_RUN` will
  happily start a second engine and eat the memory of the one already serving
  (learned the hard way). The scan only sources the recipe's config files.

## Use it

```
把 https://github.com/MiaAI-Lab/Qwen4-35B-FP8-DGX-Spark 部署到 spark
→ spark_deploy   (clone, sync, start, wait, smoke)

把新模型写进我的 agent
→ spark_write_agents   (dsh / zcode / hermes / mimo, replace-style, backed up)

跑一下 128k 基准
→ spark_bench_128k     (prefill + decode at 131072 tokens)
```

## Getting it onto a colleague's Windows machine

See [docs/WINDOWS-INTEGRATION.md](docs/WINDOWS-INTEGRATION.md): a wrapper installer that
needs no DSH source build, or a source build with the plugin pre-installed.

## Distribution and updates (no GitHub on the client)

The colleagues' machines cannot reach GitHub, so neither the bundled installer nor
the in-app update goes through it. `node scripts/publish.mjs "notes"` packs the plugin **once**, hashes that exact
buffer, publishes every artifact from the same numbers, and verifies each one by
fetching it back through the public URL:

    https://ai.cangjiyuncang.cn/spark-dash-dist/packages/dsh-spark-dash-<version>.tgz
    https://ai.cangjiyuncang.cn/spark-dash-dist/latest.json

The script verifies the upload by fetching it back through the public URL and
comparing the sha256, so a silent upload failure is not mistaken for a release.

In the panel, **插件版本** checks that manifest and offers one click to install a
newer version: the tarball is hash-checked, the installed directory is swapped
with the old one kept as a rollback point, and DSH is never restarted
automatically — the panel says to restart once nothing is running.

Install into a profile without the channel (a normal profile, not the Electron
one): `dsh plugin --profile <name> add <local tgz path>`.

## One recipe, one folder

Every recipe owns one directory:

```
<deployRoot>/<slug>/
├── recipe/     the git checkout (what a sync rewrites)
└── weights/    its own HF cache (what a start reads)
```

A deploy writes `HF_CACHE=<deployRoot>/<slug>/weights` into the recipe's `.env`
before starting it, so the weights land beside the recipe instead of in a shared
`~/.cache`. Nothing points at another recipe's directory, a sync never prunes the
weights, and deleting the recipe deletes exactly its own tree — plus the empty
slot directory itself.

Weights are never downloaded twice: before a start, an existing cache holding the
same model is copied into this recipe's cache, hardlinked when the filesystem
allows (instant, no extra space, unlink-safe) and byte-copied otherwise.

Upstream images: a deploy tags the image as `spark-recipe/<slug>:<image>`, and a
delete removes *that tag only* — never another recipe's tag, never the upstream
tag. Docker dedupes image layers by content, so two recipes never hold two
physical copies; each holds its own tag, which is what makes a delete its own.

## How it stays honest

- **No invented numbers.** A benchmark that the server rejects is reported as an
  error, never as a fast rate. Missing measurements stay missing.
- **Replace, don't append.** After `spark_write_agents` each agent has exactly
  one Spark provider; a leftover entry fails the audit loudly.
- **Every edited file is backed up** as `<file>.bak-sparkdash-<timestamp>`.
- **Dry run first if you like:** `spark_write_agents` with `dryRun: true` reports
  `present` / `stale` / `absent` per agent without touching anything.
- **Undo:** `spark_write_agents` with `mode: "remove"` drops the entries again.

## Requirements and limits

- macOS on the Mac side (it uses `/usr/bin/ruby` for YAML validation when it is
  present; without ruby the syntax check is reported as `unchecked`, not `ok`).
- SSH key access to the Spark, no password prompt (`BatchMode=yes`).
- The recipe's own `start.sh` still owns weight and image downloads. This plugin
  does not re-implement that; it sets `HF_ENDPOINT=https://hf-mirror.com`,
  `HF_HUB_DISABLE_XET=1` and `SKIP_PULL=1` and reports the recipe's log tail when
  the engine never answers.
- A first start can take 10–20 minutes (weights). `spark_deploy` waits up to 20
  minutes by default; pass `readyTimeoutMinutes` for slower models. If the recipe
  dies in its own preflight (weights missing, image pull failed, port taken) the
  wait ends after a few seconds instead — no container and no `start.sh` process
  means it is not coming, and the recipe's own log tail is returned.
- Deploying a second model does not stop the first one: a Spark runs one engine
  at a time, so stop the running engine first if it holds the port.

## License

MIT.


## 质量门禁

| 门禁 | 命令 | 覆盖什么 |
|---|---|---|
| 单元测试 | `node --test test/*.test.js` | 解析、去重、幂等、认证、自更新逻辑 |
| 配置写入冒烟 | `node scripts/smoke-agents.mjs` | 真实写文件：一份 provider、幂等、LF、路径 |
| YAML 解析 | `python3 scripts/verify-yaml.py` | 用真实解析器读回写出的文件（CI 用 PyYAML） |
| 自更新冒烟 | `node scripts/smoke-update.mjs` | 打包 → 解包 → 原地替换 → 版本核对 |
| 跨平台 CI | `.github/workflows/smoke.yml` | Ubuntu / Windows 双平台跑上面四项 |

这些门禁的来源见 [docs/RETROSPECTIVE.md](docs/RETROSPECTIVE.md)：一次 58 次提交的事故，80% 的修复都是"开发机验证过了但目标平台没验证"。
