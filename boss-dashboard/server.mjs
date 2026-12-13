import crypto from "node:crypto";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { executionLedgerToTasks } from "./execution-ledger.mjs";
import { taskAnswer } from "./task-answers.mjs";
import { createReadCache } from "./read-cache.mjs";
import { answerWithOllama } from "./ai-chat.mjs";
import { readChatWorkbook } from "./sheet-chat-context.mjs";
import { readTaskSnapshot } from "./task-snapshot.mjs";
const workbookReads = createReadCache({ ttl: 60_000 });
const tabChecks = createReadCache({ ttl: 600_000 });
const chatReads = createReadCache();
import { decorateRuns, scopedTasks } from "./public/run-model.js";
import { ARCHIVE_TAB, ARCHIVE_HEADERS, archiveEventsFromRows, changeRunArchives } from "./run-archives.mjs";

// Keep these IDs aligned with the eight roles in the agency runner.
const EMPLOYEES = [
  { id: "client-manager", name: "Client Manager" },
  { id: "isms-readiness-planner", name: "ISMS Readiness Planner" },
  { id: "requirements-evidence-specialist", name: "Requirements & Evidence Specialist" },
  { id: "technical-controls-analyst", name: "Technical Controls Analyst" },
  { id: "security-awareness-specialist", name: "Security Awareness Specialist" },
  { id: "corrective-action-specialist", name: "Corrective Action Specialist" },
  { id: "readiness-metrics-analyst", name: "Readiness Metrics Analyst" },
  { id: "project-manager", name: "Project Manager" },
  { id: "council", name: "Council reviewer" },
];

// The existing Ledger tab remains the execution history. These new tabs hold
// assigned work and the saved Project Manager chat without changing old columns.
const TASK_TAB = "Task Ledger";
const CHAT_TAB = "Chat History";
const EXECUTION_LEDGER_TAB = "Ledger";
const TASK_HEADERS = [
  "Task ID", "Timestamp", "Assigned By", "Agent Name", "Task Description",
  "Priority", "Status", "Output / Result Link", "Completion Time", "Title",
  "Deadline", "Blocker Reason", "Updated At", "Execution Mode",
  "Parent Task ID", "Project ID",
];
const CHAT_HEADERS = [
  "Conversation ID", "Timestamp", "Speaker", "Employee ID", "Message",
];
const STATUSES = ["Queued", "In Progress", "Blocked", "Completed"];
const PRIORITIES = ["Low", "Normal", "High", "Urgent"];

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(HERE, "public");
const COOKIE_NAME = "boss_session";
const SESSION_HOURS = 12;
const MAX_BODY_BYTES = 32_000;
// An old ledger status is not proof that a worker process is still running.
const PROGRESS_STALE_AFTER_MS = 2 * 60 * 60 * 1000;
const OPENJARVIS_PROPOSAL_TTL_MS = 10 * 60 * 1000;

export function validateEmailWorkflowRetry(tasks, projectId, retryOfTaskId) {
  if (!/^INTAKE-[a-f0-9]{24}$/.test(projectId || '') || !/^[0-9a-f-]{36}$/i.test(retryOfTaskId || '')) return 'Retry requires the exact staged intake project and blocked parent task ID.';
  const parent = tasks.find(task => task.taskId === retryOfTaskId && task.projectId === projectId);
  if (!parent || parent.status !== 'Blocked' || parent.employeeId !== 'client-manager' || parent.executionMode !== 'email-intake-eight-agent') return 'The referenced Client Manager email workflow is not blocked in this project.';
  const active = tasks.find(task => task.projectId === projectId && ['Queued', 'In Progress'].includes(task.status) && ['email-intake-eight-agent', 'email-intake-eight-agent-retry'].includes(task.executionMode));
  if (active) return 'This project already has an active email workflow task.';
  return '';
}
const OPENJARVIS_PROPOSALS = new Map();
const OPENJARVIS_ACTIVE_TURNS = new Map();

function requiredSetting(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error("Missing Railway variable: " + name);
  return value;
}

async function getSheetsClient() {
  // Parse the service account from Railway's secret variables. Never save it
  // to disk or send it to the browser.
  const accountText = requiredSetting("GOOGLE_SERVICE_ACCOUNT_JSON");
  let credentials;
  try {
    credentials = JSON.parse(accountText);
  } catch {
    throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON must contain valid JSON");
  }
  // Load the API library only for Sheet requests; static pages stay lightweight.
  const { google } = await import("googleapis");
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  return google.sheets({ version: "v4", auth });
}

function spreadsheetId() {
  return requiredSetting("GOOGLE_SPREADSHEET_ID");
}

async function ensureTab(sheets, title, headers) {
  return tabChecks.read(spreadsheetId() + ':' + title, () => verifyTab(sheets, title, headers));
}

async function verifyTab(sheets, title, headers) {
  const bookId = spreadsheetId();
  const book = await sheets.spreadsheets.get({
    spreadsheetId: bookId,
    fields: "sheets.properties.title",
  });
  const found = (book.data.sheets || []).some(
    (sheet) => sheet.properties?.title === title,
  );

  // Create the task/chat tabs if they have not been added yet.
  if (!found) {
    await sheets.spreadsheets.batchUpdate({
      spreadsheetId: bookId,
      requestBody: { requests: [{ addSheet: { properties: { title } } }] },
    });
  }

  const headerRange = quoteTab(title) + "!A1:" + columnName(headers.length) + "1";
  const current = await sheets.spreadsheets.values.get({
    spreadsheetId: bookId,
    range: headerRange,
  });
  const row = current.data.values?.[0] || [];
  if (row.length === 0) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: bookId,
      range: headerRange,
      valueInputOption: "RAW",
      requestBody: { values: [headers] },
    });
  } else if (row.some((value, index) => value !== headers[index])) {
    throw new Error(
      "The " + title + " tab already has different headers. Review it before connecting.",
    );
  } else if (row.length < headers.length) {
    // Add new columns on the right while preserving every existing task row.
    await sheets.spreadsheets.values.update({
      spreadsheetId: bookId,
      range: quoteTab(title) + "!" + columnName(row.length + 1) + "1:" +
        columnName(headers.length) + "1",
      valueInputOption: "RAW",
      requestBody: { values: [headers.slice(row.length)] },
    });
  }
}

function quoteTab(name) {
  return "'" + name.replaceAll("'", "''") + "'";
}

function columnName(number) {
  let name = "";
  while (number > 0) {
    const remainder = (number - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    number = Math.floor((number - 1) / 26);
  }
  return name;
}

async function readRows(tab, headers) {
  const sheets = await getSheetsClient();
  await ensureTab(sheets, tab, headers);
  const range = quoteTab(tab) + "!A2:" + columnName(headers.length);
  const result = await sheets.spreadsheets.values.get({
    spreadsheetId: spreadsheetId(),
    range,
  });
  return (result.data.values || []).map((cells, index) => ({
    rowNumber: index + 2,
    cells: headers.map((_, column) => cells[column] || ""),
  }));
}

function taskFromRow(row) {
  const cells = row.cells;
  return {
    rowNumber: row.rowNumber,
    taskId: cells[0],
    timestamp: cells[1],
    assignedBy: cells[2],
    employeeId: cells[3],
    description: cells[4],
    priority: cells[5],
    status: cells[6],
    resultLink: cells[7],
    completionTime: cells[8],
    title: cells[9],
    deadline: cells[10],
    blockerReason: cells[11],
    updatedAt: cells[12],
    executionMode: cells[13] || "manual",
    parentTaskId: cells[14],
    projectId: cells[15],
  };
}

function isWebLink(value) {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

async function getTasks() {
  const sheets = await getSheetsClient();
  await ensureTab(sheets, TASK_TAB, TASK_HEADERS);
  const includeLedger = await tabChecks.read(spreadsheetId() + ':ledger-present', async () => {
    const book = await sheets.spreadsheets.get({ spreadsheetId: spreadsheetId(), fields: 'sheets.properties.title' });
    return (book.data.sheets || []).some(s => s.properties?.title === EXECUTION_LEDGER_TAB);
  });
  const { rows, executionRows } = await readTaskSnapshot(sheets, spreadsheetId(), includeLedger);
  const assignedTasks = rows.map(taskFromRow).filter((task) => task.taskId);
  const executionTasks = executionLedgerToTasks(executionRows);

  // Keep tasks manually assigned in Task Ledger and show workflow progress
  // from Ledger in the same employee cards and task list.
  const byId = new Map(assignedTasks.map((task) => [task.taskId, task]));
  for (const task of executionTasks) byId.set(task.taskId, task);
  return [...byId.values()]
    .map((task) => {
      const lastUpdate = Date.parse(task.updatedAt || task.timestamp || "");
      return {
        ...task,
        staleProgress: task.status === "In Progress" &&
          (!Number.isFinite(lastUpdate) || Date.now() - lastUpdate > PROGRESS_STALE_AFTER_MS),
      };
    })
    .sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
}

async function writeTask(task, rowNumber) {
  const sheets = await getSheetsClient();
  await ensureTab(sheets, TASK_TAB, TASK_HEADERS);
  const values = [[
    task.taskId, task.timestamp, task.assignedBy, task.employeeId,
    task.description, task.priority, task.status, task.resultLink,
    task.completionTime, task.title, task.deadline, task.blockerReason,
    task.updatedAt, task.executionMode || "manual", task.parentTaskId || "",
    task.projectId || "",
  ]];

  if (rowNumber) {
    await sheets.spreadsheets.values.update({
      spreadsheetId: spreadsheetId(),
      range: quoteTab(TASK_TAB) + "!A" + rowNumber + ":P" + rowNumber,
      valueInputOption: "RAW",
      requestBody: { values },
    });
  } else {
    await sheets.spreadsheets.values.append({
      spreadsheetId: spreadsheetId(),
      range: quoteTab(TASK_TAB) + "!A:P",
      valueInputOption: "RAW",
      insertDataOption: "INSERT_ROWS",
      requestBody: { values },
    });
  }
}

async function readArchiveEvents() {
  return archiveEventsFromRows(await readRows(ARCHIVE_TAB, ARCHIVE_HEADERS));
}

async function appendArchiveEvents(values) {
  const sheets = await getSheetsClient();
  await ensureTab(sheets, ARCHIVE_TAB, ARCHIVE_HEADERS);
  await sheets.spreadsheets.values.append({
    spreadsheetId: spreadsheetId(), range: quoteTab(ARCHIVE_TAB) + "!A:C",
    valueInputOption: "RAW", insertDataOption: "INSERT_ROWS",
    requestBody: { values },
  });
}

async function dashboardData(services) {
  const tasks = await services.loadTasks();
  try {
    return { ...decorateRuns(tasks, await services.loadEvents()), archiveAvailable: true };
  } catch {
    // Never drop source tasks or pretend an archive change succeeded on outage.
    return { ...decorateRuns(tasks), archiveAvailable: false,
      warning: "Archive history is unavailable. Showing recorded tasks; archive controls are disabled." };
  }
}

async function saveChat(conversationId, speaker, employeeId, message) {
  const sheets = await getSheetsClient();
  await ensureTab(sheets, CHAT_TAB, CHAT_HEADERS);
  await sheets.spreadsheets.values.append({
    spreadsheetId: spreadsheetId(),
    range: quoteTab(CHAT_TAB) + "!A:E",
    valueInputOption: "RAW",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: [[
      conversationId, new Date().toISOString(), speaker, employeeId, message,
    ]] },
  });
}

async function getChatHistory(conversationId) {
  const rows = await chatReads.read(spreadsheetId(), () => readRows(CHAT_TAB, CHAT_HEADERS));
  return rows
    .filter((row) => row.cells[0] === conversationId)
    .map((row) => ({
      timestamp: row.cells[1],
      speaker: row.cells[2],
      employeeId: row.cells[3],
      message: row.cells[4],
    }));
}

function sessionSecret() {
  const secret = requiredSetting("SESSION_SECRET");
  if (secret.length < 32) {
    throw new Error("SESSION_SECRET must be at least 32 characters");
  }
  return secret;
}

function createSession() {
  const expiry = Date.now() + SESSION_HOURS * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ expiry })).toString("base64url");
  const signature = crypto
    .createHmac("sha256", sessionSecret())
    .update(payload)
    .digest("base64url");
  return payload + "." + signature;
}

function hasValidSession(request) {
  const cookies = (request.headers.cookie || "").split(";").map((part) => part.trim());
  const cookie = cookies.find((part) => part.startsWith(COOKIE_NAME + "="));
  if (!cookie) return false;

  const token = cookie.slice(COOKIE_NAME.length + 1);
  const [payload, suppliedSignature] = token.split(".");
  if (!payload || !suppliedSignature) return false;

  const expectedSignature = crypto
    .createHmac("sha256", sessionSecret())
    .update(payload)
    .digest("base64url");
  const supplied = Buffer.from(suppliedSignature);
  const expected = Buffer.from(expectedSignature);
  if (supplied.length !== expected.length || !crypto.timingSafeEqual(supplied, expected)) {
    return false;
  }

  try {
    return JSON.parse(Buffer.from(payload, "base64url").toString()).expiry > Date.now();
  } catch {
    return false;
  }
}

function passwordMatches(candidate) {
  const expected = Buffer.from(requiredSetting("BOSS_PASSWORD"));
  const supplied = Buffer.from(candidate || "");
  return expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("Request body must be valid JSON");
  }
}

function json(response, status, value) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(value));
}

function checkSameOrigin(request) {
  // Browser writes must originate from this dashboard, not another website.
  const origin = request.headers.origin;
  if (!origin || new URL(origin).host !== request.headers.host) {
    throw new Error("Request origin is not allowed");
  }
}

function todayKey(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tashkent",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

function startOfWeek(date = new Date()) {
  const localParts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tashkent",
    weekday: "short",
  }).format(date);
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(localParts);
  const localDate = new Date(date);
  localDate.setDate(localDate.getDate() - ((weekday + 6) % 7));
  return todayKey(localDate);
}

function answerFromTasks(question, selectedEmployee, tasks) {
  const text = question.toLowerCase();
  const relevant = selectedEmployee && selectedEmployee !== "project-manager"
    ? tasks.filter((task) => task.employeeId === selectedEmployee)
    : tasks;
  const label = selectedEmployee && selectedEmployee !== "project-manager"
    ? EMPLOYEES.find((employee) => employee.id === selectedEmployee)?.name || selectedEmployee
    : "the agency";

  const evidenceAnswer = taskAnswer(question, relevant, { label });
  if (evidenceAnswer && !/\b(today|week)\b/.test(text)) return evidenceAnswer;

  if (text.includes("block")) {
    const blocked = relevant.filter((task) => task.status === "Blocked");
    if (!blocked.length) return "There are no blocked tasks recorded for " + label + ".";
    return blocked.map((task) =>
      task.title + ": " + (task.blockerReason || "No blocker reason has been recorded."),
    ).join("\n");
  }

  if (text.includes("most") && text.includes("week")) {
    const weekStart = startOfWeek();
    const counts = EMPLOYEES.map((employee) => ({
      employee,
      count: relevant.filter((task) =>
        task.employeeId === employee.id &&
        task.status === "Completed" &&
        task.completionTime &&
        task.completionTime.slice(0, 10) >= weekStart,
      ).length,
    })).sort((a, b) => b.count - a.count);
    if (!counts.length || counts[0].count === 0) {
      return "No completed tasks are recorded for this week yet.";
    }
    return counts[0].employee.name + " has completed the most this week: " +
      counts[0].count + " task(s), based on the ledger.";
  }

  if (text.includes("running") || text.includes("in progress") || text.includes("currently")) {
    const running = relevant.filter((task) => task.status === "In Progress");
    const stale = running.filter((task) => task.staleProgress);
    if (!running.length) return "No tasks are marked In Progress in the task ledger.";
    if (stale.length) {
      const example = stale[0];
      const lastUpdate = example.updatedAt || example.timestamp;
      return label + " has " + running.length + " task(s) marked In Progress in the Sheet; " +
        stale.length + " have no update in the last 2 hours" +
        (lastUpdate ? " (for example, " + example.title + " was last updated " + lastUpdate + ")" : "") +
        ". The dashboard cannot confirm a live process from Sheet status alone; check Railway logs.";
    }
    return label + " has " + running.length +
      " task(s) marked In Progress in the Sheet with updates in the last 2 hours. Check Railway logs to confirm live execution.";
  }

  if (text.includes("today")) {
    const asksForCompletion = ["completed", "finished", "done", "published", "output"]
      .some((word) => text.includes(word));
    const count = relevant.filter((task) => {
      if (asksForCompletion) {
        return task.status === "Completed" &&
          task.completionTime &&
          todayKey(new Date(task.completionTime)) === todayKey();
      }
      return task.timestamp && todayKey(new Date(task.timestamp)) === todayKey();
    }).length;
    return label + (asksForCompletion
      ? " has completed " + count + " task(s) today."
      : " has received " + count + " task(s) today.");
  }

  if (text.includes("status") || text.includes("how many") || text.includes("summary")) {
    const counts = Object.fromEntries(STATUSES.map((status) => [
      status, relevant.filter((task) => task.status === status).length,
    ]));
    return label + " task counts: " +
      STATUSES.map((status) => status + " " + counts[status]).join(", ") + ".";
  }

  return "I could not match that question to a supported task query. Try: What runs are incomplete? What is running now? Which tasks are blocked? What reports are available? Answers use the selected dashboard scope; choose Project Manager for an agency-wide summary.";
}

async function serveFile(response, filename, contentType) {
  try {
    const content = await fs.readFile(path.join(PUBLIC, filename));
    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy":
        "default-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; " +
        "img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      "Referrer-Policy": "same-origin",
    });
    response.end(content);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
}

async function handleApi(request, response, url, services) {
  if (url.pathname === "/api/health" && request.method === "GET") {
    json(response, 200, { ok: true, service: "boss-dashboard" });
    return;
  }

  if (url.pathname === "/api/login" && request.method === "POST") {
    checkSameOrigin(request);
    const body = await readJson(request);
    if (!passwordMatches(body.password)) {
      json(response, 401, { error: "Password not accepted" });
      return;
    }
    const secure = process.env.NODE_ENV === "production" ||
      request.headers["x-forwarded-proto"] === "https"
      ? "; Secure"
      : "";
    response.writeHead(200, {
      "Set-Cookie": COOKIE_NAME + "=" + createSession() +
        "; HttpOnly; SameSite=Strict; Path=/; Max-Age=" +
        SESSION_HOURS * 60 * 60 + secure,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === "/api/logout" && request.method === "POST") {
    checkSameOrigin(request);
    response.writeHead(200, {
      "Set-Cookie": COOKIE_NAME + "=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0",
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  if (!hasValidSession(request)) {
    json(response, 401, { error: "Sign in to continue" });
    return;
  }

  if (request.method !== "GET") checkSameOrigin(request);

  if (url.pathname === "/api/employees" && request.method === "GET") {
    json(response, 200, { employees: EMPLOYEES });
    return;
  }

  if (url.pathname === "/api/tasks" && request.method === "GET") {
    const missing = missingSheetSettings();
    if (missing.length) {
      json(response, 200, {
        tasks: [],
        connected: false,
        warning: "Showing an empty dashboard. Add " + missing.join(", ") +
          " to connect the Google Sheet.",
      });
      return;
    }
    try {
      json(response, 200, { ...await dashboardData(services), connected: true });
    } catch (error) {
      // A Sheet outage or permission issue should not prevent the dashboard from opening.
      console.error("Google Sheet task read failed:", error.message);
      json(response, 200, {
        tasks: [],
        connected: false,
        warning: "The Google Sheet is unavailable. Showing an empty dashboard; check the server log.",
      });
    }
    return;
  }

  if (url.pathname === "/api/runs/archive" && request.method === "POST") {
    if (missingSheetSettings().length) {
      json(response, 503, { error: "Archive changes require a connected Google Sheet." });
      return;
    }
    const body = await readJson(request);
    try {
      const result = await changeRunArchives(services, body.runKeys, body.action);
      json(response, 200, result);
    } catch (error) {
      if (error.status) json(response, error.status, { error: error.message });
      else json(response, 503, { error: "Archive changes could not be saved. Refresh and try again." });
    }
    return;
  }

  if (url.pathname === "/api/tasks" && request.method === "POST") {
    const missing = missingSheetSettings();
    if (missing.length) {
      json(response, 503, {
        error: "Task assignment is unavailable until the Sheet is connected. Add " + missing.join(", ") + ".",
      });
      return;
    }
    const body = await readJson(request);
    if (
      typeof body.title !== "string" || !body.title.trim() ||
      typeof body.description !== "string" || !body.description.trim() ||
      !(body.executionMode === "synthetic-eight-agent" ||
        EMPLOYEES.some((employee) => employee.id === body.employeeId)) ||
      !["manual", "synthetic-eight-agent"].includes(body.executionMode || "manual") ||
      !PRIORITIES.includes(body.priority) ||
      (body.deadline && Number.isNaN(Date.parse(body.deadline)))
    ) {
      json(response, 400, { error: "Check the task title, description, employee, priority, and deadline." });
      return;
    }
    const now = new Date().toISOString();
    const task = {
      taskId: crypto.randomUUID(),
      timestamp: now,
      assignedBy: "Boss",
      employeeId: body.executionMode === "synthetic-eight-agent"
        ? "client-manager"
        : body.employeeId,
      description: body.description.trim(),
      priority: body.priority,
      status: "Queued",
      resultLink: "",
      completionTime: "",
      title: body.title.trim(),
      deadline: body.deadline || "",
      blockerReason: "",
      updatedAt: now,
      executionMode: body.executionMode || "manual",
      parentTaskId: "",
      projectId: "",
    };
    await writeTask(task);
    json(response, 201, { task });
    return;
  }

  const taskMatch = url.pathname.match(/^\/api\/tasks\/([0-9a-f-]+)$/i);
  if (taskMatch && request.method === "PATCH") {
    const missing = missingSheetSettings();
    if (missing.length) {
      json(response, 503, {
        error: "Task updates are unavailable until the Sheet is connected. Add " + missing.join(", ") + ".",
      });
      return;
    }
    const body = await readJson(request);
    const tasks = (await dashboardData(services)).tasks;
    const current = tasks.find((task) => task.taskId === taskMatch[1]);
    if (!current) {
      json(response, 404, { error: "Task not found" });
      return;
    }
    if (current.historical) {
      json(response, 409, { error: "Historical tasks are read-only. Unarchive the run or choose current work." });
      return;
    }
    if (body.status && !STATUSES.includes(body.status)) {
      json(response, 400, { error: "Choose a valid task status." });
      return;
    }
    if (typeof body.resultLink === "string" && !isWebLink(body.resultLink.trim())) {
      json(response, 400, { error: "Result links must use http or https." });
      return;
    }
    const updated = {
      ...current,
      status: body.status || current.status,
      resultLink: typeof body.resultLink === "string" ? body.resultLink.trim() : current.resultLink,
      blockerReason: typeof body.blockerReason === "string"
        ? body.blockerReason.trim()
        : current.blockerReason,
      completionTime: body.status === "Completed"
        ? (current.status === "Completed" && current.completionTime
          ? current.completionTime
          : new Date().toISOString())
        : body.status ? "" : current.completionTime,
      updatedAt: new Date().toISOString(),
    };
    await writeTask(updated, current.rowNumber);
    json(response, 200, { task: updated });
    return;
  }

  const historyMatch = url.pathname === "/api/chat/history" &&
    request.method === "GET";
  if (historyMatch) {
    const conversationId = url.searchParams.get("conversationId") || "";
    if (!/^[0-9a-f-]{36}$/i.test(conversationId)) {
      json(response, 400, { error: "Conversation ID is invalid" });
      return;
    }
    const missing = missingSheetSettings();
    if (missing.length) {
      json(response, 200, { messages: [], connected: false });
      return;
    }
    try {
      json(response, 200, {
        messages: await getChatHistory(conversationId),
        connected: true,
      });
    } catch (error) {
      console.error("Google Sheet chat history read failed:", error.message);
      json(response, 200, { messages: [], connected: false });
    }
    return;
  }

  if (url.pathname === "/api/chat" && request.method === "POST") {
    const missing = missingSheetSettings();
    if (missing.length) {
      json(response, 503, {
        error: "Saved chat is unavailable until the Sheet is connected. Add " + missing.join(", ") + ".",
      });
      return;
    }
    const body = await readJson(request);
    const conversationId = body.conversationId;
    const employeeId = body.employeeId || "";
    const question = typeof body.message === "string" ? body.message.trim() : "";
    if (
      !/^[0-9a-f-]{36}$/i.test(conversationId || "") ||
      !question || question.length > 2000 ||
      (employeeId && !EMPLOYEES.some((employee) => employee.id === employeeId))
    ) {
      json(response, 400, { error: "Check the chat message and selected employee." });
      return;
    }
    const confirmation = question.match(/^CONFIRM\s+([0-9a-f-]{36})$/i);
    if (confirmation) {
      const proposal = OPENJARVIS_PROPOSALS.get(confirmation[1]);
      let answer;
      if (!proposal || proposal.conversationId !== conversationId || proposal.expiresAt <= Date.now()) {
        answer = 'That proposal is expired or belongs to a different chat. Ask the team to prepare a fresh proposal.';
      } else if (proposal.status === 'confirmed') {
        answer = `Assignment confirmed. ${proposal.title} is queued for ${proposal.employeeId}.`;
      } else {
        const mode = proposal.executionMode || 'manual';
        if (mode === 'email-intake-eight-agent-retry') {
          const blocker = validateEmailWorkflowRetry(await services.loadTasks(), proposal.projectId, proposal.retryOfTaskId);
          if (blocker) answer = `I couldn't queue the retry: ${blocker} Please check the project tasks and prepare a fresh proposal if it is still eligible.`;
        }
        if (!answer) {
          const now = new Date().toISOString();
          const isRetry = mode === 'email-intake-eight-agent-retry';
          const task = { taskId: confirmation[1], timestamp: now, assignedBy: 'Boss via OpenJarvis team chat', employeeId: isRetry ? 'client-manager' : proposal.employeeId,
            description: proposal.description, priority: proposal.priority, status: 'Queued', resultLink: '', completionTime: '',
            title: proposal.title, deadline: proposal.deadline, blockerReason: '', updatedAt: now, executionMode: mode, parentTaskId: isRetry ? proposal.retryOfTaskId : '', projectId: proposal.projectId };
          await writeTask(task);
          proposal.status = 'confirmed';
          proposal.task = task;
          answer = isRetry ? `Retry queued for project ${proposal.projectId}. The worker will recheck the staged customer information, run the team and Council, and send a report only if it passes validation and delivery is enabled.` : `Assignment confirmed. ${proposal.title} is queued for ${proposal.employeeId}.`;
        }
      }
      await saveChat(conversationId, 'Boss', employeeId, question);
      await saveChat(conversationId, employeeId || 'project-manager', employeeId, answer);
      chatReads.clear();
      json(response, 200, { answer });
      return;
    }
    const data = await dashboardData(services);
    const turnId = process.env.OPENJARVIS_BASE_URL ? crypto.randomUUID() : '';
    if (turnId) OPENJARVIS_ACTIVE_TURNS.set(turnId, conversationId);
    let answer;
    try {
      answer = await answerWithOllama({ question, employeeId, conversationId, turnId,
      workbook: await workbookReads.read(spreadsheetId(), async () => readChatWorkbook(await getSheetsClient(), spreadsheetId())),
      tasks: scopedTasks(data.tasks, body.view === "history" ? "history" : "current", typeof body.runKey === "string" ? body.runKey : ""),
      history: await getChatHistory(conversationId),
      scope: (body.view === "history" ? "history" : "current") + (body.runKey ? ' / selected run' : ''),
      });
    } finally {
      if (turnId) OPENJARVIS_ACTIVE_TURNS.delete(turnId);
    }
    await saveChat(conversationId, "Boss", employeeId, question);
    await saveChat(conversationId, employeeId || "project-manager", employeeId, answer);
    chatReads.clear();
    // Workbook snapshots intentionally remain cached for up to one minute.
    json(response, 200, { answer });
    return;
  }

  json(response, 404, { error: "API route not found" });
}

function missingLoginSettings() {
  return ["BOSS_PASSWORD", "SESSION_SECRET"].filter((name) => !process.env[name]);
}

function missingSheetSettings() {
  return ["GOOGLE_SPREADSHEET_ID", "GOOGLE_SERVICE_ACCOUNT_JSON"]
    .filter((name) => !process.env[name]);
}

function openJarvisTaskView(task) {
  return {
    taskId: String(task.taskId || ''), parentTaskId: String(task.parentTaskId || ''),
    projectId: String(task.projectId || ''), employeeId: String(task.employeeId || ''),
    title: String(task.title || '').slice(0, 200), description: String(task.description || '').slice(0, 500),
    status: String(task.status || ''), priority: String(task.priority || ''),
    blockerReason: String(task.blockerReason || '').slice(0, 300),
    updatedAt: String(task.updatedAt || task.timestamp || ''), completionTime: String(task.completionTime || ''),
  };
}

function openJarvisAuthorized(request) {
  const expected = Buffer.from(String(process.env.OPENJARVIS_TOOL_TOKEN || ''));
  const match = String(request.headers.authorization || '').match(/^Bearer (.+)$/);
  const supplied = Buffer.from(match?.[1] || '');
  return expected.length > 0 && expected.length === supplied.length && crypto.timingSafeEqual(expected, supplied);
}

async function handleOpenJarvisInternal(request, response, url, services) {
  if (!openJarvisAuthorized(request)) {
    json(response, 401, { error: 'Not authorized' });
    return;
  }
  if (url.pathname === '/internal/openjarvis/team-tasks' && request.method === 'GET') {
    const employeeId = url.searchParams.get('employeeId') || '';
    const status = url.searchParams.get('status') || '';
    if ((employeeId && !EMPLOYEES.some(item => item.id === employeeId)) || (status && !STATUSES.includes(status))) {
      json(response, 400, { error: 'Invalid task filter.' });
      return;
    }
    const tasks = (await services.loadTasks()).filter(task => (!employeeId || task.employeeId === employeeId) && (!status || task.status === status));
    json(response, 200, { tasks: tasks.slice(0, 80).map(openJarvisTaskView), truncated: tasks.length > 80 });
    return;
  }
  if (url.pathname === '/internal/openjarvis/project-records' && request.method === 'GET') {
    const projectId = (url.searchParams.get('projectId') || '').trim();
    if (!/^[A-Za-z0-9._:-]{1,120}$/.test(projectId)) {
      json(response, 400, { error: 'Project ID is invalid.' });
      return;
    }
    const tasks = (await services.loadTasks()).filter(task => task.projectId === projectId).slice(0, 50).map(openJarvisTaskView);
    json(response, 200, { projectId, tasks });
    return;
  }
  if (url.pathname === '/internal/openjarvis/task-proposals' && request.method === 'POST') {
    const body = await readJson(request);
    if (!body || OPENJARVIS_ACTIVE_TURNS.get(body.turnId) !== body.conversationId) {
      json(response, 403, { error: 'Task proposals are accepted only during the active dashboard chat turn.' });
      return;
    }
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const description = typeof body.description === 'string' ? body.description.trim() : '';
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    if (!/^[0-9a-f-]{36}$/i.test(body.conversationId || '') || !/^[0-9a-f-]{36}$/i.test(body.turnId || '') ||
      !title || title.length > 120 || !description || description.length > 1800 ||
      !EMPLOYEES.some(item => item.id === body.employeeId) || !PRIORITIES.includes(body.priority) ||
      !['manual', 'email-intake-eight-agent-retry'].includes(body.executionMode || 'manual') ||
      (body.deadline && Number.isNaN(Date.parse(body.deadline))) || (projectId && !/^[A-Za-z0-9._:-]{1,120}$/.test(projectId))) {
      json(response, 400, { error: 'Task proposal fields are invalid.' });
      return;
    }
    const executionMode = body.executionMode || 'manual';
    const retryOfTaskId = typeof body.retryOfTaskId === 'string' ? body.retryOfTaskId : '';
    if (executionMode === 'email-intake-eight-agent-retry') {
      if (body.employeeId !== 'client-manager' || !retryOfTaskId) { json(response, 400, { error: 'Email workflow retries must target the Client Manager and include the blocked parent task ID.' }); return; }
      const blocker = validateEmailWorkflowRetry(await services.loadTasks(), projectId, retryOfTaskId);
      if (blocker) { json(response, 409, { error: blocker }); return; }
    }
    const now = Date.now();
    for (const [id, item] of OPENJARVIS_PROPOSALS) if (item.expiresAt <= now) OPENJARVIS_PROPOSALS.delete(id);
    const existing = [...OPENJARVIS_PROPOSALS.entries()].find(([, item]) => item.turnId === body.turnId);
    if (existing) {
      json(response, 200, { proposalId: existing[0], expiresAt: new Date(existing[1].expiresAt).toISOString(), requiresConfirmation: true, task: existing[1].summary });
      return;
    }
    const pending = [...OPENJARVIS_PROPOSALS.values()].filter(item => item.conversationId === body.conversationId && item.status === 'pending');
    if (pending.length >= 3) {
      json(response, 429, { error: 'This chat already has three pending task proposals.' });
      return;
    }
    const proposalId = crypto.randomUUID();
    const proposal = { conversationId: body.conversationId, turnId: body.turnId, title, description, employeeId: body.employeeId,
      priority: body.priority, deadline: body.deadline || '', projectId, executionMode, retryOfTaskId, expiresAt: now + OPENJARVIS_PROPOSAL_TTL_MS, status: 'pending' };
    proposal.summary = { title, employeeId: proposal.employeeId, priority: proposal.priority, projectId, executionMode };
    OPENJARVIS_PROPOSALS.set(proposalId, proposal);
    json(response, 201, { proposalId, expiresAt: new Date(proposal.expiresAt).toISOString(), requiresConfirmation: true, task: proposal.summary });
    return;
  }
  json(response, 404, { error: 'OpenJarvis tool route not found.' });
}

export function createDashboardHandler(services = {}) {
const dependencies = { loadTasks: getTasks, loadEvents: readArchiveEvents, appendEvents: appendArchiveEvents, ...services };
const snapshotReads = createReadCache({ ttl: 2_000, now: services.now || Date.now });
const archiveReads = createReadCache({ ttl: 30_000, now: services.now || Date.now });
const cachedDependencies = { ...dependencies,
  loadTasks: () => snapshotReads.read('tasks', dependencies.loadTasks),
  loadEvents: () => archiveReads.read('events', dependencies.loadEvents),
};
return async (request, response) => {
  try {
    const url = new URL(request.url || "/", "http://" + (request.headers.host || "localhost"));
    if (url.pathname.startsWith('/internal/openjarvis/')) {
      await handleOpenJarvisInternal(request, response, url, cachedDependencies);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      if (missingLoginSettings().length && url.pathname !== "/api/health") {
        json(response, 503, {
          error: "Set up the Boss login before signing in: " + missingLoginSettings().join(", "),
        });
        return;
      }
      // Archive writes retain fresh status checks. Chat can reuse the same
      // short-lived snapshot as polling; other writes invalidate that snapshot.
      const mutation = request.method !== 'GET' && url.pathname !== '/api/chat';
      if (mutation) { snapshotReads.clear(); archiveReads.clear(); }
      try {
        await handleApi(request, response, url, mutation ? dependencies : cachedDependencies);
      } finally {
        if (mutation) { snapshotReads.clear(); archiveReads.clear(); }
      }
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405);
      response.end("Method not allowed");
      return;
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      await serveFile(response, "index.html", "text/html; charset=utf-8");
    } else if (url.pathname === "/app.css") {
      await serveFile(response, "app.css", "text/css; charset=utf-8");
    } else if (url.pathname === "/app.js") {
      await serveFile(response, "app.js", "text/javascript; charset=utf-8");
    } else if (url.pathname === "/run-model.js") {
      await serveFile(response, "run-model.js", "text/javascript; charset=utf-8");
    } else {
      response.writeHead(404);
      response.end("Not found");
    }
  } catch (error) {
    const status = error.message === "Request origin is not allowed" ? 403 : 500;
    console.error("Dashboard request failed:", error.message);
    if (!response.headersSent) {
      // Give the dashboard owner a safe, actionable setup message for known
      // configuration errors. Keep unexpected internal errors out of the UI.
      const safeConfigurationErrors = [
        "SESSION_SECRET must be at least 32 characters",
        "Missing required setting: SESSION_SECRET",
        "Missing required setting: BOSS_PASSWORD",
      ];
      const userMessage = status === 403
        ? error.message
        : safeConfigurationErrors.includes(error.message)
          ? "Railway configuration error: " + error.message
          : "The request could not be completed. Check Railway logs.";
      json(response, status, { error: userMessage });
    } else {
      response.end();
    }
  }
};
}

export function createDashboardServer(services = {}) {
  return http.createServer(createDashboardHandler(services));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
const server = createDashboardServer();
const port = Number(process.env.PORT || 3000);
server.listen(port, "0.0.0.0", () => {
  console.log("Boss dashboard listening on port " + port);
  if (missingLoginSettings().length) {
    console.log("Add these variables to enable Boss sign-in: " + missingLoginSettings().join(", "));
  }
  if (missingSheetSettings().length) {
    console.log("Google Sheet is not connected yet; the dashboard will show an empty state until configured.");
  }
});
}


