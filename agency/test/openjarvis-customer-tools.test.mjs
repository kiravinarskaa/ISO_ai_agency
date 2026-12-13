import test from "node:test";
import assert from "node:assert/strict";
import {
  CLARIFICATION_FIELDS,
  latestCustomerInquiry,
  customerInquiryView,
  validateCustomerClarification,
} from "../integrations/gmail/openjarvis-customer-tools.mjs";

const latest = { executionMode: "email-intake", projectId: "INTAKE-aaaaaaaaaaaaaaaaaaaaaaaa", taskId: "latest", updatedAt: "2026-12-13T10:00:00Z", title: "Inquiry", status: "Queued" };
const source = {
  messageId: "gmailMessage_123", threadId: "gmailThread_123", rfcMessageId: "<message@example.test>",
  sender: "private sender", senderAuthenticationVerified: true, contentStatus: "plain_text",
  subject: "Assessment question", bodyText: "Please advise.", attachments: [], attachmentsRequireReview: false,
};

test("latest inquiry ignores manual chat tasks and non-project rows", () => {
  const rows = [
    { ...latest, taskId: "older", projectId: "INTAKE-bbbbbbbbbbbbbbbbbbbbbbbb", updatedAt: "2026-12-12T10:00:00Z" },
    { ...latest, taskId: "manual", executionMode: "manual", updatedAt: "2026-12-14T10:00:00Z" },
    { ...latest, taskId: "invalid", projectId: "customer-1", updatedAt: "2026-12-15T10:00:00Z" },
    latest,
  ];
  assert.equal(latestCustomerInquiry(rows).taskId, "latest");
});

test("inquiry view bounds untrusted content and excludes sender address", () => {
  const view = customerInquiryView(latest, { ...source, bodyText: "x".repeat(12_010) }, { clarificationEnabled: true });
  assert.equal(view.bodyText.length, 12_000);
  assert.equal(view.bodyTruncated, true);
  assert.equal(view.senderVerified, true);
  assert.equal(JSON.stringify(view).includes("private sender"), false);
  assert.match(view.trustNotice, /untrusted/);
});

test("clarification permits only latest verified plain-text inquiry and approved fields", () => {
  assert.equal(validateCustomerClarification({
    projectId: latest.projectId, latestProjectId: latest.projectId, source,
    missingInformation: ["objective", "proposed scope", "operating locations", "source-backed client information"], clarificationEnabled: true,
  }), true);
  assert.deepEqual(CLARIFICATION_FIELDS, ["objective", "proposed scope", "operating locations", "source-backed client information"]);
  assert.equal(CLARIFICATION_FIELDS.length, 4);
});

test("clarification is held for stale, unverified, attachment-review, disabled, and unsupported requests", () => {
  const base = { projectId: latest.projectId, latestProjectId: latest.projectId, source, missingInformation: ["objective"], clarificationEnabled: true };
  for (const [patch, code] of [
    [{ latestProjectId: "INTAKE-bbbbbbbbbbbbbbbbbbbbbbbb" }, "INQUIRY_NOT_LATEST"],
    [{ source: { ...source, senderAuthenticationVerified: false } }, "CLARIFICATION_SOURCE_UNVERIFIED"],
    [{ source: { ...source, attachmentsRequireReview: true } }, "CLARIFICATION_ATTACHMENT_REVIEW"],
    [{ clarificationEnabled: false }, "CLARIFICATION_DISABLED"],
    [{ missingInformation: ["send me the entire email"] }, "CLARIFICATION_FIELDS_INVALID"],
    [{ missingInformation: [...CLARIFICATION_FIELDS, "objective"] }, "CLARIFICATION_FIELDS_INVALID"],
  ]) assert.throws(() => validateCustomerClarification({ ...base, ...patch }), { code });
});
