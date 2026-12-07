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

## The panel

The sidebar footer gains a **⚡ Spark** button (icon only in the collapsed rail).
It opens one overlay card: engine containers, the answering endpoint and its
context, what each of the four agents currently points at, and a **Run 128K**
button. The panel reads the same Host code as the tools — it never caches a
second copy of the state, and its benchmark is the same 128K measurement.

## Use it

```
把 https://github.com/MiaAI-Lab/Qwen4-35B-FP8-DGX-Spark 部署到 spark
→ spark_deploy   (clone, sync, start, wait, smoke)

把新模型写进我的 agent
→ spark_write_agents   (dsh / zcode / hermes / mimo, replace-style, backed up)

跑一下 128k 基准
→ spark_bench_128k     (prefill + decode at 131072 tokens)
```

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
