import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

/**
 * REQ-018: Remote Streamable HTTP MCP server (`/mcp`, `/v1/mcp`) and personal
 * SHA-256 hashed MCP tokens. Tests protocol handshake, tools/list, tools/call,
 * 401 on missing/wrong/revoked/rotated tokens, 403 cross-project enforcement,
 * dry-run confirmation gate, and audit logging.
 */

const GATEWAY = path.join(import.meta.dirname, "..", "gateway", "gateway.py");

const DRIVER = `
import http.client, importlib.util, json, os, sys, threading
from http.server import ThreadingHTTPServer

os.environ["SPARK_DASH_GATEWAY_STATE"] = sys.argv[2]
os.environ["SPARK_DASH_TZ"] = "Asia/Shanghai"
spec = importlib.util.spec_from_file_location("gw", sys.argv[1])
gw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gw)

# Seed users, orgs, projects, and memberships
gw.save_users({
    "owner": {"role": "admin", "status": "active", "note": "老板", "salt": "s0", "hash": "h0"},
    "alice": {"role": "member", "status": "active", "note": "合肥仓长", "salt": "s1", "hash": "h1"},
    "bob": {"role": "member", "status": "active", "note": "运营", "salt": "s2", "hash": "h2"},
    "carol": {"role": "member", "status": "active", "note": "典当风控", "salt": "s3", "hash": "h3"},
})
gw.admin_projects_dispatch({"action": "org-save", "name": "仓际云仓"})
gw.admin_projects_dispatch({"action": "org-save", "name": "融丰典当"})
gw.admin_projects_dispatch({"action": "project-save", "org_id": 2, "name": "三只松鼠合肥", "aliases": "合肥仓"})
gw.admin_projects_dispatch({"action": "project-save", "org_id": 3, "name": "典当风控", "aliases": "典当"})
gw.admin_projects_dispatch({"action": "assign-member", "username": "alice", "project_ids": [1]})
gw.admin_projects_dispatch({"action": "assign-member", "username": "bob", "project_ids": [1]})
gw.admin_projects_dispatch({"action": "assign-member", "username": "carol", "project_ids": [2]})

# Start an ephemeral plain HTTP server using the real Handler
server = ThreadingHTTPServer(("127.0.0.1", 0), gw.Handler)
port = server.server_address[1]
t = threading.Thread(target=server.serve_forever, daemon=True)
t.start()

def req(method, url_path, body=None, token=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    headers = {"Content-Type": "application/json"}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    raw = json.dumps(body).encode("utf-8") if body is not None else b""
    conn.request(method, url_path, body=raw, headers=headers)
    resp = conn.getresponse()
    text = resp.read().decode("utf-8", errors="replace")
    conn.close()
    try:
        parsed = json.loads(text) if text else None
    except Exception:
        parsed = text
    return {"status": resp.status, "body": parsed}

try:
    alice_rot1 = gw.mcp_token_rotate("alice")
    alice_tok1 = alice_rot1["token"]
    disk_text = gw.MCP_TOKENS.read_text("utf-8")

    # 1. GET /mcp -> 405, missing/wrong Bearer -> 401
    r_get = req("GET", "/mcp")
    r_no_auth = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "initialize"})
    r_bad_auth = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "initialize"}, token="sdmcp_wrong_token")

    # 2. Valid initialize / notifications/initialized / ping / tools/list
    r_init = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26"}}, token=alice_tok1)
    r_notif = req("POST", "/mcp", {"jsonrpc": "2.0", "method": "notifications/initialized"}, token=alice_tok1)
    r_ping = req("POST", "/v1/mcp", {"jsonrpc": "2.0", "id": 2, "method": "ping"}, token=alice_tok1)
    r_list = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 3, "method": "tools/list"}, token=alice_tok1)

    # 3. tools/call: team_projects (isolated), team_members (isolated), cross-project 403, dry-run create vs confirmed create
    r_proj = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "team_projects", "arguments": {}}}, token=alice_tok1)
    r_mems = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "team_members", "arguments": {}}}, token=alice_tok1)
    r_403 = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 6, "method": "tools/call", "params": {"name": "team_todo_list", "arguments": {"scope": "mine", "project": "典当风控"}}}, token=alice_tok1)
    r_dry = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 7, "method": "tools/call", "params": {"name": "team_todo_create", "arguments": {"title": "MCP派活", "assignee": "bob", "project": "合肥仓"}}}, token=alice_tok1)
    r_after_dry = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 8, "method": "tools/call", "params": {"name": "team_todo_list", "arguments": {"scope": "created", "status": "open"}}}, token=alice_tok1)
    r_confirmed = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 9, "method": "tools/call", "params": {"name": "team_todo_create", "arguments": {"title": "MCP派活", "assignee": "bob", "project": "合肥仓", "confirmed": True}}}, token=alice_tok1)

    # 4. Rotate invalidates old token; revoke invalidates new token
    alice_rot2 = gw.mcp_token_rotate("alice")
    alice_tok2 = alice_rot2["token"]
    r_old_after_rotate = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 10, "method": "ping"}, token=alice_tok1)
    r_new_after_rotate = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 11, "method": "ping"}, token=alice_tok2)
    gw.mcp_token_revoke("alice")
    r_after_revoke = req("POST", "/mcp", {"jsonrpc": "2.0", "id": 12, "method": "ping"}, token=alice_tok2)

    audit_lines = [json.loads(line) for line in gw.AUDIT.read_text("utf-8").splitlines() if line.strip()]
    print(json.dumps({
        "plaintextOnDisk": alice_tok1 in disk_text,
        "hashOnDisk": gw.token_hash(alice_tok1) in disk_text,
        "r_get": r_get["status"],
        "r_no_auth": r_no_auth["status"],
        "r_bad_auth": r_bad_auth["status"],
        "r_init": r_init,
        "r_notif": r_notif["status"],
        "r_ping": r_ping,
        "toolNames": [t["name"] for t in r_list["body"]["result"]["tools"]],
        "projNames": [p["name"] for p in r_proj["body"]["result"]["structuredContent"]["projects"]],
        "memberNames": r_mems["body"]["result"]["structuredContent"]["members"],
        "r_403": r_403["body"]["result"],
        "r_dry": r_dry["body"]["result"]["structuredContent"],
        "countAfterDry": len(r_after_dry["body"]["result"]["structuredContent"]["todos"]),
        "r_confirmed": r_confirmed["body"]["result"]["structuredContent"],
        "oldAfterRotate": r_old_after_rotate["status"],
        "newAfterRotate": r_new_after_rotate["status"],
        "afterRevoke": r_after_revoke["status"],
        "mcpAuditOps": sorted({a.get("op") for a in audit_lines if a.get("kind") == "mcp"}),
    }, ensure_ascii=False))
finally:
    server.shutdown()
`;

test("remote MCP endpoint enforces SHA-256 bearer auth, rotation/revocation, protocol handshake, project isolation, and dry-run confirmation", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-mcp-"));
  try {
    const out = JSON.parse(
      execFileSync(process.env.PYTHON || "python3", ["-c", DRIVER, GATEWAY, dir], { encoding: "utf8" })
    );
    assert.equal(out.plaintextOnDisk, false, "plaintext MCP token is never stored on disk");
    assert.equal(out.hashOnDisk, true, "only SHA-256 hash is stored on disk");
    assert.equal(out.r_get, 405, "GET /mcp returns 405");
    assert.equal(out.r_no_auth, 401, "missing token returns 401");
    assert.equal(out.r_bad_auth, 401, "wrong token returns 401");
    assert.equal(out.r_init.status, 200);
    assert.equal(out.r_init.body.result.protocolVersion, "2025-03-26");
    assert.equal(out.r_init.body.result.serverInfo.name, "spark-dash-gateway");
    assert.equal(out.r_notif, 202, "notifications/initialized returns 202");
    assert.equal(out.r_ping.status, 200);
    assert.deepEqual(out.toolNames, [
      "team_projects",
      "team_members",
      "team_todo_list",
      "team_todo_create",
      "team_todo_update",
      "team_attachment_read",
      "team_project_inbox",
      "team_project_item_update",
    ]);

    assert.deepEqual(out.projNames, ["三只松鼠合肥"], "MCP team_projects enforces project isolation");
    assert.deepEqual(out.memberNames, ["alice", "bob"], "MCP team_members hides cross-org carol");
    assert.equal(out.r_403.isError, true);
    assert.equal(out.r_403.structuredContent.status, 403, "unauthorized project returns 403 error");

    assert.equal(out.r_dry.dryRun, true);
    assert.equal(out.r_dry.needsConfirmation, true);
    assert.equal(out.countAfterDry, 0, "MCP dry-run never writes DB");
    assert.equal(out.r_confirmed.dryRun, false);
    assert.equal(out.r_confirmed.created.length, 1);
    assert.equal(out.r_confirmed.created[0].project_name, "三只松鼠合肥");

    assert.equal(out.oldAfterRotate, 401, "rotated-out token immediately returns 401");
    assert.equal(out.newAfterRotate, 200, "fresh rotated token succeeds");
    assert.equal(out.afterRevoke, 401, "revoked token returns 401");
    assert.ok(out.mcpAuditOps.includes("token-rotate") && out.mcpAuditOps.includes("token-revoke") && out.mcpAuditOps.includes("auth"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
