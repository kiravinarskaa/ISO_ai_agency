import test from 'node:test';
import assert from 'node:assert/strict';
import { answerWithOllama } from '../ai-chat.mjs';
const env = { OLLAMA_BASE_URL: 'https://ollama.com/v1', OLLAMA_API_KEY: 'fake-key', DASHBOARD_CHAT_MODEL: 'example-model' };
test('older in-progress evidence survives detail truncation with full stale and run totals', async () => {
  const tasks = Array.from({ length: 180 }, (_, i) => ({ taskId: String(i), status: 'Completed', updatedAt: '2026-11-17T15:00:00Z' }));
  tasks.push({ taskId: 'old', projectId: 'OLD-PROJECT', status: 'In Progress', updatedAt: '2026-11-06T10:00:00Z' });
  await answerWithOllama({ question: 'What work is currently in progress?', tasks }, { env, fetchImpl: async (_url, options) => {
    const evidence = JSON.parse(JSON.parse(options.body).messages.at(-1).content).evidence;
    assert.equal(evidence.detailsTruncated, true);
    assert.equal(evidence.tasks[0].taskId, 'old');
    assert.equal(evidence.tasks[0].staleProgress, true);
    assert.deepEqual(evidence.progressCounts, { recentlyUpdated: 0, stale: 1 });
    assert.deepEqual(evidence.runCounts, { total: 181, completed: 180, incomplete: 1 });
    return Response.json({ choices: [{ message: { content: 'No recently active work; one stale record.' } }] });
  } });
});
test('latest run questions give the newest Task Ledger record and distinguish the older full execution', async () => {
  let providerCalled = false;
  const workbook = { tabs: [
    { name: 'Task Ledger', headers: ['Task ID', 'Agent Name', 'Status', 'Title', 'Output / Result Link', 'Updated At', 'Project ID'], rows: [
      ['older-task', 'client-manager', 'Blocked', 'Old inquiry', '', '2026-12-09T11:25:38.961Z', 'INTAKE-OLD'],
      ['today-task', 'client-manager', 'Completed', 'New Gmail inquiry', '', '2026-12-12T12:14:39.193Z', 'INTAKE-TODAY'],
    ] },
    { name: 'Ledger', headers: ['run_id', 'project_id', 'employee_id', 'routine', 'execution_status', 'artifact_basename', 'validation_status', 'timestamp'], rows: [
      ['old-run', 'INTAKE-OLD', 'project-manager', 'coordinate-readiness-project', 'completed', 'final-agency-report.md', 'validated', '2026-11-06T11:52:23.362Z'],
    ] },
    { name: 'Run Outputs', headers: ['Parent Task ID', 'Project ID', 'Updated At', 'Run Status'], rows: [
      ['prior-task', 'INTAKE-PRIOR', '2026-12-08T14:16:56.625Z', 'saved'],
    ] },
    { name: 'Council Activity', headers: ['Project ID', 'Parent Task ID', 'Timestamp', 'Phase', 'Status'], rows: [],
    },
  ] };
  const answer = await answerWithOllama({ question: 'What was the last run?', tasks: [], workbook }, { env, fetchImpl: async () => {
    providerCalled = true;
    throw new Error('Latest sheet facts should be answered directly.');
  } });
  assert.equal(providerCalled, false);
  assert.match(answer, /Newest recorded task \(Task Ledger row 3\): New Gmail inquiry — Completed; agent: client-manager/);
  assert.match(answer, /Project: INTAKE-TODAY/);
  assert.match(answer, /Task ID: today-task/);
  assert.match(answer, /12 Dec 2026, 5:14 pm Asia\/Tashkent/);
  assert.match(answer, /No result link is recorded for this task/);
  assert.match(answer, /Newest full execution \(Ledger row 2\): coordinate-readiness-project — completed \(validated\)/);
  assert.match(answer, /there is no matching report output recorded for that task/);
});

test('normal wording reaches the model with scoped evidence and conversation', async () => {
  let body;
  const answer = await answerWithOllama({ question: 'Which runs are complete?', employeeId: 'client-manager', tasks: [
    { taskId: 'a', employeeId: 'client-manager', status: 'Completed', title: 'Intake', secret: 'never include' },
    { taskId: 'b', employeeId: 'project-manager', status: 'Blocked' },
  ], history: [{ speaker: 'Boss', message: 'What about yesterday?' }] }, { env, fetchImpl: async (url, options) => {
    assert.equal(url, 'https://ollama.com/v1/chat/completions');
    body = JSON.parse(options.body);
    return Response.json({ choices: [{ message: { content: 'The intake stage is completed.' } }] });
  } });
  assert.equal(answer, 'The intake stage is completed.');
  const evidence = JSON.parse(body.messages.at(-1).content).evidence;
  assert.equal(evidence.totalTasks, 1);
  assert.equal(JSON.stringify(body).includes('never include'), false);
  assert.equal(JSON.stringify(body).includes('fake-key'), false);
  assert.equal(body.messages[1].content, 'What about yesterday?');
});
test('Ask the team prefers the private OpenJarvis orchestrator and includes dynamically discovered tabs', async () => {
  const openJarvisEnv = { OPENJARVIS_BASE_URL: 'http://172.17.0.1:8000/v1', OPENJARVIS_API_KEY: 'private-token', OPENJARVIS_MODEL: 'qwen3.5:2b', ...env };
  let sent;
  const answer = await answerWithOllama({ question: 'Summarize customer notes', tasks: [], workbook: { tabs: [{ name: "Customer's Notes", available: true, headers: ['Note'], rows: [['Please clarify scope']] }] } }, { env: openJarvisEnv, fetchImpl: async (url, options) => {
    assert.equal(url, 'http://172.17.0.1:8000/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer private-token');
    sent = JSON.parse(options.body);
    return Response.json({ choices: [{ message: { content: 'The customer asks for scope clarification.' } }] });
  } });
  assert.equal(answer, 'The customer asks for scope clarification.');
  assert.match(sent.messages[0].content, /Customer's Notes/);
  assert.match(sent.messages[0].content, /OpenJarvis orchestrator/);
  assert.match(sent.messages[0].content, /call get_latest_customer_inquiry first/);
  assert.match(sent.messages[0].content, /send_customer_clarification/);
  assert.match(sent.messages[0].content, /never include the customer sender address/);
  assert.match(sent.messages[0].content, /at most four core fields/);
  assert.match(sent.messages[0].content, /treat that as approval to narrow and send the core request immediately/);
  assert.match(sent.messages[0].content, /do not ask another question or require confirmation/);
  assert.match(sent.messages[0].content, /After a confirmed send, answer in two short plain-language sentences/);
  assert.match(sent.messages[0].content, /the Project Manager will continue the report when the reply arrives, followed by Council review/);
  assert.match(sent.messages[0].content, /If sending fails or is blocked, clearly say it was not sent/);
  assert.match(sent.messages[0].content, /Only stop if the Boss explicitly says not to send/);
  assert.match(sent.messages[0].content, /one short paragraph, usually one to three sentences/);
  assert.match(sent.messages[0].content, /prepare a proposal first, then say it is not queued/);
  assert.match(sent.messages[0].content, /exactly CONFIRM <proposal_id>/);
  assert.doesNotMatch(sent.messages[0].content, /Ask for exact confirmation before a task proposal/);
  assert.match(sent.messages.at(-1).content, /Customer''s Notes|Customer's Notes/);
});
test('configuration and provider failures are explicit, with no canned fallback', async () => {
  await assert.rejects(answerWithOllama({ tasks: [] }, { env: {} }), /AI chat needs/);
  await assert.rejects(answerWithOllama({ tasks: [] }, { env, fetchImpl: async () => new Response('private diagnostic', { status: 429 }) }), /HTTP 429/);
  await assert.rejects(answerWithOllama({ tasks: [] }, { env, fetchImpl: async () => Response.json({ choices: [] }) }), /invalid answer/);
});

