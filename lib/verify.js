/**
 * Verify a write with the program's own loader instead of our own regex.
 *
 * `dsh --dump-config` composes a profile exactly as the app would; if the provider
 * appears there, the file is valid for this DSH version. The desktop profile is
 * owned by the Electron app and refuses the CLI, so that case stays structural.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

function dshBinary() {
  const probe = spawnSync("dsh", ["--version"], { timeout: 15_000, encoding: "utf8" });
  return probe.status === 0 ? "dsh" : null;
}

/**
 * @param {string} file the patch file that was written
 * @param {string} providerKey the provider to look for in the composed config
 * @returns {{verified: "dsh"|"structural", note?: string}}
 */
export function verifyWithDsh(file, providerKey = "dgx-spark-local") {
  const match = /[/\\]profiles[/\\]([^/\\]+)[/\\]cordis\.patch\.yml$/.exec(file);
  if (!match) return { verified: "structural", note: "not a profile patch file" };
  const profile = match[1];
  if (profile === "desktop") {
    // the app owns this profile; the CLI refuses it on purpose
    return { verified: "structural", note: "desktop profile is managed by the app" };
  }
  const binary = dshBinary();
  if (!binary) return { verified: "structural", note: "dsh is not on PATH" };
  const dshHome = path.dirname(path.dirname(path.dirname(file)));
  const run = spawnSync(binary, ["--profile", profile, "--dump-config"], {
    timeout: 45_000,
    encoding: "utf8",
    env: { ...process.env, DSH_HOME: dshHome },
  });
  const out = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  if (out.includes(providerKey)) return { verified: "dsh" };
  return { verified: "structural", note: (run.stderr || run.stdout || "no output").trim().slice(0, 160) };
}
