#!/usr/bin/env python3
"""Read-only OpenJarvis MCP bridge for sanitized ISO AI worker events.

This process only calls the worker's loopback HTTP endpoint. It does not use
Docker, sudo, shell commands, or host log files, and it refuses to run as root.
"""
import json
import os
import stat
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

SERVER_INFO = {"name": "iso-ai-agency-worker-logs", "version": "1.0.0"}
WORKER_URL = "http://127.0.0.1:3001/internal/openjarvis/worker-logs"
TOKEN_FILE = Path.home() / ".config" / "iso-ai-agency" / "openjarvis-worker-token"
SUPPORTED_PROTOCOLS = {
    "2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25",
}
TOOL = {
    "name": "get_worker_logs",
    "description": (
        "Read recent sanitized ISO AI worker application events. Returns only "
        "bounded messages emitted through the worker's safe logger; it does not "
        "read Docker logs, email contents, environment values, or host files."
    ),
    "inputSchema": {
        "type": "object",
        "properties": {
            "limit": {
                "type": "integer",
                "description": "Maximum number of recent events to return (1-100; default 25).",
                "minimum": 1,
                "maximum": 100,
            },
        },
        "additionalProperties": False,
    },
}


def rpc_result(request_id, result):
    return {"jsonrpc": "2.0", "id": request_id, "result": result}


def rpc_error(request_id, code, message):
    return {"jsonrpc": "2.0", "id": request_id, "error": {"code": code, "message": message}}


def tool_result(request_id, text, failed=False):
    return rpc_result(request_id, {
        "content": [{"type": "text", "text": text}],
        "isError": failed,
    })


def worker_events(limit):
    if hasattr(os, "getuid") and os.getuid() == 0:
        raise RuntimeError("Run this MCP server as the unprivileged OpenJarvis service user.")
    try:
        info = TOKEN_FILE.stat()
    except OSError:
        raise RuntimeError("Worker tool token file is missing or unreadable.")
    if info.st_uid != os.getuid() or stat.S_IMODE(info.st_mode) != 0o600:
        raise RuntimeError("Worker tool token file must be owned by this user and mode 0600.")
    token = TOKEN_FILE.read_text(encoding="utf-8").strip()
    if len(token) < 32:
        raise RuntimeError("Worker tool token is invalid.")
    query = urllib.parse.urlencode({"limit": limit})
    request = urllib.request.Request(
        WORKER_URL + "?" + query,
        headers={"Authorization": "Bearer " + token, "Accept": "application/json"},
        method="GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=8) as response:
            payload = json.loads(response.read(128 * 1024).decode("utf-8"))
    except urllib.error.HTTPError as error:
        raise RuntimeError("Worker event endpoint returned HTTP " + str(error.code) + ".")
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
        raise RuntimeError("Worker event endpoint is unavailable or returned invalid JSON.")
    events = payload.get("events")
    if not isinstance(events, list):
        raise RuntimeError("Worker event endpoint returned an invalid response.")
    return json.dumps({
        "source": payload.get("source", "sanitized worker application events"),
        "available": payload.get("available", len(events)),
        "returned": len(events),
        "events": events,
    }, ensure_ascii=False)


def handle(message):
    if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
        return rpc_error(message.get("id") if isinstance(message, dict) else None, -32600, "Invalid request.")
    method = message.get("method")
    request_id = message.get("id")
    if method == "notifications/initialized" or method == "notifications/cancelled":
        return None
    if method == "initialize":
        requested = (message.get("params") or {}).get("protocolVersion", "")
        version = requested if requested in SUPPORTED_PROTOCOLS else "2024-11-05"
        return rpc_result(request_id, {
            "protocolVersion": version,
            "capabilities": {"tools": {}},
            "serverInfo": SERVER_INFO,
        })
    if method == "ping":
        return rpc_result(request_id, {})
    if method == "tools/list":
        return rpc_result(request_id, {"tools": [TOOL]})
    if method == "tools/call":
        params = message.get("params") or {}
        if params.get("name") != TOOL["name"]:
            return tool_result(request_id, "Unknown tool.", True)
        args = params.get("arguments") or {}
        limit = args.get("limit", 25)
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 100:
            return tool_result(request_id, "limit must be an integer from 1 to 100.", True)
        try:
            return tool_result(request_id, worker_events(limit))
        except RuntimeError as error:
            return tool_result(request_id, str(error), True)
    if request_id is None:
        return None
    return rpc_error(request_id, -32601, "Method not found.")


def main():
    if hasattr(os, "getuid") and os.getuid() == 0:
        print("Refusing to run as root.", file=sys.stderr)
        return 2
    for line in sys.stdin:
        try:
            message = json.loads(line)
            response = handle(message)
        except Exception:
            response = rpc_error(None, -32603, "Internal MCP server error.")
        if response is not None:
            sys.stdout.write(json.dumps(response, separators=(",", ":")) + "\n")
            sys.stdout.flush()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
