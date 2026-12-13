import test from "node:test";
import assert from "node:assert/strict";
import { validateManagementReport, MANAGEMENT_SECTIONS, FINDING_FIELDS, managementOutputTemplate, withExecutionSnapshot } from "../management-report-contract.mjs";

const validSections = () => MANAGEMENT_SECTIONS.map(title => "## " + title + "\nCustomer-facing source-grounded summary.").join("\n\n");
const conclusion = "\nThe company is not yet ready for certification because it has no formal ISMS. The evidence is based on client-reported information and the target date is June 2027.\n";
const recommendation = "\n1. Establish and approve the ISMS scope, policy, risk assessment, and Statement of Applicability.\n";
const noGaps = "\nNo material gaps are evidenced in the supplied materials.\n";
const finding = "\n### Gap 1 Formal ISMS not established\n" + FINDING_FIELDS.map(field => field + ": Source-grounded proposed response.").join("\n");

test("customer report requires a plain readiness conclusion and prioritized next steps", () => {
  const report = "# ISO readiness report\n\n" + validSections() + conclusion + recommendation + finding;
  assert.deepEqual(validateManagementReport(report), { valid: true, errors: [] });
});

test("readiness reports accept customer-specific dates without hardcoded timelines", () => {
  const report = "# ISO readiness report\\n\\n" + validSections() + conclusion.replace("June 2027", "July 2028") + recommendation + finding;
  assert.equal(validateManagementReport(report).valid, true);
});

test("internal run status and employee details are rejected", () => {
  const report = "# Report\n\n" + validSections() + conclusion + recommendation + noGaps + "\n## Execution status\n| project-manager | completed |";
  const result = validateManagementReport(report);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => /internal workflow/.test(error)));
  const leakedEmployee = validateManagementReport("# Report\\n\\n" + validSections() + conclusion + recommendation + finding + "\\nInternal note: project-manager completed.");
  assert.ok(leakedEmployee.errors.some(error => /internal workflow/.test(error)));
});

test("report must state its readiness outcome explicitly", () => {
  const report = "# Report\n\n" + validSections().replace("Customer-facing source-grounded summary.", "Customer-facing source-grounded summary.") + recommendation + noGaps;
  assert.ok(validateManagementReport(report).errors.some(error => /readiness conclusion/.test(error)));
});

test("finding must give evidence, impact, priority and an actionable recommendation", () => {
  const report = "# Report\n\n" + validSections() + conclusion + recommendation + finding.replace("Business impact: Source-grounded proposed response.", "");
  const result = validateManagementReport(report);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(error => /lacks Business impact/.test(error)));
});

test("template asks for customer outcome and excludes workflow performance", () => {
  const template = managementOutputTemplate();
  for (const title of MANAGEMENT_SECTIONS) assert.ok(template.includes("## " + title));
  for (const field of FINDING_FIELDS) assert.ok(template.includes(field));
  assert.match(template, /Do not include agent names\/statuses/);
  assert.doesNotMatch(template, /Execution status table/);
});

test("execution snapshot helper never appends a workflow snapshot", () => {
  const draft = "# Customer report\n\n## Readiness conclusion\nNot ready.\n";
  assert.equal(withExecutionSnapshot(draft, [{ employeeId: "council", status: "completed" }]), draft);
});
