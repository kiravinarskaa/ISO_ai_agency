import test from 'node:test';
import assert from 'node:assert/strict';
import { createDashboardHandler } from '../server.mjs';

test('OpenJarvis internal tools require bearer auth and return bounded task metadata only', async t => {
  const previous = process.env.OPENJARVIS_TOOL_TOKEN;
  process.env.OPENJARVIS_TOOL_TOKEN = 'test-tool-token';
  t.after(() => previous === undefined ? delete process.env.OPENJARVIS_TOOL_TOKEN : process.env.OPENJARVIS_TOOL_TOKEN = previous);
  const tasks = [
    { taskId: 'one', employeeId: 'client-manager', projectId: 'Northvale', status: 'Blocked', title: 'Clarify scope', description: 'Ask the customer for the missing locations.', blockerReason: 'Need locations', resultLink: 'private-report.docx', emailBody: 'private' },
    { taskId: 'two', employeeId: 'project-manager', projectId: 'Other', status: 'Completed', title: 'Report', resultLink: 'private.docx' },
  ];
  const handler = createDashboardHandler({ loadTasks: async () => tasks, loadEvents: async () => [] });
  const request = async (url, method = 'GET', body, token = '') => {
    let status, value;
    await handler({ url, method, headers: { host: 'dashboard.test', authorization: token ? `Bearer ${token}` : '' },
      async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)); } },
    { headersSent: false, writeHead(code) { status = code; this.headersSent = true; }, end(data) { value = data; } });
    return { status, data: value ? JSON.parse(value) : null };
  };
  assert.equal((await request('/internal/openjarvis/team-tasks')).status, 401);
  const filtered = await request('/internal/openjarvis/team-tasks?employeeId=client-manager&status=Blocked', 'GET', null, 'test-tool-token');
  assert.equal(filtered.status, 200);
  assert.equal(filtered.data.tasks.length, 1);
  assert.equal(filtered.data.tasks[0].title, 'Clarify scope');
  assert.equal(JSON.stringify(filtered.data).includes('private'), false);
  const project = await request('/internal/openjarvis/project-records?projectId=Northvale', 'GET', null, 'test-tool-token');
  assert.deepEqual(project.data.tasks.map(task => task.taskId), ['one']);
  assert.equal((await request('/internal/openjarvis/team-tasks?employeeId=not-a-worker', 'GET', null, 'test-tool-token')).status, 400);
  const proposal = await request('/internal/openjarvis/task-proposals', 'POST', {
    conversationId: '11111111-1111-4111-8111-111111111111', turnId: '22222222-2222-4222-8222-222222222222',
    title: 'Review', description: 'Review the project.', employeeId: 'project-manager', priority: 'Normal',
  }, 'test-tool-token');
  assert.equal(proposal.status, 403);
});

