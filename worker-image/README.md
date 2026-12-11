# Lightsail worker log bridge

This image overlays cloud-worker.mjs from this repository on the existing worker image iso-ai-agency:clarification-802a7d0.
The running worker must receive a separate OPENJARVIS_TOOL_TOKEN. The OpenJarvis stdio MCP server reads the same token from an owner-only file at ~/.config/iso-ai-agency/openjarvis-worker-token.

The endpoint is loopback-only through the existing host port mapping. It returns a bounded in-memory ring of sanitized application events. It does not read Docker logs, customer email contents, environment values, or host files.

Build with:

    docker build -f worker-image/Dockerfile -t iso-ai-agency:worker-logs-<release-tag> .

When replacing a live container, preserve its env file, loopback port binding, restart policy, and named project volume. Keep the previous container available for rollback until health and authenticated MCP reads succeed.
