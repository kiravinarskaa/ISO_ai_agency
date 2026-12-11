# Boss Command Center

The Boss dashboard is a Node.js web app for tasks and reporting. The current dashboard and private OpenJarvis API run on Lightsail; the separate worker claims only explicitly marked synthetic runs. The dashboard container binds to loopback, and OpenJarvis remains on the private Docker bridge. See [worker setup](../CLOUD-WORKER.md).

## Current application areas

- **Overview:** current run and task status, agency team summaries, and time-based counts from recorded rows.
- **Client requests:** staged or classified email inquiries visible through their task records.
- **Projects & tasks:** assigned task records, project/run scope, filters, status and blockers.
- **Team:** the eight active roles and their recorded work.
- **Reports:** validated PM outputs available from recorded `Run Outputs` data.
- **History:** superseded or archived run visibility. Archiving changes dashboard visibility; it does not delete, cancel, or rewrite task, execution-ledger, report, or worker-queue records.
- **Ask the team:** OpenJarvis-backed answers with bounded task, project, worker-health, and public web research tools. Task assignment is proposal-only until Boss confirms it in a separate message.

Dashboard status is a reflection of stored records. It does not by itself prove that a model is currently running, that a report was delivered, or that a recipient received email. Chat answers use available sheet evidence and should identify missing or truncated context.

## Lightsail OpenJarvis integration

The dashboard team chat connects to the OpenJarvis API on the private Docker bridge. Configure the dashboard's private env file with OPENJARVIS_BASE_URL=http://172.17.0.1:8000/v1, OPENJARVIS_API_KEY, OPENJARVIS_MODEL=qwen3.5:2b, and a private OPENJARVIS_TOOL_TOKEN. The same tool token must be available to the OpenJarvis systemd service and the dashboard container. Keep all tokens out of Git and the browser.

OpenJarvis runs the orchestrator agent with a narrow tool allowlist: web_search, get_team_status, get_worker_health, get_project_records, and prepare_task. Do not enable shell, file, or code-execution tools for this dashboard integration. Its stdio MCP server is boss-dashboard/openjarvis_mcp_server.py; OpenJarvis reads the MCP server list from ~/.openjarvis/openjarvis-mcp-servers.json via config.toml.

The dashboard tools read existing Task Ledger, execution Ledger, and Council Activity rows without creating tabs or changing headers. Project lookup returns task and Council metadata only; it excludes customer email bodies and report contents. The worker-health tool reads the private /health endpoint. Public research uses OpenJarvis web_search.
get_worker_logs returns only bounded, sanitized application events emitted by the worker. It does not read Docker stdout/stderr, email contents, environment values, or host files. Keep its separate token in the worker environment and owner-only OpenJarvis token file.

prepare_task creates a short-lived proposal only. Boss must send exactly CONFIRM <proposal_id> in a later message in the same chat within 10 minutes before a manual Task Ledger row is written. The Task Ledger row records Boss via OpenJarvis team chat. This manual assignment does not interrupt or automatically execute over current work. Restarting the dashboard clears unconfirmed proposals.

Build the dashboard image from the repository root with docker build -f boss-dashboard/Dockerfile -t iso-ai-agency:<release-tag> . and start it with the existing dashboard.env. Keep the OpenJarvis API private; do not expose port 8000 publicly.

## Google Sheets data

The application reads the existing eight-column `Ledger` as a read-only view of agency role executions. Manual dashboard assignments and worker stage rows use `Task Ledger`; ordinary manual rows remain unexecuted by the worker. The worker creates or updates these other tabs as needed:

- `Chat History` — saved dashboard chat messages.
- `Run Outputs` — final report data from completed worker runs.
- `Dashboard Archives` — run visibility archive/unarchive events.
- `Email Delivery` — separate cloud delivery statuses when email delivery is configured.
- `Council Activity` — append-only report revision phases, validation results, fingerprints, and customer report delivery status when the optional Council is enabled. The authenticated dashboard Reports area shows the latest Council events.

Do not rename/reorder existing tab headers after the application connects. `Task Ledger`, agency `Ledger`, and `Run Outputs` represent different records and should not be treated as interchangeable.

## Optional Railway deployment

The dashboard service uses this directory as its Railway Root Directory (`/boss-dashboard`) and runs `npm start`. Configure the private variables `BOSS_PASSWORD`, `SESSION_SECRET` (at least 32 characters), `GOOGLE_SPREADSHEET_ID`, and `GOOGLE_SERVICE_ACCOUNT_JSON`. Its health-check path is `/api/health`. The worker is a separate service with its own model configuration, optional Gmail intake, and persistent project Volume; see [CLOUD-WORKER.md](../CLOUD-WORKER.md).

Never commit passwords, service-account JSON, OAuth tokens, or private keys. Share the service-account email on the intended spreadsheet with Editor access.

## Local development (optional)

This section is for development or troubleshooting only. It does not start or control the Lightsail deployment. From this directory, configure a local environment and start a development instance:

```powershell
npm install
$env:BOSS_PASSWORD = "choose-a-long-private-password"
$env:SESSION_SECRET = "replace-with-at-least-32-random-characters"
$env:GOOGLE_SPREADSHEET_ID = "your-spreadsheet-id"
$env:GOOGLE_SERVICE_ACCOUNT_JSON = Get-Content "service-account.json" -Raw
npm start
```

Open `http://localhost:3000`. Keep the service-account file outside the repository. The service account needs the Sheets API enabled and Editor access to the spreadsheet.

## Chat and refresh behavior

Task summaries refresh while the page is visible. The current task snapshot is cached briefly across browsers; archive history and full-sheet chat context use separate caches. The UI may not show short-lived stages that begin and finish between polls.

**Ask the team** sends each submitted question to the private OpenJarvis API. The orchestrator receives only the configured dashboard tools and public web search; it cannot access shell, files, email sending, or worker execution. prepare_task creates a short-lived proposal. A separate exact CONFIRM <proposal_id> in the same chat queues a manual assignment. Confirmation is idempotent if the task was already written before a restart or lost response.

The workbook chat context can include `Ledger`, `Task Ledger`, `Chat History`, `Run Outputs`, `Dashboard Archives`, and `Email Delivery`. It reads existing tabs without creating missing ones. All rows are read, while evidence sent to the model is bounded per tab; row counts, unavailable tabs, and truncation are disclosed. Answers are prompted to cite tab names and source row numbers. Sheet content can be stale and cannot independently verify email delivery.

For Lightsail team chat, configure OPENJARVIS_BASE_URL, OPENJARVIS_API_KEY, OPENJARVIS_MODEL, and the same private OPENJARVIS_TOOL_TOKEN in the dashboard container and OpenJarvis service. Keep the worker log token separate. Never put keys in source files.

## Run history

Current shows the newest recorded run for each project plus all queued/running work. History contains superseded and manually archived runs. The run selector scopes metrics, cards, reports, tasks, CSV export, and new chat questions. Existing saved chats retain their original contents.

Use **Manage run history** to preview, archive, or restore eligible runs. Queued/running work is rejected by the server. Archive events are appended to `Dashboard Archives`; underlying task and execution rows remain intact. A run with a blocked stage remains blocked even if other stages completed. Archive/restore changes visibility only.

## Verification and limitations

Run dashboard tests from boss-dashboard with npm test and dashboard MCP protocol tests with python3 -m unittest discover -s test -p '*_test.py'. Tests cover API behavior and page interaction. A DOM-model interaction test is not a substitute for visual browser, accessibility, mobile, or live hosting verification. Verify the active deployment and use a separate test Sheet before testing archive mutations or worker flows. A dashboard health response confirms service availability, not Google Sheets connectivity or successful AI work.

