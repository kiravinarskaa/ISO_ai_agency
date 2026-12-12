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

export function workbookEvidence(snapshot, question) {
  if (!snapshot) return { available: false, reason: 'Workbook snapshot was not loaded.' };
  const terms = [...new Set(String(question || '').toLowerCase().match(/[\p{L}\p{N}-]{3,}/gu) || [])];
  const asksForLatest = /\b(latest|last|newest|today|current|yesterday|most recent)\b/i.test(String(question || ''));
  return { readAt: snapshot.readAt, scope: 'Entire configured workbook; independent of dashboard filters', tabs: snapshot.tabs.map(tab => {
    let remaining = 16_000;
    const ranked = tab.rows.map((cells, i) => ({ row: i + 2, cells, score: terms.reduce((sum, term) => sum + (JSON.stringify(cells).toLowerCase().includes(term) ? 1 : 0), 0) }))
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
      includedRows: records.length, truncated: records.length < tab.rows.length, records };
  }) };
}

