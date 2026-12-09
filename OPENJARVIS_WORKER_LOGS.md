# OpenJarvis worker log tool

This branch adds the OpenJarvis MCP tool `get_worker_logs`. It returns up to 100 recent **sanitized application events** emitted by the worker's safe logger since the current worker process started. It does not read Docker stdout/stderr, emails, environment values, Linux journal files, or arbitrary host files.

## Security boundary

- The worker serves the read-only endpoint at `/internal/openjarvis/worker-logs`, protected by a dedicated bearer token and constant-time token comparison.
- The MCP process calls only `http://127.0.0.1:3001`; keep the existing Docker publish binding on loopback. Do not publish the endpoint publicly.
- Run the MCP process as the existing unprivileged `ubuntu` OpenJarvis service user. The bridge refuses to run as UID 0 and requires its token file to be owned by that user with mode `0600`.
- The MCP server has no subprocess, Docker, shell, or root-log access. It accepts only a bounded `limit` argument and GETs the worker event endpoint.

## Configure the shared tool token

On Lightsail, use the unprivileged `ubuntu` account. This generates a fresh token without printing it and writes it to the private Jarvis token file and the existing worker env file:

```sh
python3 - <<'PY'
from pathlib import Path
import os, secrets
config = Path.home() / ".config" / "iso-ai-agency"
worker_env = config / "worker.env"
token_file = config / "openjarvis-worker-token"
if not worker_env.is_file():
    raise SystemExit("worker.env was not found")
token = secrets.token_urlsafe(48)
lines = worker_env.read_text(encoding="utf-8").splitlines()
lines = [line for line in lines if not line.lstrip().startswith("OPENJARVIS_TOOL_TOKEN=")]
lines.append("OPENJARVIS_TOOL_TOKEN=" + token)
tmp = worker_env.with_suffix(".env.tmp")
tmp.write_text("\n".join(lines) + "\n", encoding="utf-8")
os.chmod(tmp, 0o600)
os.replace(tmp, worker_env)
token_file.write_text(token + "\n", encoding="utf-8")
os.chmod(token_file, 0o600)
print("Worker tool token configured; value withheld.")
PY
```

Before recreating the worker, confirm it is idle and record its current image, command, network, ports, restart policy, and mounts. Recreate it with the existing launch settings and `iso-ai-projects` volume, keeping the previous container available for rollback. The route is disabled until the replacement loads `OPENJARVIS_TOOL_TOKEN`.

## Install and register the MCP bridge

Place `agency/openjarvis_worker_logs_mcp.py` at:

```
/home/ubuntu/.config/iso-ai-agency/openjarvis_worker_logs_mcp.py
```

Set the file owner to the same non-root account that runs Jarvis and mode `0600`. In the OpenJarvis `config.toml`, enable the MCP server and whitelist just this tool:

```toml
[tools.mcp]
enabled = true
servers = '[{"name":"iso-ai-agency","command":"python3","args":["/home/ubuntu/.config/iso-ai-agency/openjarvis_worker_logs_mcp.py"],"include_tools":["get_worker_logs"]}]'
```

The OpenJarvis service must run as `ubuntu` with the `orchestrator` agent and load this config. The `simple` agent does not call tools. Restart Jarvis after saving the config. The dashboard's existing private OpenJarvis connection can then invoke `get_worker_logs`.

## Verify

From the same unprivileged account, check that the MCP tool is discovered in Jarvis logs, then ask in dashboard chat: “Show the last 20 sanitized worker logs.” The tool returns only the bounded event list; a worker restart starts a fresh in-memory window.
