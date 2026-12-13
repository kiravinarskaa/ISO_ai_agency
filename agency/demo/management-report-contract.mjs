/** Customer-facing readiness report contract. Operational workflow data stays in the internal run manifest. */
export const MANAGEMENT_SECTIONS = [
  "Executive summary",
  "Readiness conclusion",
  "Scope and evidence reviewed",
  "Key gaps and business impact",
  "Prioritized recommendations",
  "Suggested next steps",
  "Limitations and assumptions",
];
export const FINDING_FIELDS = [
  "Evidence and confidence",
  "Gap",
  "Business impact",
  "Recommended action",
  "Priority",
  "Suggested owner",
  "Suggested target",
];

/** Validate a concise customer report that answers readiness and what to do next. */
export function validateManagementReport(text) {
  const errors = [];
  for (const title of MANAGEMENT_SECTIONS) {
    const heading = new RegExp("^## " + title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "im");
    if (!heading.test(text)) errors.push("missing customer report section: " + title);
  }
  if (!/not ready|not yet ready|partially ready|ready for certification|readiness cannot yet be determined/i.test(text))
    errors.push("state a plain-language readiness conclusion");
  if (!/June 2027|not provided|not specified|not confirmed|unknown|unverified/i.test(text))
    errors.push("state the evidence or timeline limitation");
  if (/##\\s+(?:Execution status|Employee contributions|Metrics and limitations)\\b|employeeId|council review|workflow status manifest/i.test(text))
    errors.push("remove internal workflow performance details from the customer report");
  const findings = text.split(/^### (?:Gap|Finding)\\s+[^\\n]+/im).slice(1);
  for (let i = 0; i < findings.length; i++) {
    const block = findings[i].split(/^## /m)[0];
    for (const field of FINDING_FIELDS) {
      const pattern = new RegExp("^[ \\t]*(?:[-*][ \\t]+)?(?:\\*\\*" + field + ":\\*\\*|\\*\\*" + field + "\\*\\*:|" + field + ":)[ \\t]*(.*)$", "i");
      const present = block.split(/\\r?\\n/).some(line => {
        const match = line.match(pattern);
        return match && match[1].replace(/\\*|\\x60|_/g, "").trim().length > 0;
      });
      if (!present) errors.push("gap " + (i + 1) + " lacks " + field);
    }
  }
  if (!findings.length && !/no material gaps are evidenced/i.test(text))
    errors.push("summarize evidence-based gaps or explicitly state none are evidenced");
  if (!/## Prioritized recommendations[\\s\\S]*?\\S[\\s\\S]*?## Suggested next steps/i.test(text))
    errors.push("include actionable prioritized recommendations");
  return { valid: errors.length === 0, errors };
}

/** Retained as an identity helper for compatibility; never appends workflow state. */
export function withExecutionSnapshot(text) {
  return String(text);
}

export function managementOutputTemplate() {
  return [
    "Customer report requirements. Keep it concise, direct, and useful to the customer. Do not include agent names/statuses, Council feedback, workflow execution, run IDs, internal artifacts, or metrics about the AI team.",
    "# ISO/IEC 27001 readiness report",
    ...MANAGEMENT_SECTIONS.flatMap(title => ["## " + title, "<Replace with concise evidence-grounded customer-facing content.>"]),
    "Under Readiness conclusion, choose and explain one: Not ready, Not yet ready, Partially ready, Ready to proceed to certification audit, or Cannot yet determine from available evidence. Never guarantee certification; readiness is not a certification decision.",
    "Under Scope and evidence reviewed, summarize the requested scope and distinguish client-reported facts from documents or records actually reviewed. Under Key gaps, explain practical business impact. Under Prioritized recommendations, number the most important actions in order. For each gap use a short level-three heading and these labels: Evidence and confidence; Gap; Business impact; Recommended action; Priority; Suggested owner; Suggested target. Mark targets and owners as proposals.",
    "State the next evidence or client input needed in one concise consolidated list. If evidence was not supplied, say what could not be verified and how that limits the conclusion.",
    "Never include internal workflow performance, employee contributions, run timing, validation status, execution status, blocked/failed worker details, or Council review. Do not reproduce raw emails, credentials, or personal data. Do not claim certification or audit conformity.",
  ].join("\n\n");
}

export const MANAGEMENT_INSTRUCTION = `Use exactly these customer-facing level-two headings: ${MANAGEMENT_SECTIONS.join("; ")}. Write for the customer, not the agency's internal team. Lead with a direct readiness conclusion and explain the basis. Distinguish client-reported statements from evidence actually reviewed. Use only supplied files; cite source filenames. Identify the most important readiness gaps and explain their business impact. Give a short, ordered, actionable recommendation list and practical next steps. If a recommendation depends on missing evidence, state exactly what evidence would resolve the uncertainty. State limitations plainly. Never invent facts, controls, evidence, scores, owners, or dates. Owners and targets are proposals. Do not mention employees, agent contributions, Council, workflow statuses, run IDs, execution performance, internal artifacts, or AI process details. Do not claim certification or audit conformity.`;
