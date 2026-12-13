// Shared with the server: archive visibility never changes execution status.
export function runKeyFor(task) {
  if (task.runId) return `ledger:${task.runId}`;
  // A retry parent preserves the original intake ID for provenance, while its
  // new stage rows point to the retry task ID. Group the parent with its retry stages.
  if (task.employeeId === "client-manager" && task.executionMode === "email-intake-eight-agent-retry")
    return `task:${task.taskId}`;
  return `task:${task.parentTaskId || task.taskId}`;
}

export function pendingWork(task) {
  // Ledger not-run rows describe unstarted stages, not independently queued jobs.
  return task.status === "In Progress" || (task.status === "Queued" &&
    !["not-run", "not_started"].includes(task.executionStatus));
}

export function groupRuns(tasks, archiveEvents = []) {
  const archive = new Map();
  for (const event of archiveEvents) {
    if (event?.runKey && ["archive", "restore"].includes(event.action)) archive.set(event.runKey, event.action === "archive");
  }
  const groups = new Map();
  for (const task of tasks) {
    const key = runKeyFor(task);
    if (!groups.has(key)) groups.set(key, { key, projectId: task.projectId || "", tasks: [], startedAt: "", updatedAt: "", label: "" });
    const run = groups.get(key);
    run.tasks.push(task);
    const date = task.updatedAt || task.completionTime || task.timestamp || "";
    const started = task.timestamp || task.updatedAt || task.completionTime || "";
    if (started && (!run.startedAt || started < run.startedAt)) run.startedAt = started;
    if (date > run.updatedAt) run.updatedAt = date;
    if (!run.label || task.taskId === task.parentTaskId || !task.parentTaskId)
      run.label = task.title || task.projectId || "Assigned task";
  }
  const runs = [...groups.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.key.localeCompare(b.key));
  // Use when each attempt was created to choose the current run. Recovery may
  // update an older parent row after a newer retry has already completed.
  const latestRunByProject = new Map();
  for (const run of [...runs].sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt) || b.updatedAt.localeCompare(a.updatedAt) || a.key.localeCompare(b.key))) {
    const project = run.projectId || run.key;
    if (!latestRunByProject.has(project)) latestRunByProject.set(project, run.key);
  }
  for (const run of runs) {
    const project = run.projectId || run.key;
    const latest = latestRunByProject.get(project) === run.key;
    run.pending = run.tasks.some(pendingWork);
    // Never hide active work, even if a worker changes status after archiving.
    run.archived = archive.get(run.key) === true && !run.pending;
    run.historical = !run.pending && (run.archived || !latest);
    run.canArchive = !run.pending && !run.archived;
    run.taskCount = run.tasks.length;
    run.blockedCount = run.tasks.filter(task => task.status === "Blocked").length;
    run.completedCount = run.tasks.filter(task => task.status === "Completed").length;
  }
  return runs;
}

export function decorateRuns(tasks, events = []) {
  const runs = groupRuns(tasks, events);
  const byTask = new Map(runs.flatMap(run => run.tasks.map(task => [task.taskId, run])));
  return {
    tasks: tasks.map(task => {
      const run = byTask.get(task.taskId);
      return { ...task, runKey: run.key, archived: run.archived, historical: run.historical };
    }),
    runs: runs.map(({ tasks: ignored, ...run }) => run),
  };
}

export function scopedTasks(tasks, view = "current", runKey = "") {
  return tasks.filter(task => (view === "history" ? task.historical : !task.historical) && (!runKey || task.runKey === runKey));
}

export function employeeWork(tasks, employeeId) {
  const own = tasks.filter(task => task.employeeId === employeeId);
  const date = task => String(task?.updatedAt || task?.completionTime || task?.timestamp || "");
  const latest = rows => rows.sort((a, b) => date(b).localeCompare(date(a)))[0];
  const latestCompleted = latest(own.filter(task => task.status === "Completed"));
  const afterCompletion = task => !latestCompleted || date(task) >= date(latestCompleted);
  return {
    active: latest(own.filter(task => task.status === "In Progress" && !task.staleProgress)),
    stale: latest(own.filter(task => task.status === "In Progress" && task.staleProgress && afterCompletion(task))),
    next: latest(own.filter(task => task.status === "Queued")),
    blocked: latest(own.filter(task => task.status === "Blocked" && afterCompletion(task))),
    latestCompleted,
    olderBlockedCount: own.filter(task => task.status === "Blocked" && !afterCompletion(task)).length,
    olderStaleCount: own.filter(task => task.status === "In Progress" && task.staleProgress && !afterCompletion(task)).length,
  };
}

export function runStatus(run) {
  if (run.pending) return "active";
  if (run.blockedCount > 0) return "blocked";
  if (run.taskCount > 0 && run.completedCount === run.taskCount) return "completed";
  return "other";
}

export function filterRuns(runs, { status = "all", search = "", runKey = "" } = {}) {
  const query = search.trim().toLowerCase();
  return runs.filter(run => (!runKey || run.key === runKey) &&
    (status === "all" || (status === "archived" ? run.archived : runStatus(run) === status)) &&
    (!query || [run.projectId, run.label, run.key].some(value => String(value || "").toLowerCase().includes(query))));
}

export function selectRunKeys(runs, kind, limit = 100) {
  return runs.filter(run => !run.pending && (
    kind === "all" || (kind === "archived" && run.archived) ||
    (run.canArchive && (kind === "blocked" || kind === "completed") && runStatus(run) === kind)
  )).slice(0, limit).map(run => run.key);
}
