import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const intakeSkill = fs.readFileSync(path.join(repoRoot, "client-manager/routines/client-intake/SKILL.md"), "utf8");

test("exploratory requests for agency assessment help remain new client requests and ask for missing scope", () => {
  assert.match(intakeSkill, /not whether they have already committed to buying/i);
  assert.match(intakeSkill, /what the work involves, how long it takes, or what information is needed/i);
  assert.match(intakeSkill, /Use `general_inquiry` for questions.*do not ask the agency to perform or scope work/i);
  assert.match(intakeSkill, /wait for an authenticated reply before starting assessment work/i);
});
