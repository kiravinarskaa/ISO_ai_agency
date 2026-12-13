import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCloudEmailDelivery } from "../integrations/reporting/cloud-email-delivery.mjs";

test("OpenJarvis clarification flush sends only the requested project and event kind", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "email-clarification-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const projectsRoot = path.join(root, "projects");
  const stateRoot = path.join(root, "state");
  const projectId = "INTAKE-aaaaaaaaaaaaaaaaaaaaaaaa";
  const projectRoot = path.join(projectsRoot, projectId);
  fs.mkdirSync(path.join(projectRoot, "client-input"), { recursive: true });
  fs.mkdirSync(path.join(projectRoot, "working"), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, "project.json"), JSON.stringify({
    projectType: "intake-staging", projectId, messageId: "gmailMessage_1",
  }));
  fs.writeFileSync(path.join(projectRoot, "client-input", "gmail-intake.json"), JSON.stringify({
    messageId: "gmailMessage_1", threadId: "gmailThread_1", rfcMessageId: "<original@example.test>",
    senderEmail: "customer@example.test", senderAuthenticationVerified: true,
    deterministicClassification: { category: "general_inquiry" }, subject: "Assessment request",
  }));
  fs.writeFileSync(path.join(projectRoot, "working", "client-brief.json"), JSON.stringify({
    intake_classification: { category: "general_inquiry" },
  }));
  const sent = [];
  const delivery = createCloudEmailDelivery({
    projectsRoot, stateRoot,
    config: { enabled: true, customerClarificationEnabled: true, boss: "boss@example.test" },
    transportFactory: async () => ({ from: "agency@example.test", send: async message => { sent.push(message); return "sent-id"; } }),
  });
  delivery.queueIntake(projectId);
  assert.deepEqual(delivery.queueClarification(projectId, ["objective"]), { outcome: "queued", sequence: 1 });
  const results = await delivery.flush({ projectId, kinds: ["customer-clarification"] });
  assert.equal(sent.length, 1);
  assert.equal(results.length, 1);
  assert.equal(results[0].kind, "customer-clarification");
  assert.equal(results[0].status, "sent");
  const mime = Buffer.from(sent[0].raw, "base64url").toString();
  const bodyPart = mime.match(/Content-Transfer-Encoding: base64\\r\\n\\r\\n([A-Za-z0-9+\\/=\\r\\n]+)\\r\\n--/);
  assert.ok(bodyPart);
  assert.match(Buffer.from(bodyPart[1].replace(/\\s/g, ""), "base64").toString(), /What would you like the review to help you achieve/);
  assert.deepEqual(delivery.status(projectId).states, {
    "customer-clarification": "sent",
    "customer-receipt": "pending",
    "boss-intake": "pending",
  });
});
