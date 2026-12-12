// Kept as a display/test list for the standard workbook; reads use live metadata
// so new customer-created tabs are included without a code change.
export const CHAT_TABS = ['Ledger', 'Task Ledger', 'Chat History', 'Run Outputs', 'Dashboard Archives', 'Email Delivery'];

// One metadata read and one batch read for every tab in the workbook snapshot.
export async function readChatWorkbook(sheets, spreadsheetId) {
  const metadata = await sheets.spreadsheets.get({ spreadsheetId, fields: 'sheets.properties.title,sheets.properties.sheetId' });
  const names = [...new Set((metadata.data.sheets || []).map(s => s.properties?.title).filter(name => typeof name === 'string' && name.length))];
  const result = names.length ? await sheets.spreadsheets.values.batchGet({ spreadsheetId,
    ranges: names.map(name => "'" + name.replaceAll("'", "''") + "'"),
  }) : { data: { valueRanges: [] } };
  return { readAt: new Date().toISOString(), tabs: names.map((name, index) => {
    const values = result.data.valueRanges?.[index]?.values || [];
    return { name, available: true, headers: values[0] || [], rows: values.slice(1) };
  }) };
}

function latestActivity(snapshot) {
  const sourceTabs = new Set(['Ledger', 'Task Ledger', 'Run Outputs', 'Council Activity']);
  return snapshot.tabs.filter(tab => sourceTabs.has(tab.name)).flatMap(tab => {
    const timeColumns = tab.headers.map((header, index) => ({ header: String(header).trim().toLowerCase(), index }))
      .filter(item => ['timestamp', 'updated at', 'completion time'].includes(item.header));
    if (!timeColumns.length) return [];
    const rows = tab.rows.map((cells, index) => {
      const times = timeColumns.map(column => ({ value: String(cells[column.index] || ''), priority: column.header === 'updated at' ? 0 : column.header === 'timestamp' ? 1 : 2 }))
        .filter(time => Number.isFinite(Date.parse(time.value)))
        .sort((a, b) => a.priority - b.priority);
      const timestamp = times[0]?.value || '';
      return { row: index + 2, cells, timestamp, instant: Date.parse(timestamp) };
    }).filter(row => Number.isFinite(row.instant)).sort((a, b) => b.instant - a.instant);
    const latest = rows[0];
    if (!latest) return [];
    const safeField = /^(run[_ ]?id|project[_ ]?id|employee[_ ]?id|routine|execution[_ ]?status|artifact[_ ]?basename|validation[_ ]?status|task id|agent name|status|title|updated at|completion time|parent task id|timestamp|phase|reviewer|outcome code)$/i;
    const fields = {};
    tab.headers.forEach((header, index) => {
      if (safeField.test(String(header).trim())) fields[header] = String(latest.cells[index] || '').slice(0, 180);
    });
    return [{ tab: tab.name, row: latest.row, timestamp: latest.timestamp, fields }];
  }).sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
}

export function workbookEvidence(snapshot, question) {
  if (!snapshot) return { available: false, reason: 'Workbook snapshot was not loaded.' };
  const prompt = String(question || '');
  const terms = [...new Set(prompt.toLowerCase().match(/[\p{L}\p{N}-]{3,}/gu) || [])];
  const asksForLatest = /\b(latest|last|newest|today|current|yesterday|most recent)\b/i.test(prompt) && !/\b(chat|conversation|message|said|asked)\b/i.test(prompt);
  const asksLatestRun = asksForLatest && /\b(run|workflow|execution)\b/i.test(prompt);
  return { readAt: snapshot.readAt, scope: 'Entire configured workbook; independent of dashboard filters',
    ...(asksLatestRun ? { latestActivity: latestActivity(snapshot) } : {}), tabs: snapshot.tabs.map(tab => {
    // Old assistant replies are useful for questions about prior conversations,
    // but can anchor a latest-run answer to stale claims.
    const sourceRows = asksLatestRun && tab.name === 'Chat History' ? [] : tab.rows;
    let remaining = 16_000;
    const ranked = sourceRows.map((cells, i) => ({ row: i + 2, cells, score: terms.reduce((sum, term) => sum + (JSON.stringify(cells).toLowerCase().includes(term) ? 1 : 0), 0) }))
      // For recency questions, don't let an old row win just because it
      // repeats the query words. Newest source rows are the useful evidence.
      .sort(asksForLatest ? (a, b) => b.row - a.row : (a, b) => b.score - a.score || b.row - a.row);
    const records = [];
    for (const record of ranked) {
      const size = JSON.stringify(record.cells).length;
      if (size > remaining) continue;
      remaining -= size;
      records.push({ row: record.row, cells: record.cells });
    }
    return { name: tab.name, available: tab.available, headers: tab.headers, totalRows: tab.rows.length,
      includedRows: records.length, truncated: records.length < tab.rows.length, ...(asksLatestRun && tab.name === 'Chat History' ? { omittedForRecency: 'Prior chat messages are not run evidence.' } : {}), records };
  }) };
}

