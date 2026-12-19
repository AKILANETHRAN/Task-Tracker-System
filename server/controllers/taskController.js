import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
} from '../../src/data/tasks.js';
import { getDatabase } from '../config/database.js';
import {
  ROLES,
  evaluateStatusTransition,
  isOwnerAssignedTaskRow,
  isTaskAssignedToStudentRow,
} from '../utils/permissions.js';
import {
  computeDashboardSummary,
  getUnusualTaskStatuses,
  reconcilePendingTasks,
} from '../utils/statusScheduler.js';
import {
  validateOwnerBody,
  validateReviewBody,
  validateStatusBody,
} from '../utils/validators.js';

const TASK_SELECT_SQL = `
  SELECT
    t.id,
    t.excel_row,
    t.day,
    t.title,
    t.original_owner,
    t.assigned_owner,
    t.batch,
    t.start_date,
    t.end_date,
    t.duration,
    t.stage,
    t.dependencies,
    t.milestone,
    t.created_at,
    COALESCE(ts.status, '${DEFAULT_STATUS}') AS status,
    ts.updated_by,
    COALESCE(uu.name, ts.updated_by_name) AS updated_by_name,
    ts.updated_at,
    ts.completed_by,
    COALESCE(cu.name, ts.completed_by_name) AS completed_by_name,
    ts.completed_at,
    r.review_status,
    r.reviewed_by,
    COALESCE(ru.name, r.reviewed_by_name) AS reviewed_by_name,
    r.reviewed_at
  FROM tasks t
  LEFT JOIN task_statuses ts ON ts.task_id = t.id
  LEFT JOIN users uu ON uu.id = ts.updated_by
  LEFT JOIN users cu ON cu.id = ts.completed_by
  LEFT JOIN owner_reviews r ON r.task_id = t.id
  LEFT JOIN users ru ON ru.id = r.reviewed_by
`;

async function formatTaskRow(row, db, ownerNamesSet = null) {
  const isOwnerTask = await isOwnerAssignedTaskRow(row, db, ownerNamesSet);

  return {
    id: row.id,
    excelRow: row.excel_row,
    day: row.day,
    title: row.title,
    originalOwner: row.original_owner,
    assignedOwner: row.assigned_owner,
    batch: row.batch,
    startDate: row.start_date,
    endDate: row.end_date,
    duration: row.duration,
    stage: row.stage,
    dependencies: row.dependencies,
    milestone: row.milestone,
    createdAt: row.created_at,
    status: row.status,
    updatedBy: row.updated_by_name || null,
    updatedAt: row.updated_at || null,
    completedBy: row.completed_by_name || null,
    completedAt: row.completed_at || null,
    isOwnerTask,
    reviewStatus: isOwnerTask
      ? row.review_status || DEFAULT_OWNER_REVIEW_STATUS
      : null,
    reviewedBy: isOwnerTask ? row.reviewed_by_name || null : null,
    reviewedAt: isOwnerTask ? row.reviewed_at || null : null,
  };
}

async function getFormattedTaskById(db, taskId) {
  const row = await db.queryOne(`${TASK_SELECT_SQL} WHERE t.id = ?`, [taskId]);
  return row ? formatTaskRow(row, db) : null;
}

export async function getTasks(req, res, next) {
  try {
    const db = await getDatabase();

    // Server-side reconciliation ensures missed cron runs do not leave
    // eligible Pending tasks stuck after their IST start date arrives.
    const reconciliation = await reconcilePendingTasks(db, {
      trigger: 'fetch_reconcile',
    });

    const [rows, students, owners, unusualStatuses] = await Promise.all([
      db.queryAll(`${TASK_SELECT_SQL} ORDER BY t.excel_row ASC`),
      db.queryAll(
        "SELECT id, name, role FROM users WHERE role = 'student' ORDER BY name ASC"
      ),
      db.queryAll("SELECT name FROM users WHERE role = 'owner'"),
      getUnusualTaskStatuses(db),
    ]);

    const ownerNamesSet = new Set(
      owners.map((owner) => (owner.name || '').trim().toLowerCase()).filter(Boolean)
    );

    const tasks = await Promise.all(
      rows.map((row) => formatTaskRow(row, db, ownerNamesSet))
    );

    const summary = computeDashboardSummary(tasks);

    return res.status(200).json({
      tasks,
      students,
      summary,
      autoUpdatedCount: reconciliation.updatedCount,
      unusualStatuses,
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskStatus(req, res, next) {
  try {
    const role = req.user?.role;
    if (role !== ROLES.STUDENT && role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: Mentors have read-only access and cannot update task statuses.',
      });
    }

    const validation = validateStatusBody(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const { id: taskId } = req.params;
    const { status: nextStatus } = validation;
    const db = await getDatabase();

    // Ensure eligible Pending tasks reflect their current IST state before evaluating transitions.
    await reconcilePendingTasks(db, { trigger: 'status_update_check' });

    const timestamp = new Date().toISOString();
    const isCompleted = nextStatus === 'Completed';

    const outcome = await db.transaction(async (tx) => {
      const task = await tx.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
      if (!task) {
        return {
          ok: false,
          status: 404,
          error: `Task '${taskId}' not found.`,
        };
      }

      const lockClause = tx.isPostgres ? ' FOR UPDATE' : '';
      const existingStatusRow = await tx.queryOne(
        `SELECT task_id, status FROM task_statuses WHERE task_id = ?${lockClause}`,
        [taskId]
      );
      const oldStatus = existingStatusRow?.status || DEFAULT_STATUS;

      const assignedToStudent =
        role === ROLES.STUDENT ? isTaskAssignedToStudentRow(task, req.user) : false;

      const transition = evaluateStatusTransition({
        currentStatus: oldStatus,
        nextStatus,
        userRole: role,
        isAssignedToStudent: assignedToStudent,
      });

      if (!transition.allowed) {
        return {
          ok: false,
          status: transition.status,
          error: transition.error,
        };
      }

      const updateResult = existingStatusRow
        ? await tx.execute(
            `UPDATE task_statuses
             SET status = ?,
                 updated_by = ?,
                 updated_by_name = ?,
                 updated_at = ?,
                 completed_by = ?,
                 completed_by_name = ?,
                 completed_at = ?
             WHERE task_id = ? AND status = ?`,
            [
              nextStatus,
              req.user.id,
              req.user.name,
              timestamp,
              isCompleted ? req.user.id : null,
              isCompleted ? req.user.name : null,
              isCompleted ? timestamp : null,
              taskId,
              oldStatus,
            ]
          )
        : await tx.execute(
            `INSERT INTO task_statuses (
               task_id, status, updated_by, updated_by_name, updated_at,
               completed_by, completed_by_name, completed_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(task_id) DO NOTHING`,
            [
              taskId,
              nextStatus,
              req.user.id,
              req.user.name,
              timestamp,
              isCompleted ? req.user.id : null,
              isCompleted ? req.user.name : null,
              isCompleted ? timestamp : null,
            ]
          );

      if (updateResult.changes !== 1) {
        return {
          ok: false,
          status: 409,
          error: 'Task status was changed by another request. Please refresh and try again.',
        };
      }

      await tx.execute(
        `INSERT INTO activity_logs (
           task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
         )
         VALUES (?, ?, ?, ?, 'STATUS_UPDATED', ?, ?, ?)`,
        [
          taskId,
          req.user.id,
          req.user.name,
          req.user.role,
          oldStatus,
          nextStatus,
          timestamp,
        ]
      );

      return { ok: true };
    });

    if (!outcome.ok) {
      return res.status(outcome.status).json({ error: outcome.error });
    }

    return res.status(200).json({
      task: await getFormattedTaskById(db, taskId),
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskOwner(req, res, next) {
  try {
    if (req.user?.role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: only Owners can reassign task owners.',
      });
    }

    const validation = validateOwnerBody(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const { id: taskId } = req.params;
    const { assignedOwner, studentId } = validation;
    const db = await getDatabase();

    const task = await db.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
    if (!task) {
      return res.status(404).json({ error: `Task '${taskId}' not found.` });
    }

    const targetStudent = studentId
      ? await db.queryOne(
          "SELECT id, name, role FROM users WHERE id = ? AND role = 'student'",
          [studentId]
        )
      : await db.queryOne(
          "SELECT id, name, role FROM users WHERE LOWER(TRIM(name)) = LOWER(?) AND role = 'student'",
          [assignedOwner]
        );

    if (!targetStudent) {
      return res.status(400).json({
        error: 'Task owner can only be reassigned to a registered Student.',
      });
    }

    const oldOwner = task.assigned_owner;
    const timestamp = new Date().toISOString();

    await db.transaction(async (tx) => {
      await tx.execute('UPDATE tasks SET assigned_owner = ? WHERE id = ?', [
        targetStudent.name,
        taskId,
      ]);

      await tx.execute(
        `INSERT INTO activity_logs (
           task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
         )
         VALUES (?, ?, ?, ?, 'OWNER_REASSIGNED', ?, ?, ?)`,
        [
          taskId,
          req.user.id,
          req.user.name,
          req.user.role,
          oldOwner,
          targetStudent.name,
          timestamp,
        ]
      );
    });

    return res.status(200).json({
      task: await getFormattedTaskById(db, taskId),
    });
  } catch (error) {
    return next(error);
  }
}

export async function updateTaskReview(req, res, next) {
  try {
    if (req.user?.role !== ROLES.OWNER) {
      return res.status(403).json({
        error: 'Permission denied: only Owners can update Owner Review Status.',
      });
    }

    const validation = validateReviewBody(req.body);
    if (!validation.valid) {
      return res.status(validation.status).json({ error: validation.error });
    }

    const { id: taskId } = req.params;
    const { reviewStatus: nextReviewStatus } = validation;
    const db = await getDatabase();

    const task = await db.queryOne('SELECT * FROM tasks WHERE id = ?', [taskId]);
    if (!task) {
      return res.status(404).json({ error: `Task '${taskId}' not found.` });
    }

    if (!(await isOwnerAssignedTaskRow(task, db))) {
      return res.status(403).json({
        error:
          'Permission denied: Owner Review Status applies only to Owner-assigned tasks.',
      });
    }

    const existingReview = await db.queryOne(
      'SELECT review_status FROM owner_reviews WHERE task_id = ?',
      [taskId]
    );
    const oldReviewStatus =
      existingReview?.review_status || DEFAULT_OWNER_REVIEW_STATUS;
    const timestamp = new Date().toISOString();

    await db.transaction(async (tx) => {
      await tx.execute(
        `INSERT INTO owner_reviews (
           task_id, review_status, reviewed_by, reviewed_by_name, reviewed_at
         )
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(task_id) DO UPDATE SET
           review_status = excluded.review_status,
           reviewed_by = excluded.reviewed_by,
           reviewed_by_name = excluded.reviewed_by_name,
           reviewed_at = excluded.reviewed_at`,
        [taskId, nextReviewStatus, req.user.id, req.user.name, timestamp]
      );

      await tx.execute(
        `INSERT INTO activity_logs (
           task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
         )
         VALUES (?, ?, ?, ?, 'REVIEW_UPDATED', ?, ?, ?)`,
        [
          taskId,
          req.user.id,
          req.user.name,
          req.user.role,
          oldReviewStatus,
          nextReviewStatus,
          timestamp,
        ]
      );
    });

    return res.status(200).json({
      task: await getFormattedTaskById(db, taskId),
    });
  } catch (error) {
    return next(error);
  }
}

export async function getActivityLogs(req, res, next) {
  try {
    const db = await getDatabase();
    const taskId =
      typeof req.query.taskId === 'string' ? req.query.taskId.trim() : '';
    const requestedLimit = Number.parseInt(req.query.limit, 10);
    const limit =
      Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(requestedLimit, 200)
        : 100;

    const baseQuery = `
      SELECT
        al.id,
        al.task_id,
        t.title AS task_title,
        al.user_id,
        COALESCE(u.name, al.user_name, 'Deleted User') AS user_name,
        COALESCE(u.role, al.user_role, 'unknown') AS user_role,
        al.action,
        al.old_value,
        al.new_value,
        al.created_at
      FROM activity_logs al
      LEFT JOIN users u ON u.id = al.user_id
      JOIN tasks t ON t.id = al.task_id
    `;

    const rows = taskId
      ? await db.queryAll(
          `${baseQuery} WHERE al.task_id = ? ORDER BY al.id DESC LIMIT ?`,
          [taskId, limit]
        )
      : await db.queryAll(`${baseQuery} ORDER BY al.id DESC LIMIT ?`, [limit]);

    return res.status(200).json({
      logs: rows,
    });
  } catch (error) {
    return next(error);
  }
}
