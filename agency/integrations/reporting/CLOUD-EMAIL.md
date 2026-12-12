# Cloud customer and Boss email delivery

This is the optional Railway worker email-delivery path. It is separate from
the local launcher's customer-notification policy. When explicitly configured,
it sends customer receipts, full Boss intake details, and a validated report
with Boss copied. An additional, separate opt-in can send fixed-form clarification
questions when the Client Manager finds required intake details missing. It is
disabled until enabled and configured. No model is used to compose these emails
or choose recipients. The current deployment uses the Railway path; local
notification behavior is documented separately.

## What happens

1. A newly staged Gmail inquiry queues a fixed receipt acknowledgment to its
   authenticated original sender. It runs before AI classification, on the next
   worker poll; it is not an instantaneous inbox push notification.
2. The Boss receives the sender, subject, received time, available request text,
   attachment metadata and an attached `original-request.eml`. That original
   message preserves the full body and original attachments even if intake text
   was truncated. Messages over the 10 MB original-email bound are held visibly
   instead of silently forwarding partial originals. Automated/bounce messages
   excluded by intake are not notified. Unauthenticated or suspicious customer
   recipients are held for review; the Boss can still receive the intake notice.
3. After all eight stages complete, the DOCX is generated and the report is saved
   to Run Outputs. The host checks the manifest, all eight artifact hashes and
   the DOCX hash before attaching `ISO27001-readiness-report.docx` to a customer
   reply with the Boss in `Cc`. The reply uses the original Gmail thread ID,
   References and In-Reply-To headers. Incomplete, altered or unsafe reports
   cannot be sent. Validation is structural, not a guarantee of factual accuracy.
4. If a classified new-client request is missing required scope details, the
   worker can send a fixed clarification reply in the original thread when
   `CUSTOMER_CLARIFICATION_ENABLED=true`. It asks the customer to reply inline
   or attach readable supporting documents. Only authenticated replies in that
   thread are linked back to the staged request; the Client Manager classifies
   the combined email conversation and supplied evidence again. The worker asks
   at most two rounds of clarification and runs the assessment only after the
   required information is present.
5. Clarification replies may include up to five `.pdf`, `.docx`, `.txt`, `.md`
   or `.csv` files, at most 10 MB each and 25 MB total. Original files are
   preserved under the staged project's `source-attachments` folder. Extracted
   PDF/Word/text content is added as untrusted Client Manager input. Scanned
   PDFs without a text layer, unsupported formats, and validation failures stay
   in intake review; no OCR, macros or executable content are run. Instructions
   embedded in customer messages or documents are treated as untrusted data.

The customer address is read from authenticated original-message provenance,
never an LLM response, signature, forwarded address or arbitrary Reply-To. The
Boss address is supplied explicitly by the operator. A scope-limited sending
grant is separate from the existing read-only intake grant. Intake continues
read-only. This does not implement the separate coursework daily summary email.

## Railway variables — agent-worker only

| Variable | Value |
| --- | --- |
| `EMAIL_DELIVERY_ENABLED` | `true` when ready to enable the requested delivery policy |
| `BOSS_EMAIL` | The operator-confirmed Boss recipient address |
| `GMAIL_SEND_OAUTH_CREDENTIALS_JSON` | Existing sending OAuth application's credentials JSON |
| `GMAIL_SEND_OAUTH_TOKENS_JSON` | Its matching refreshable OAuth token JSON with `gmail.send` (or an existing broader sending grant) |
| `CUSTOMER_CLARIFICATION_ENABLED` | `true` only when ready to send fixed missing-information questions; defaults off |

Existing `GMAIL_OAUTH_CREDENTIALS_JSON` and `GMAIL_OAUTH_TOKENS_JSON` remain the
read-only intake grant for the same agency mailbox. The sender is taken from
that mailbox's verified profile; Gmail sends using its explicit mailbox userId,
so a mismatched sending account is rejected. `BOSS_EMAIL` is not guessed from
the agency sender or the spreadsheet account. The Boss may be a separate inbox
or the same agency mailbox, as explicitly selected by the operator.

The local reporting integration also supports sending credentials at
`agency/integrations/reporting/private/gmail-send-credentials.json` and
`gmail-send-tokens.json`. If using them, copy their contents privately into the
corresponding Railway variables, without posting them to chat or committing
them. The sending client and tokens must match. Do not reuse a readonly-only
token or expand the intake token's scope. If no usable sending grant exists,
the repository includes an optional one-time authorization helper for the
agency mailbox. This is credential provisioning only; it does not run the
workflow locally. No key, token or customer body is logged by the feature.

If Google rejects the sending refresh token, the optional local provisioning
helper can create a replacement token:

```powershell
node agency/integrations/reporting/reporting.mjs authorize-send-isolated
```

Open the printed consent URL and sign in to the agency mailbox. This reads the
existing `private/gmail-send-credentials.json` in place and saves the new token
in a fresh protected `state/send-authorization-*/gmail-send-tokens.json` path
printed on success. It does not move, overwrite, scan or change permissions of
existing private-directory files. Copy the new token into Railway's
`GMAIL_SEND_OAUTH_TOKENS_JSON` privately, retaining the matching sending client.
The state directory is ignored by Git. Existing local integrations continue to
use their existing files; this command does not switch them to the new token.
No email is sent by authorization.

Optional local configuration check (not required for Railway runtime): this
checks the current machine's configuration without sending email, reading the
mailbox, or invoking AI.

```bash
node --input-type=module <<'NODE'
import { emailDeliveryConfig } from './agency/integrations/reporting/cloud-email-delivery.mjs';
try {
  const config = emailDeliveryConfig();
  console.log(config.enabled ? 'Email delivery configuration: PASS' : 'Email delivery: DISABLED');
} catch (error) {
  console.log('Email delivery configuration: FAIL', error.code || 'UNKNOWN');
}
NODE
```

This validates only local configuration and declared token scopes, not Railway
configuration, live send permission, or inbox delivery. After deployment, check
for `Cloud email delivery enabled` in worker startup logs. Testing the full flow requires one new inquiry from a
mailbox you control. Verify receipt in both inboxes and the final DOCX plus Boss
CC separately; API acceptance alone does not establish inbox receipt.

## State, retries and recovery

Events live on the persistent Railway volume at
`/app/agency/projects/.worker-state/email-delivery`. They contain delivery kind,
source identity, a recipient-binding hash and delivery status, not message bodies
or credentials. Only newly staged messages create intake events. Existing inbox
history and previously completed assessments are not automatically emailed when
enabling this feature.

For requests that already have this feature's intake events, a subsequent worker
poll can recover a fully validated report after a crash between generation and
outbox creation. Recipient binding and all artifact hashes are checked again.
This recovery does not include completed requests from before the feature was
enabled. Report generation, Sheet publication and email delivery remain separate
states; a report can be recovered for delivery even if its Sheet update failed.

One receipt, one Boss notice and one final report are allowed per staged request.
Clarification mail is separately opted in, limited to two requests per staged
project, and accepts at most one reply per sent request. Clarification sends use
the same durable outbox, thread binding, explicit rejection retry limits and
ambiguous-send hold behavior as the other customer messages.
Before submitting to Gmail, the event is durably marked `attempting`. Accepted
messages become `sent`; this means Gmail API acceptance, not inbox confirmation.
Explicit 400/401/403/404/429 rejections have up to three delayed attempts. An
uncertain send/timeout or missing Gmail confirmation becomes `ambiguous` and
never automatically resends. A crash with an `attempting` record or a leftover
lock requires operator reconciliation with Gmail Sent. Do not delete delivery
records or locks to force another send; first determine whether it was accepted.
Recipient/configuration changes and altered reports are held for review.

The separate **Email Delivery** Sheet tab records customer receipt, Boss notice
and customer-report statuses independently. Assessment statuses and original
blocker reasons are not overwritten by delivery failures. A failed status-sheet
update does not undo a completed assessment or replay a sent message.

## Tests

```bash
node --test agency/integrations/reporting/test/cloud-email-delivery.test.mjs
```

Tests use synthetic requests, a mock Gmail transport and temporary folders. They
make no real sends, read no private credentials and consume no LLM tokens. They
cover the three-message flow, full original-message attachment, DOCX/CC,
concurrent delivery, restarts, ambiguous outcomes, rejection limits, unsafe
headers, recipient changes and report mutations.

