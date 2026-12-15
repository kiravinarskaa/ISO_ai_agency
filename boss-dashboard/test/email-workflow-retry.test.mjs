import test from 'node:test';
import assert from 'node:assert/strict';
import { validateEmailWorkflowRetry } from '../server.mjs';

const projectId = 'INTAKE-fcf83c14c08b1acc25dc0587';
const parentId = 'fc796d59-73a2-41a7-beef-0ed13ac92aad';
const parent = { taskId: parentId, projectId, status: 'Blocked', employeeId: 'client-manager', executionMode: 'email-intake-eight-agent' };

test('retry accepts only the matching blocked Client Manager email parent', () => {
  assert.equal(validateEmailWorkflowRetry([parent], projectId, parentId), '');
  assert.match(validateEmailWorkflowRetry([parent], projectId, '11111111-1111-4111-8111-111111111111'), /not blocked in this project/);
  assert.match(validateEmailWorkflowRetry([{ ...parent, status: 'Completed' }], projectId, parentId), /not blocked in this project/);
  assert.match(validateEmailWorkflowRetry([{ ...parent, employeeId: 'project-manager' }], projectId, parentId), /not blocked in this project/);
  assert.match(validateEmailWorkflowRetry([parent], 'OTHER-PROJECT', parentId), /exact staged intake project/);
});

test('retry is refused when another email workflow is queued or in progress', () => {
  const activeRetry = { taskId: 'active', projectId, status: 'Queued', executionMode: 'email-intake-eight-agent-retry' };
  assert.match(validateEmailWorkflowRetry([parent, activeRetry], projectId, parentId), /already has an active email workflow/);
});
