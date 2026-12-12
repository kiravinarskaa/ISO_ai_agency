import test from 'node:test';
import assert from 'node:assert/strict';
import { CHAT_TABS, readChatWorkbook, workbookEvidence } from '../sheet-chat-context.mjs';
test('reads every workbook tab discovered at runtime in one batch, including new quoted tab names', async () => {
  let calls = 0;
  const names = [...CHAT_TABS, "Customer's Notes"];
  const sheets = { spreadsheets: {
    get: async () => ({ data: { sheets: names.map(title => ({ properties: { title } })) } }),
    values: { batchGet: async ({ ranges }) => {
      calls++; assert.equal(ranges.length, 7);
      assert.equal(ranges.at(-1), "'Customer''s Notes'");
      return { data: { valueRanges: names.map(name => ({ values: [['Status'], [name === 'Email Delivery' ? 'sent' : name === "Customer's Notes" ? 'new request' : 'completed']] })) } };
    } },
  } };
  const snapshot = await readChatWorkbook(sheets, 'fake-book');
  const evidence = workbookEvidence(snapshot, 'Was email sent?');
  assert.equal(calls, 1);
  assert.equal(evidence.tabs.length, 7);
  assert.deepEqual(evidence.tabs[5].records[0], { row: 2, cells: ['sent'] });
  assert.equal(evidence.tabs[6].name, "Customer's Notes");
  assert.deepEqual(evidence.tabs[6].records[0], { row: 2, cells: ['new request'] });
  assert.equal(evidence.tabs[5].truncated, false);
});
test('missing and oversized data are disclosed, matching rows survive ranking', () => {
  const evidence = workbookEvidence({ tabs: [
    { name: 'Run Outputs', available: false, headers: [], rows: [] },
    { name: 'Ledger', available: true, headers: ['Details'], rows: [['needle'], ...Array.from({ length: 100 }, () => ['x'.repeat(1000)])] },
  ] }, 'needle');
  assert.equal(evidence.tabs[0].available, false);
  assert.equal(evidence.tabs[1].truncated, true);
  assert.equal(evidence.tabs[1].records[0].cells[0], 'needle');
});

test('latest and last questions prioritize newest source rows over older keyword matches', () => {
  const evidence = workbookEvidence({ tabs: [
    { name: 'Task Ledger', available: true, headers: ['Title', 'Updated At', 'Project ID'], rows: [
      ['Last run completed', '2026-11-06T11:52:23Z', 'OLD'],
      ['New Gmail inquiry', '2026-12-12T12:14:39Z', 'TODAY'],
    ] },
    { name: 'Chat History', available: true, headers: ['Speaker', 'Message'], rows: [['Assistant', 'The most recent run was from November.']] },
  ] }, 'What was the last run?');
  assert.equal(evidence.tabs[0].records[0].row, 3);
  assert.equal(evidence.tabs[0].records[0].cells[0], 'New Gmail inquiry');
  assert.equal(evidence.latestActivity[0].tab, 'Task Ledger');
  assert.equal(evidence.latestActivity[0].fields['Project ID'], 'TODAY');
  assert.equal(evidence.tabs[1].records.length, 0);
  assert.match(evidence.tabs[1].omittedForRecency, /not run evidence/);
});

