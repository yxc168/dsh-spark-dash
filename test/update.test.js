import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { cloneDirFor, needsRestart } from "../lib/update.js";

/**
 * Aligning a deployed recipe with upstream. The Spark copy is not a git checkout
 * (`.git` is excluded from the sync), so "which files changed" decides whether a
 * running engine must be restarted — and that decision is pure, so it is tested.
 */

test("a start script, a compose file or a recipe script forces a restart", () => {
  assert.equal(needsRestart(["start.sh"]), true);
  assert.equal(needsRestart(["scripts/config.sh"]), true);
  assert.equal(needsRestart(["docker-compose.yml"]), true);
  assert.equal(needsRestart(["compose.yaml"]), true);
  assert.equal(needsRestart(["Dockerfile.spark"]), true);
});

test("documentation and tests alone do not force a restart", () => {
  assert.equal(needsRestart(["README.md", "CHANGELOG.md", "tests/test_plan.py"]), false);
  assert.equal(needsRestart([]), false);
});

test("the Mac checkout is named after the repo, not after the recipe folder", () => {
  const a = cloneDirFor({ dir: "/home/u/spark-deploy/Qwen4-35B-FP8-DGX-Spark/recipe" });
  const b = cloneDirFor({ dir: "/home/u/recipes/Qwen4-35B-FP8-DGX-Spark" });
  assert.equal(path.dirname(a).endsWith("recipes"), true, `got ${a}`);
  assert.equal(path.basename(a), "Qwen4-35B-FP8-DGX-Spark");
  assert.equal(a, b, "both layouts point at the same checkout");
});
