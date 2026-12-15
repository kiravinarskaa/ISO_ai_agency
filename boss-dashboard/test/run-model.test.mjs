import assert from "node:assert/strict";
import test from "node:test";
import { decorateRuns, employeeWork, runStatus, scopedTasks } from "../public/run-model.js";

test("a successful email retry is the current run, not joined to its blocked first attempt", () => {
  const projectId = "INTAKE-fcf83c14c08b1acc25dc0587";
  const originalTaskId = "fc796d59-73a2-41a7-beef-0ed13ac92aad";
  const retryTaskId = "2038ebf7-409c-4917-adc7-af630380b535";
  const tasks = [
    {
      taskId: originalTaskId, parentTaskId: originalTaskId, projectId,
      employeeId: "client-manager", executionMode: "email-intake-eight-agent",
      timestamp: "2026-12-13T08:40:00.000Z", status: "Completed",
      updatedAt: "2026-12-13T10:05:39.473Z", title: "Original request",
    },
    {
      taskId: "old-council-stage", parentTaskId: originalTaskId, projectId,
      employeeId: "council", executionMode: "email-intake-eight-agent-council-stage",
      timestamp: "2026-12-13T08:44:43.000Z", status: "Blocked",
      updatedAt: "2026-12-13T08:44:43.677Z", title: "Council review",
    },
    {
      taskId: retryTaskId, parentTaskId: originalTaskId, projectId,
      employeeId: "client-manager", executionMode: "email-intake-eight-agent-retry",
      timestamp: "2026-12-13T10:04:21.287Z", status: "Completed",
      updatedAt: "2026-12-13T10:05:33.356Z", title: "Retried request",
    },
    {
      taskId: "new-council-stage", parentTaskId: retryTaskId, projectId,
      employeeId: "council", executionMode: "email-intake-eight-agent-council-stage",
      timestamp: "2026-12-13T10:04:31.000Z", status: "Completed",
      updatedAt: "2026-12-13T10:05:22.082Z", title: "Council review",
    },
    {
      taskId: "new-pm-stage", parentTaskId: retryTaskId, projectId,
      employeeId: "project-manager", executionMode: "email-intake-eight-agent-stage",
      timestamp: "2026-12-13T10:04:32.000Z", status: "Completed",
      updatedAt: "2026-12-13T10:05:31.826Z", title: "Project Manager",
    },
  ];
  const decorated = decorateRuns(tasks);
  const currentTasks = scopedTasks(decorated.tasks, "current");
  const historyTasks = scopedTasks(decorated.tasks, "history");
  const currentCouncil = employeeWork(currentTasks, "council");

  assert.deepEqual(currentTasks.map(task => task.taskId).sort(),
    [retryTaskId, "new-council-stage", "new-pm-stage"].sort());
  assert.equal(currentCouncil.latestCompleted?.taskId, "new-council-stage");
  assert.equal(currentCouncil.blocked, undefined);
  assert.equal(decorated.runs.find(run => run.key === `task:${retryTaskId}`)?.historical, false);
  assert.equal(decorated.runs.find(run => run.key === `task:${originalTaskId}`)?.historical, true);
  assert.equal(historyTasks.some(task => task.taskId === "old-council-stage"), true);
  assert.equal(runStatus(decorated.runs.find(run => run.key === `task:${retryTaskId}`)), "completed");
});
