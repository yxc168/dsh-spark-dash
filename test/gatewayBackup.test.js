/**
 * REQ-026 tests:
 * 1. Gateway hot backup (`gateway/backup.py`): SQLite WAL online backup API +
 *    `PRAGMA integrity_check == ok`, archive contents & secret exclusions,
 *    0600 permissions, local rolling retention, and explicit degraded warning
 *    when remote NAS SSH fails (while preserving local backup).
 * 2. Gateway modular split: every module compiles cleanly, stays <= 800 lines,
 *    and `gateway.py` remains a thin backwards-compatible re-export entrypoint.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const REPO = path.join(import.meta.dirname, "..");
const GW_DIR = path.join(REPO, "gateway");
const BACKUP_PY = path.join(GW_DIR, "backup.py");
const GATEWAY_PY = path.join(GW_DIR, "gateway.py");

test("REQ-026 gateway/backup.py performs SQLite WAL online hot backup, integrity check, rolling prune & graceful remote degradation", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-backup-test-"));
  const stateDir = path.join(tmp, "state");
  const localDir = path.join(tmp, "backups");
  try {
    const pyScript = `
import importlib.util, json, os, sqlite3, stat, tarfile, tempfile
from pathlib import Path

state = Path(${JSON.stringify(stateDir)})
local_dir = Path(${JSON.stringify(localDir)})
state.mkdir(parents=True, exist_ok=True)

# 1. Seed active WAL SQLite database (with open write transaction committed into WAL)
db_path = state / "todos.db"
conn = sqlite3.connect(str(db_path))
conn.execute("PRAGMA journal_mode=WAL")
conn.execute("CREATE TABLE todos (id INTEGER PRIMARY KEY, title TEXT)")
conn.execute("INSERT INTO todos (title) VALUES ('热备一致性核验')")
conn.commit()
# Keep reader/writer handle open while hot backup runs!
conn2 = sqlite3.connect(str(db_path))
conn2.execute("INSERT INTO todos (title) VALUES ('WAL未checkpoint行')")
conn2.commit()

# Seed state files, attachments, temp file & secret key (must be excluded)
(state / "users.json").write_text('{"alice":{"role":"member"}}', "utf-8")
(state / "groups.json").write_text('{"groups":{"member":{"caps":[]}}}', "utf-8")
(state / "mcp_tokens.json").write_text('{}', "utf-8")
(state / "audit.log").write_text('{"ok":true}\\n', "utf-8")
(state / "server.key").write_text("DO_NOT_BUNDLE_PRIVATE_KEY", "utf-8")
(state / "admin.token").write_text("DO_NOT_BUNDLE_ADMIN_TOKEN", "utf-8")
att_dir = state / "attachments" / "todos" / "1"
att_dir.mkdir(parents=True, exist_ok=True)
(att_dir / "report.txt").write_text("附件正文", "utf-8")
(att_dir / "partial.tmp").write_text("should-skip", "utf-8")

spec = importlib.util.spec_from_file_location("backup", ${JSON.stringify(BACKUP_PY)})
bk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bk)

# 2. Run 4 backups with keep_local=2 -> verifies rolling prune keeps newest 2
results = []
for stamp in ("20261208-010000", "20261208-020000", "20261208-030000", "20261208-040000"):
    r = bk.run_backup(state_dir=state, local_dir=local_dir, keep_local=2, skip_remote=True, stamp=stamp)
    results.append(r)

conn2.close()
conn.close()

kept_files = sorted(p.name for p in local_dir.glob("spark-dash-backup-*.tar.gz"))
latest_archive = local_dir / kept_files[-1]
archive_mode = stat.S_IMODE(latest_archive.stat().st_mode)

# Inspect archive contents & verify extracted SQLite contains WAL row and passes integrity_check
with tarfile.open(latest_archive, "r:gz") as tar:
    members = sorted(tar.getnames())
    with tempfile.TemporaryDirectory() as ext:
        tar.extractall(ext)
        ext_db = Path(ext) / "spark-dash-gateway" / "todos.db"
        c = sqlite3.connect(str(ext_db))
        integrity = [row[0] for row in c.execute("PRAGMA integrity_check").fetchall()]
        titles = [row[0] for row in c.execute("SELECT title FROM todos ORDER BY id").fetchall()]
        c.close()

# 3. Verify remote failure degrades gracefully (keeps local backup, reports warning)
degraded = bk.run_backup(
    state_dir=state,
    local_dir=local_dir,
    keep_local=3,
    remote_host="127.0.0.1",
    remote_port=1,
    remote_user="nobody",
    remote_dir="/nonexistent",
    skip_remote=False,
    stamp="20261208-050000",
)

print(json.dumps({
    "latest_ok": results[-1]["ok"],
    "sqlite_integrity": results[-1]["local"]["sqliteIntegrity"],
    "kept_files": kept_files,
    "archive_mode_octal": oct(archive_mode),
    "members": members,
    "extracted_integrity": integrity,
    "extracted_titles": titles,
    "degraded_ok": degraded["ok"],
    "degraded_flag": degraded["degraded"],
    "degraded_remote_ok": degraded["remote"]["ok"],
    "degraded_warning": degraded["remote"].get("warning", ""),
    "degraded_local_exists": Path(degraded["local"]["archive"]).exists(),
}, ensure_ascii=False))
`;
    const out = execFileSync("python3", ["-c", pyScript], { encoding: "utf8" });
    const data = JSON.parse(out);
    assert.equal(data.latest_ok, true);
    assert.equal(data.sqlite_integrity, "ok");
    assert.deepEqual(data.kept_files, [
      "spark-dash-backup-20261208-030000.tar.gz",
      "spark-dash-backup-20261208-040000.tar.gz",
    ]);
    assert.equal(data.archive_mode_octal, "0o600", "backup archive has 0600 permissions");
    assert.deepEqual(data.extracted_integrity, ["ok"]);
    assert.deepEqual(data.extracted_titles, ["热备一致性核验", "WAL未checkpoint行"]);
    assert.ok(data.members.some((m) => m.endsWith("/todos.db")), "includes todos.db");
    assert.ok(data.members.some((m) => m.endsWith("/users.json")), "includes users.json");
    assert.ok(data.members.some((m) => m.endsWith("/attachments/todos/1/report.txt")), "includes attachment");
    assert.ok(!data.members.some((m) => m.endsWith(".tmp")), "excludes temp files");
    assert.ok(!data.members.some((m) => m.endsWith("server.key")), "excludes TLS private key");
    assert.ok(!data.members.some((m) => m.endsWith("admin.token")), "excludes admin token");
    assert.equal(data.degraded_ok, true, "local backup succeeds even if NAS unreachable");
    assert.equal(data.degraded_flag, true, "marks run as degraded");
    assert.equal(data.degraded_remote_ok, false, "reports remote failure explicitly");
    assert.ok(data.degraded_warning.includes("local backup preserved"), "emits explicit warning");
    assert.equal(data.degraded_local_exists, true, "preserves local archive on remote failure");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("REQ-026 gateway is split into <=800-line domain modules with a thin backwards-compatible gateway.py", () => {
  const pyFiles = fs.readdirSync(GW_DIR).filter((f) => f.endsWith(".py")).sort();
  for (const required of [
    "config.py",
    "storage.py",
    "auth.py",
    "ops.py",
    "projects.py",
    "attachments.py",
    "todo_helpers.py",
    "project_items.py",
    "todos.py",
    "todo_parse.py",
    "mcp.py",
    "server.py",
    "backup.py",
    "gateway.py",
  ]) {
    assert.ok(pyFiles.includes(required), `gateway/${required} exists`);
  }

  for (const file of pyFiles) {
    const full = path.join(GW_DIR, file);
    const lineCount = fs.readFileSync(full, "utf8").split("\n").length;
    assert.ok(lineCount <= 800, `gateway/${file} must be <= 800 lines (got ${lineCount})`);
    execFileSync("python3", ["-m", "py_compile", full]);
  }

  const thinLines = fs.readFileSync(GATEWAY_PY, "utf8").split("\n").length;
  assert.ok(thinLines <= 200, `gateway/gateway.py thin entrypoint must be <= 200 lines (got ${thinLines})`);

  // Verify gateway.py re-exports key symbols cleanly when loaded via importlib
  const verifyPy = `
import importlib.util, json
spec = importlib.util.spec_from_file_location("gw", ${JSON.stringify(GATEWAY_PY)})
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)
required = [
    "STATE", "MCP_SERVER_VERSION", "CAPABILITIES", "OPS",
    "load_users", "save_users", "load_groups", "admin_projects_dispatch",
    "todo_dispatch", "todo_summary", "todo_parse_dispatch",
    "project_items_dispatch", "todo_attachments_dispatch",
    "mcp_handle_rpc", "_mcp_execute_tool", "Handler", "main",
]
missing = [k for k in required if not hasattr(gw, k)]
print(json.dumps({"missing": missing, "version": gw.MCP_SERVER_VERSION}))
`;
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), "spark-dash-gw-import-"));
  try {
    const out = execFileSync("python3", ["-c", verifyPy], {
      encoding: "utf8",
      env: { ...process.env, SPARK_DASH_GATEWAY_STATE: tmpState },
    });
    const res = JSON.parse(out);
    assert.deepEqual(res.missing, [], "gateway.py re-exports all expected symbols");
  } finally {
    fs.rmSync(tmpState, { recursive: true, force: true });
  }
});
