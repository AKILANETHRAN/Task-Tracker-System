import {
  DEFAULT_STATUS,
  getTodayDateKeyIST,
  isTaskOverdue,
  parseTaskDateKey,
} from '../../src/data/tasks.js';

export const SYSTEM_ACTOR = Object.freeze({
  id: null,
  name: 'System (Auto-Scheduler)',
  role: 'system',
});

export const AUTO_STATUS_ACTION = 'STATUS_AUTO_UPDATED';

/**
 * Find any tasks holding unusual status values outside the standard workflow
 * so they can be preserved and reported without silent modification.
 */
export async function getUnusualTaskStatuses(db) {
  return db.queryAll(
    `SELECT ts.task_id, ts.status
     FROM task_statuses ts
     WHERE ts.status NOT IN ('Pending', 'In Progress', 'Review', 'Completed')
     ORDER BY ts.task_id ASC`
  );
}

/**
 * Compute authoritative summary counts from task rows using Asia/Kolkata dates.
 * Overdue is independent of workflow status counts (Completed tasks are never Overdue).
 */
export function computeDashboardSummary(tasks, referenceDate = new Date()) {
  let pending = 0;
  let inProgress = 0;
  let review = 0;
  let completed = 0;
  let overdue = 0;

  for (const task of tasks) {
    const status = task.status || DEFAULT_STATUS;
    if (status === 'Pending') {
      pending += 1;
    } else if (status === 'In Progress') {
      inProgress += 1;
    } else if (status === 'Review') {
      review += 1;
    } else if (status === 'Completed') {
      completed += 1;
    }

    if (isTaskOverdue(task, status, referenceDate)) {
      overdue += 1;
    }
  }

  const total = tasks.length;
  const completionPct = total > 0 ? Math.round((completed / total) * 100) : 0;

  return {
    total,
    pending,
    inProgress,
    review,
    completed,
    overdue,
    completionPct,
    todayIST: getTodayDateKeyIST(referenceDate),
  };
}

/**
 * Automatically and idempotently transition eligible 'Pending' tasks whose
 * start_date has arrived (Asia/Kolkata calendar date) to 'In Progress'.
 *
 * Guarantees:
 * - Only 'Pending' tasks are eligible.
 * - Never modifies 'In Progress', 'Review', 'Completed', or unusual statuses.
 * - Handles missed cron runs by catching up all Pending tasks with start_date <= todayIST.
 * - Records each automatic transition in activity_logs with system actor.
 * - Idempotent across repeated or concurrent executions (no duplicate logs).
 */
export async function reconcilePendingTasks(
  db,
  { referenceDate = new Date(), trigger = 'auto' } = {}
) {
  const todayIST = getTodayDateKeyIST(referenceDate);
  const timestamp = (
    referenceDate instanceof Date ? referenceDate : new Date(referenceDate)
  ).toISOString();

  // Lightweight read-only pre-check avoids opening a write transaction on every poll
  // when no Pending tasks are eligible for activation.
  const preCandidates = await db.queryAll(
    `SELECT t.id, t.start_date
     FROM tasks t
     LEFT JOIN task_statuses ts ON ts.task_id = t.id
     WHERE COALESCE(ts.status, 'Pending') = 'Pending'
     ORDER BY t.excel_row ASC`
  );
  const hasEligible = preCandidates.some((row) => {
    const startKey = parseTaskDateKey(row.start_date);
    return Boolean(startKey && todayIST >= startKey);
  });

  if (!hasEligible) {
    return {
      todayIST,
      trigger,
      evaluatedCount: preCandidates.length,
      updatedCount: 0,
      updatedTaskIds: [],
    };
  }

  return db.transaction(async (tx) => {
    const candidates = await tx.queryAll(
      `SELECT t.id, t.start_date, ts.task_id AS status_task_id, ts.status
       FROM tasks t
       LEFT JOIN task_statuses ts ON ts.task_id = t.id
       WHERE COALESCE(ts.status, 'Pending') = 'Pending'
       ORDER BY t.excel_row ASC`
    );

    const eligible = candidates.filter((row) => {
      const startKey = parseTaskDateKey(row.start_date);
      return Boolean(startKey && todayIST >= startKey);
    });

    const updatedTaskIds = [];

    for (const task of eligible) {
      let changed = 0;

      if (task.status_task_id) {
        const res = await tx.execute(
          `UPDATE task_statuses
           SET status = 'In Progress',
               updated_by = NULL,
               updated_by_name = ?,
               updated_at = ?
           WHERE task_id = ? AND status = 'Pending'`,
          [SYSTEM_ACTOR.name, timestamp, task.id]
        );
        changed = res.changes;
      } else {
        const res = await tx.execute(
          `INSERT INTO task_statuses (
             task_id, status, updated_by, updated_by_name, updated_at
           )
           VALUES (?, 'In Progress', NULL, ?, ?)
           ON CONFLICT(task_id) DO NOTHING`,
          [task.id, SYSTEM_ACTOR.name, timestamp]
        );
        changed = res.changes;
      }

      if (changed === 1) {
        const existingAutoLog = await tx.queryOne(
          `SELECT id FROM activity_logs
           WHERE task_id = ?
             AND action = ?
             AND old_value = 'Pending'
             AND new_value = 'In Progress'
             AND user_role = 'system'
           LIMIT 1`,
          [task.id, AUTO_STATUS_ACTION]
        );

        if (!existingAutoLog) {
          await tx.execute(
            `INSERT INTO activity_logs (
               task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
             )
             VALUES (?, NULL, ?, ?, ?, 'Pending', 'In Progress', ?)`,
            [
              task.id,
              SYSTEM_ACTOR.name,
              SYSTEM_ACTOR.role,
              AUTO_STATUS_ACTION,
              timestamp,
            ]
          );
        }

        updatedTaskIds.push(task.id);
      }
    }

    return {
      todayIST,
      trigger,
      evaluatedCount: candidates.length,
      updatedCount: updatedTaskIds.length,
      updatedTaskIds,
    };
  });
}
