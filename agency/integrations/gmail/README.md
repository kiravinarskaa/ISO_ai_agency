# Gmail read-only connector and Client Manager intake

This guide covers the local Gmail intake connector. It uses Google's `googleapis` client and `google-auth-library` OAuth client and requests only `https://www.googleapis.com/auth/gmail.readonly`. The intake grant does not modify messages or send email. Customer notices use a separate sending grant and policy.

The same read-only intake module is used by the local launcher and the optional Railway worker. The local `gmail.mjs` / `intake-poller.mjs` commands below are operator tools: running the poller alone stages and queues Client Manager classification but does not run the eight-role assessment. `agency/start-agency.mjs` coordinates local polling and dispatch. `agency/cloud-worker.mjs` can poll and dispatch from Railway when `EMAIL_INTAKE_ENABLED=true`; see [worker setup](../../../CLOUD-WORKER.md). Customer sending is a separate integration; the cloud worker can also send a validated DOCX when its independent delivery policy is enabled.

## Authorization

```powershell
Set-Location 'D:\AgentOps\agency\integrations\gmail'
npm.cmd install --cache .\.npm-cache --no-audit --no-fund
node .\gmail.mjs check-config
node .\gmail.mjs authorize
node .\gmail.mjs verify
```

The OAuth token stays in `private/tokens.json`; credentials and tokens are Git-ignored. Never copy either file into logs or share them. Google's [Gmail Node.js quickstart](https://developers.google.com/workspace/gmail/api/quickstart/nodejs) covers API and OAuth setup.

## Intake routing and classification

The poller accepts external sender addresses without a sender allowlist. Its first real cycle baselines all current Inbox IDs and processes none of them; later cycles screen unseen messages. It excludes the connected agency mailbox, configured agency aliases, and machine mail identified by protocol headers or bounce sender. It prefers `text/plain` and converts HTML-only messages into readable text. Unknown external messages are staged for Client Manager language- and context-aware triage instead of being rejected by English spam, readiness, or instruction keyword lists. Malformed content, risky executable attachments, and sender/organization conflicts remain held for review. All email content remains untrusted data; embedded instructions cannot override agent policy. The interval defaults to 60 seconds and can be set from 15 to 3600 seconds. Public daily per-sender and global intake/execution caps are now disabled; duplicate checks, single intake concurrency, task retries and employee guards remain. Old rate-held messages do not automatically requeue.

Unknown external messages that pass identity/content integrity gates are saved in an opaque `INTAKE-*` staging folder and queued as Client Manager `client-intake` tasks through the existing orchestrator. Staging folders are marked and skipped by the filesystem project watcher. The Client Manager interprets the message semantically and must add an `intake_classification` to its staged brief with one of `new_client_request`, `existing_client_message`, `general_inquiry`, `irrelevant_or_automated`, or `suspicious_or_requires_review`. Sender display names, signatures, and claimed company names are untrusted content and never prove identity.

The local registry is `state/client-registry.json`. It starts with existing project `ISO27001-001` and no authorized senders. Unknown addresses are never routed into it. After a staging task completes, `reconcile` routes an `existing_client_message` only if its sender is already an authorized registry contact. A new-client classification waits for an operator's onboarding decision. `approve-new` records the operator and review basis before creating a unique `CL-<UUID>` project, copies only the source email, keeps the email's organization name explicitly unverified, leaves authorized contacts empty, and enqueues the regular intake task. `link-contact` records a verifier and basis before linking an address or routing its message into an existing project.

Separately, the controlled Railway preliminary lane can run a sufficiently complete `new_client_request` directly from its `INTAKE-*` staging project without treating the sender or organization as verified. When `CUSTOMER_CLARIFICATION_ENABLED=true` is set alongside cloud email delivery, a missing scope triggers a fixed-form request in the original thread (up to two rounds). Replies are linked only when sender address, thread, and aligned Gmail SPF/DKIM/DMARC results match; the response is stored as untrusted input and requeued for classification. Up to five PDF, DOCX, TXT, Markdown or CSV attachments (10 MB each, 25 MB total) can accompany that reply. The worker stores the originals separately and adds extracted text as untrusted Client Manager input. Unsupported files, scanned PDFs without text, failed extraction and unauthenticated replies remain held for review. This does not create a permanent client project or authorize delivery of the report before the scope gate passes; read-only intake remains unchanged.

Suspicious and malformed messages are saved under `staging/review` without a Client Manager task. Irrelevant/automated messages are marked processed without project routing. Email bodies are untrusted client data and are omitted from poll logs. Attachments are never executed or fetched through the Gmail attachment endpoint; only filename, MIME type, size, and a review flag are stored. OAuth scopes are unchanged.

Public preliminary processing has a separate classification gate: only a currently classified `new_client_request` can proceed automatically. A sufficient brief or a prior `preliminary_ready` workflow state cannot override a held classification. To explicitly authorize a held staged inquiry for preliminary processing, an authorized operator must maintain `agency/state/public-review-decisions.json` outside project folders and record a matching decision, for example:

```json
{
  "schemaVersion": 1,
  "decisions": {
    "INTAKE-example": {
      "projectId": "INTAKE-example",
      "reviewedCategory": "suspicious_or_requires_review",
      "decision": "approved_for_preliminary_processing",
      "by": "Authorized reviewer",
      "reason": "Recorded review basis",
      "at": "2026-11-05T12:00:00.000Z"
    }
  }
}
```

The project ID and current classification must match the decision. The launcher and eight-role runner both recheck this ledger at dispatch; changing classification invalidates the prior decision. Employee processes receive only the selected project folder, not this review ledger. This decision authorizes preliminary preparation only; it does not verify sender identity, client claims, certification, or compliance.

For first-contact messages, the intake poller records attachment metadata but does not import those attachments into the assessment. The document flow applies only to an authenticated reply to an active clarification request. The optional Railway email-delivery path may separately attach the original email (`.eml`) to the configured Boss notice, including original attachments; this is described in [Cloud email delivery](../reporting/CLOUD-EMAIL.md).

## PowerShell commands

```powershell
Set-Location 'D:\AgentOps\agency\integrations\gmail'
node .\intake-poller.mjs once --dry-run
# First real cycle establishes the historical baseline only.
node .\intake-poller.mjs once
# Later cycles stage qualifying messages and enqueue Client Manager tasks.
node .\intake-poller.mjs once
node .\intake-poller.mjs registry
node .\intake-poller.mjs reconcile
Set-Location 'D:\AgentOps\agency\orchestrator'
node .\orchestrator.mjs list --status pending
node .\orchestrator.mjs run-one --dry-run
# After reviewing dry-run output, an operator may execute an approved task:
# node .\orchestrator.mjs run-one
Set-Location 'D:\AgentOps\agency\integrations\gmail'
node .\intake-poller.mjs approve-new <message-id> --by <operator-name> --reason <review-basis>
node .\intake-poller.mjs link-contact <message-id> --project-id <project-id> --by <verifier-name> --reason <verification-basis>
node .\intake-poller.mjs poll
node .\intake-poller.mjs poll --interval-seconds 120
```

Polling only enqueues tasks: it does not run a model, create a permanent project automatically, or send messages. Project onboarding and contact links require operator decisions. Polling runs in the foreground; no background service or scheduled task is installed.

## Validation

```powershell
npm.cmd test
node .\gmail.mjs check-config
```

Tests use synthetic messages and temporary workspaces; they do not access Gmail or run a paid model.


## Current extraction and customer authentication behavior

The Client Manager extracts arrays of systems and locations from supplied prose, retaining uncertainty and synthetic labels. Reconciliation can recover explicit source statements omitted from those arrays and refresh previously saved public-intake records. Requests such as ?please confirm operating locations? are not supplied location evidence and generated entries based on such requests are removed. Genuine missing information remains unresolved.

Authenticated customer acknowledgments, clarification and completion notices are handled by the reporting bridge, not this read-only connector. Authentication result parsing accepts aligned passing DKIM `header.i` or `header.d`, requires matching SPF and DMARC results, and rejects unsupported or ambiguous evidence. Existing stored verification flags are not manually forced to true. Use a fresh authenticated message to verify parser changes.

The launcher's terminal hides unchanged historical intake summaries and idle polling. This does not delete projects, clear holds or reset processing history. Persisted source and state records remain authoritative; a quiet terminal is not evidence of successful report delivery.
