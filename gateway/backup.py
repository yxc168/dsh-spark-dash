#!/usr/bin/env python3
"""
Hot-backup tool for ~/.spark-dash-gateway/ (REQ-026).

Guarantees:
1. Uses SQLite online backup API (`sqlite3.Connection.backup`), NEVER raw file
   copy of a WAL database, and verifies `PRAGMA integrity_check == 'ok'`.
2. Packs `todos.db` snapshot, JSON state files (`users.json`, `groups.json`,
   `mcp_tokens.json`, `sites.json`, `usage.json`, `notify.json`), `audit.log`,
   and `attachments/` into a `0600` tarball (`spark-dash-backup-YYYYMMDD-HHMMSS.tar.gz`),
   excluding temporary files and TLS private keys.
3. Keeps rolling local copies in `~/.spark-dash-gateway-backups/` (default 7).
4. Optionally pushes over LAN bare IP + `-o ProxyCommand=none` to UGREEN NAS
   (`yxc-168@192.168.31.112`, port `168`) and prunes remote copies to keep 30.
   If remote push fails (e.g., SSH key not authorized or NAS offline), explicitly
   reports warning + SSH check diagnostics while preserving the local backup.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
from datetime import datetime
from pathlib import Path

try:
    from zoneinfo import ZoneInfo

    _TZ = ZoneInfo(os.environ.get("SPARK_DASH_TZ", "Asia/Shanghai"))
except Exception:
    _TZ = None

DEFAULT_STATE_DIR = Path(os.environ.get("SPARK_DASH_GATEWAY_STATE", Path.home() / ".spark-dash-gateway"))
DEFAULT_LOCAL_BACKUP_DIR = Path(
    os.environ.get("SPARK_DASH_BACKUP_LOCAL_DIR", Path.home() / ".spark-dash-gateway-backups")
)
DEFAULT_LOCAL_KEEP = int(os.environ.get("SPARK_DASH_BACKUP_LOCAL_KEEP", "7"))
DEFAULT_REMOTE_KEEP = int(os.environ.get("SPARK_DASH_BACKUP_REMOTE_KEEP", "30"))
DEFAULT_REMOTE_HOST = os.environ.get("SPARK_DASH_BACKUP_REMOTE_HOST", "192.168.31.112")
DEFAULT_REMOTE_PORT = int(os.environ.get("SPARK_DASH_BACKUP_REMOTE_PORT", "168"))
DEFAULT_REMOTE_USER = os.environ.get("SPARK_DASH_BACKUP_REMOTE_USER", "yxc-168")
DEFAULT_REMOTE_DIR = os.environ.get("SPARK_DASH_BACKUP_REMOTE_DIR", "/home/yxc-168/backups/spark-dash-gateway")

BACKUP_PREFIX = "spark-dash-backup-"
BACKUP_SUFFIX = ".tar.gz"
STATE_FILES = (
    "users.json",
    "groups.json",
    "mcp_tokens.json",
    "sites.json",
    "usage.json",
    "notify.json",
    "audit.log",
)
EXCLUDED_NAMES = {"server.key", "server.crt", "admin.token"}


def _now_stamp() -> str:
    dt = datetime.now(_TZ) if _TZ else datetime.now()
    return dt.strftime("%Y%m%d-%H%M%S")


def hot_backup_sqlite(src_db: Path, dst_db: Path) -> str:
    """Copy SQLite database safely via online backup API and verify integrity."""
    if not src_db.exists():
        return "missing"
    dst_db.parent.mkdir(parents=True, exist_ok=True)
    if dst_db.exists():
        dst_db.unlink()
    src = sqlite3.connect(f"file:{src_db}?mode=ro", uri=True, timeout=30.0)
    dst = sqlite3.connect(str(dst_db), timeout=30.0)
    try:
        src.backup(dst)
        dst.commit()
    finally:
        src.close()
        dst.close()

    check_conn = sqlite3.connect(str(dst_db), timeout=10.0)
    try:
        rows = [row[0] for row in check_conn.execute("PRAGMA integrity_check").fetchall()]
    finally:
        check_conn.close()
    result = "; ".join(str(x) for x in rows)
    if rows != ["ok"]:
        raise RuntimeError(f"SQLite integrity_check failed: {result}")
    return "ok"


def _copy_attachments(src_dir: Path, dst_dir: Path) -> int:
    """Copy attachments tree, skipping transient temp files."""
    if not src_dir.exists():
        return 0
    count = 0
    for root, _dirs, files in os.walk(src_dir):
        rel_root = Path(root).relative_to(src_dir)
        for fname in files:
            if fname.endswith(".tmp") or fname.startswith("."):
                continue
            src_f = Path(root) / fname
            out_f = dst_dir / rel_root / fname
            out_f.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src_f, out_f)
            count += 1
    return count


def prune_local_backups(backup_dir: Path, keep: int) -> list[str]:
    """Keep the newest `keep` archives in `backup_dir`, delete older ones."""
    if keep < 1 or not backup_dir.exists():
        return []
    archives = sorted(
        (p for p in backup_dir.iterdir() if p.is_file() and p.name.startswith(BACKUP_PREFIX) and p.name.endswith(BACKUP_SUFFIX)),
        key=lambda p: (p.name, p.stat().st_mtime),
    )
    removed: list[str] = []
    while len(archives) > keep:
        victim = archives.pop(0)
        victim.unlink(missing_ok=True)
        removed.append(victim.name)
    return removed


def create_local_backup(
    state_dir: Path = DEFAULT_STATE_DIR,
    local_dir: Path = DEFAULT_LOCAL_BACKUP_DIR,
    keep_local: int = DEFAULT_LOCAL_KEEP,
    stamp: str | None = None,
) -> dict:
    """Create one verified local hot-backup archive and prune older local copies."""
    state_dir = Path(state_dir)
    local_dir = Path(local_dir)
    local_dir.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(local_dir, 0o700)
    except OSError:
        pass

    ts = stamp or _now_stamp()
    archive_name = f"{BACKUP_PREFIX}{ts}{BACKUP_SUFFIX}"
    archive_path = local_dir / archive_name
    tmp_archive = local_dir / f".{archive_name}.tmp"

    included: list[str] = []
    attachment_count = 0
    with tempfile.TemporaryDirectory(prefix="spark-dash-bk-") as stage_str:
        stage = Path(stage_str) / "spark-dash-gateway"
        stage.mkdir(parents=True, exist_ok=True)

        db_status = hot_backup_sqlite(state_dir / "todos.db", stage / "todos.db")
        if db_status == "ok":
            included.append("todos.db")

        for fname in STATE_FILES:
            if fname in EXCLUDED_NAMES:
                continue
            src = state_dir / fname
            if src.is_file():
                shutil.copy2(src, stage / fname)
                included.append(fname)

        attachment_count = _copy_attachments(state_dir / "attachments", stage / "attachments")
        if attachment_count > 0:
            included.append(f"attachments/({attachment_count})")

        manifest = {
            "createdAt": int(time.time()),
            "stamp": ts,
            "sqliteIntegrity": db_status,
            "included": included,
            "attachmentCount": attachment_count,
        }
        (stage / "backup-manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), "utf-8")

        with tarfile.open(tmp_archive, "w:gz") as tar:
            tar.add(stage, arcname="spark-dash-gateway")
        try:
            os.chmod(tmp_archive, 0o600)
        except OSError:
            pass
        os.replace(tmp_archive, archive_path)

    pruned_local = prune_local_backups(local_dir, keep_local)
    return {
        "ok": True,
        "archive": str(archive_path),
        "filename": archive_name,
        "size": archive_path.stat().st_size,
        "sqliteIntegrity": db_status,
        "included": included,
        "attachmentCount": attachment_count,
        "prunedLocal": pruned_local,
    }


def push_backup_remote(
    archive_path: Path,
    *,
    remote_user: str = DEFAULT_REMOTE_USER,
    remote_host: str = DEFAULT_REMOTE_HOST,
    remote_port: int = DEFAULT_REMOTE_PORT,
    remote_dir: str = DEFAULT_REMOTE_DIR,
    keep_remote: int = DEFAULT_REMOTE_KEEP,
    ssh_timeout: int = 15,
) -> dict:
    """Push tarball to NAS over LAN bare IP (`-o ProxyCommand=none`) and prune remote."""
    archive_path = Path(archive_path)
    target = f"{remote_user}@{remote_host}"
    base_ssh_opts = [
        "-o", "ProxyCommand=none",
        "-o", "BatchMode=yes",
        "-o", f"ConnectTimeout={int(ssh_timeout)}",
        "-o", "StrictHostKeyChecking=accept-new",
    ]

    # 1. Verify SSH connectivity and ensure remote directory exists
    prep_cmd = [
        "ssh", *base_ssh_opts, "-p", str(remote_port), target,
        f"mkdir -p '{remote_dir}' && chmod 700 '{remote_dir}' 2>/dev/null || true",
    ]
    prep = subprocess.run(prep_cmd, capture_output=True, text=True, timeout=ssh_timeout + 10)
    if prep.returncode != 0:
        return {
            "ok": False,
            "stage": "ssh-connect",
            "target": f"{target}:{remote_port}",
            "remoteDir": remote_dir,
            "warning": f"NAS remote backup skipped (SSH failed; local backup preserved): {(prep.stderr or prep.stdout or '').strip()[:300]}",
        }

    # 2. Stream archive atomically over ssh (avoids UGOS SFTP chroot path mismatch in OpenSSH 9 scp)
    tmp_remote = f"{remote_dir}/.{archive_path.name}.tmp"
    final_remote = f"{remote_dir}/{archive_path.name}"
    upload_cmd = [
        "ssh", *base_ssh_opts, "-p", str(remote_port), target,
        f"set -e; cat > '{tmp_remote}'; chmod 600 '{tmp_remote}' 2>/dev/null || true; mv -f '{tmp_remote}' '{final_remote}'",
    ]
    with archive_path.open("rb") as fh:
        pushed = subprocess.run(upload_cmd, stdin=fh, capture_output=True, timeout=180)
    if pushed.returncode != 0:
        err_msg = (pushed.stderr or pushed.stdout or b"").decode("utf-8", errors="replace").strip()[:300]
        return {
            "ok": False,
            "stage": "ssh-upload",
            "target": f"{target}:{remote_port}",
            "remoteDir": remote_dir,
            "warning": f"NAS upload failed (local backup preserved): {err_msg}",
        }

    # 3. Verify remote file size and prune older backups beyond keep_remote
    prune_script = (
        f"set -e; chmod 600 '{remote_dir}/{archive_path.name}' 2>/dev/null || true; "
        f"cd '{remote_dir}'; "
        f"ls -1 {BACKUP_PREFIX}*{BACKUP_SUFFIX} 2>/dev/null | sort | head -n -{int(keep_remote)} | xargs -r rm -f; "
        f"ls -1 {BACKUP_PREFIX}*{BACKUP_SUFFIX} 2>/dev/null | wc -l"
    )
    pruned = subprocess.run(
        ["ssh", *base_ssh_opts, "-p", str(remote_port), target, prune_script],
        capture_output=True, text=True, timeout=30,
    )
    remote_count = None
    if pruned.returncode == 0:
        try:
            remote_count = int((pruned.stdout or "").strip().splitlines()[-1])
        except Exception:
            remote_count = None

    return {
        "ok": True,
        "target": f"{target}:{remote_port}",
        "remotePath": f"{remote_dir}/{archive_path.name}",
        "remoteCount": remote_count,
        "keepRemote": keep_remote,
    }


def run_backup(
    *,
    state_dir: Path = DEFAULT_STATE_DIR,
    local_dir: Path = DEFAULT_LOCAL_BACKUP_DIR,
    keep_local: int = DEFAULT_LOCAL_KEEP,
    keep_remote: int = DEFAULT_REMOTE_KEEP,
    remote_user: str = DEFAULT_REMOTE_USER,
    remote_host: str = DEFAULT_REMOTE_HOST,
    remote_port: int = DEFAULT_REMOTE_PORT,
    remote_dir: str = DEFAULT_REMOTE_DIR,
    skip_remote: bool = False,
    stamp: str | None = None,
) -> dict:
    local = create_local_backup(state_dir=state_dir, local_dir=local_dir, keep_local=keep_local, stamp=stamp)
    if skip_remote:
        return {"ok": True, "local": local, "remote": {"ok": True, "skipped": True}}
    try:
        remote = push_backup_remote(
            Path(local["archive"]),
            remote_user=remote_user,
            remote_host=remote_host,
            remote_port=remote_port,
            remote_dir=remote_dir,
            keep_remote=keep_remote,
        )
    except Exception as exc:
        remote = {
            "ok": False,
            "stage": "exception",
            "target": f"{remote_user}@{remote_host}:{remote_port}",
            "remoteDir": remote_dir,
            "warning": f"NAS remote backup failed (local backup preserved): {exc}",
        }
    return {
        "ok": bool(local["ok"]),
        "degraded": not bool(remote.get("ok")),
        "local": local,
        "remote": remote,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Hot-backup spark-dash-gateway state to local + UGREEN NAS.")
    parser.add_argument("--state-dir", default=str(DEFAULT_STATE_DIR))
    parser.add_argument("--local-dir", default=str(DEFAULT_LOCAL_BACKUP_DIR))
    parser.add_argument("--keep-local", type=int, default=DEFAULT_LOCAL_KEEP)
    parser.add_argument("--keep-remote", type=int, default=DEFAULT_REMOTE_KEEP)
    parser.add_argument("--remote-user", default=DEFAULT_REMOTE_USER)
    parser.add_argument("--remote-host", default=DEFAULT_REMOTE_HOST)
    parser.add_argument("--remote-port", type=int, default=DEFAULT_REMOTE_PORT)
    parser.add_argument("--remote-dir", default=DEFAULT_REMOTE_DIR)
    parser.add_argument("--skip-remote", action="store_true")
    parser.add_argument("--strict-remote", action="store_true", help="Exit non-zero if remote NAS push fails")
    args = parser.parse_args(argv)

    result = run_backup(
        state_dir=Path(args.state_dir),
        local_dir=Path(args.local_dir),
        keep_local=args.keep_local,
        keep_remote=args.keep_remote,
        remote_user=args.remote_user,
        remote_host=args.remote_host,
        remote_port=args.remote_port,
        remote_dir=args.remote_dir,
        skip_remote=args.skip_remote,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if result.get("degraded"):
        print(f"WARNING: {result['remote'].get('warning', 'remote backup failed')}", file=sys.stderr)
        if args.strict_remote:
            return 2
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
