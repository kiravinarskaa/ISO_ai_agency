/** Customer-facing readiness report contract. Operational workflow data stays in the internal run manifest. */
export const MANAGEMENT_SECTIONS = [
  "Executive summary", "Readiness conclusion", "Scope and evidence reviewed",
  "Key gaps and business impact", "Prioritized recommendations",
  "Suggested next steps", "Limitations and assumptions",
];
export const FINDING_FIELDS = [
  "Evidence and confidence", "Gap", "Business impact", "Recommended action",
  "Priority", "Suggested owner", "Suggested target",
];

export function validateManagementReport(text) {
  const errors = [];
  const lines = text.split("\n");
  for (const title of MANAGEMENT_SECTIONS) {
    if (!lines.some(line => line.trim() === "## " + title))
      errors.push("missing customer report section: " + title);
  }
  const lower = text.toLowerCase();
  if (!["not ready", "not yet ready", "partially ready", "ready for certification", "readiness cannot yet be determined"].some(value => lower.includes(value)))
    errors.push("state a plain-language readiness conclusion");
  const limitationIndex = lines.indexOf("## Limitations and assumptions");
  if (limitationIndex < 0 || !lines.slice(limitationIndex + 1).some(line => line.trim()))
    errors.push("state evidence limitations and assumptions");
  if (["## execution status", "## employee contributions", "## metrics and limitations", "employeeid", "council review", "workflow status manifest", "client-manager", "isms-readiness-planner", "requirements-evidence-specialist", "technical-controls-analyst", "security-awareness-specialist", "corrective-action-specialist", "readiness-metrics-analyst", "project-manager"].some(value => lower.includes(value)))
    errors.push("remove internal workflow performance details from the customer report");

  const findings = [];
  let current = null;
  for (const line of lines) {
    if (line.startsWith("## ")) {
      if (current) findings.push(current);
      current = null;
    }
    if (/^### (?:Gap|Finding)\s+\d+/i.test(line)) {
      if (current) findings.push(current);
      current = [];
      continue;
    }
    if (current) current.push(line);
  }
  if (current) findings.push(current);
  for (let i = 0; i < findings.length; i++) {
    const block = findings[i];
    for (const field of FINDING_FIELDS) {
      const pattern = new RegExp("^[ \\t]*(?:[-*][ \\t]+)?(?:\\*\\*" + field + ":\\*\\*|\\*\\*" + field + "\\*\\*:|" + field + ":)[ \\t]*(.*)$", "i");
      const present = block.some(line => {
        const match = line.match(pattern);
        return match && match[1].replace(/[*_`]/g, "").trim().length > 0;
      });
      if (!present) errors.push("gap " + (i + 1) + " lacks " + field);
    }
  }
  if (!findings.length && !lower.includes("no material gaps are evidenced"))
    errors.push("summarize evidence-based gaps or explicitly state none are evidenced");
  const recIndex = lines.indexOf("## Prioritized recommendations");
  const nextIndex = lines.indexOf("## Suggested next steps");
  if (recIndex < 0 || nextIndex <= recIndex || !lines.slice(recIndex + 1, nextIndex).some(line => line.trim()))
    errors.push("include actionable prioritized recommendations");
  return { valid: errors.length === 0, errors };
}

/** Compatibility helper retained for callers; it never appends workflow state. */
export function withExecutionSnapshot(text) { return String(text); }

export function managementOutputTemplate() {
  return [
    "Customer report requirements. Keep it concise, direct, and useful to the customer. Do not include agent names/statuses, Council feedback, workflow execution, run IDs, internal artifacts, or metrics about the AI team.",
    "# ISO/IEC 27001 readiness report",
    ...MANAGEMENT_SECTIONS.flatMap(title => ["## " + title, "<Replace with concise evidence-grounded customer-facing content.>"]),
    "Under Readiness conclusion, choose and explain one: Not ready, Not yet ready, Partially ready, Ready to proceed to certification audit, or Cannot yet determine from available evidence. Never guarantee certification; readiness is not a certification decision.",
    "Under Scope and evidence reviewed, summarize the requested scope and distinguish client-reported facts from documents or records actually reviewed. Under Key gaps, explain practical business impact. Under Prioritized recommendations, number the most important actions in order. For every evidence-supported gap, use an exact Markdown heading such as \"### Gap 1: Short title\" with sequential numbering, then include these exact labels: Evidence and confidence; Gap; Business impact; Recommended action; Priority; Suggested owner; Suggested target. Mark targets and owners as proposals. If no material gaps are evidenced, include the exact sentence \"No material gaps are evidenced\" and explain unavailable evidence separately.",
    "Under Limitations and assumptions, include a direct statement that this preliminary assessment relies on client-provided information and documents; controls were not independently tested unless the evidence explicitly demonstrates testing, so operating effectiveness is not verified. Under Prioritized recommendations, always provide at least one numbered, concrete next action when the evidence is incomplete (for example, agree the ISMS scope, perform the information-security risk assessment, and document and approve the risk-treatment plan); label it as a proposed next step and never imply it is already done. State the next evidence or client input needed in one concise consolidated list. If evidence was not supplied, say what could not be verified and how that limits the conclusion.",
    "Never include internal workflow performance, employee contributions, run timing, validation status, execution status, blocked/failed worker details, or Council review. Do not reproduce raw emails, credentials, or personal data. Do not claim certification or audit conformity.",
  ].join("\n\n");
}

export const MANAGEMENT_INSTRUCTION = [
  "Use exactly these customer-facing level-two headings: " + MANAGEMENT_SECTIONS.join("; ") + ".",
  "Write for the customer, not the agency's internal team. Lead with a direct readiness conclusion and explain the basis.",
  "Distinguish client-reported statements from evidence actually reviewed. Use only supplied files and identify evidence in customer-readable terms, never by internal working filename or path.",
  "Identify the most important readiness gaps and explain their business impact. Give a short, ordered, actionable recommendation list and practical next steps.",
  "If a recommendation depends on missing evidence, state exactly what evidence would resolve the uncertainty. State limitations plainly.",
  "Never invent facts, controls, evidence, scores, owners, or dates. Owners and targets are proposals.",
  "Do not mention employees, agent contributions, Council, workflow statuses, run IDs, execution performance, internal artifacts, or AI process details. Do not claim certification or audit conformity.",
].join(" ");
