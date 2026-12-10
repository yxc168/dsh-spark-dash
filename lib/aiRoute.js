/**
 * Which model a newly opened Session will run (REQ-037 follow-up).
 *
 * The deploy assistant must not depend on the local Spark engine: if the Spark
 * is down, the very session that would fix it must still run. DSH chooses a new
 * Session's model from `agent-default-model`, so the panel reads that decision
 * and refuses to silently open a deploy session on a local provider.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Parse the `agent-default-model` block out of a profile's cordis patch. */
export function parseDefaultAgentModel(text) {
  const lines = String(text ?? "").split("\n");
  const start = lines.findIndex((line) => /^\s*-\s+id:\s+agent-default-model\s*$/.test(line));
  if (start < 0) return { ok: false, error: "agent-default-model not found" };
  const block = [];
  for (let index = start + 1; index < lines.length; index += 1) {
    if (/^\s*-\s+id:/.test(lines[index])) break;
    block.push(lines[index]);
  }
  const pick = (key) => {
    const line = block.find((row) => new RegExp(`^\\s*${key}:\\s*`).test(row));
    return line ? line.split(":").slice(1).join(":").trim().replace(/^["']|["']$/g, "") : null;
  };
  const provider = pick("provider");
  const model = pick("model");
  if (!provider && !model) return { ok: false, error: "agent-default-model has no provider or model" };
  // Local engines are named after the machine they run on (dgx-spark-local,
  // spark-*, qwen3-8); a cloud provider never matches these.
  const local = /spark|dgx|local|qwen/i.test(String(provider ?? ""));
  return { ok: true, provider, model, local };
}

/** Read the current profile's default model from disk. */
export function readDefaultAgentModel(env = process.env) {
  const home = env.DSH_HOME || path.join(os.homedir(), ".dsh");
  const profile = env.DSH_PROFILE || "desktop";
  const file = path.join(home, "profiles", profile, "cordis.patch.yml");
  try {
    return parseDefaultAgentModel(fs.readFileSync(file, "utf8"));
  } catch {
    return { ok: false, error: `cannot read ${file}` };
  }
}
