import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
} from '../../src/data/tasks.js';
import { getDatabase } from '../config/database.js';
import {
  ROLES,
  isOwnerAssignedTaskRow,
  isTaskAssignedToStudentRow,
} from '../utils/permissions.js';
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

function formatTaskRow(row, db) {
  const isOwnerTask = isOwnerAssignedTaskRow(row, db);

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

function getFormattedTaskById(db, taskId) {
  const row = db
    .prepare(`${TASK_SELECT_SQL} WHERE t.id = ?`)
    .get(taskId);
  return row ? formatTaskRow(row, db) : null;
}

export function getTasks(req, res) {
  const db = getDatabase();
  const rows = db
    .prepare(`${TASK_SELECT_SQL} ORDER BY t.excel_row ASC`)
    .all();

  const students = db
    .prepare(
      "SELECT id, name, role FROM users WHERE role = 'student' ORDER BY name ASC"
    )
    .all();

  return res.status(200).json({
    tasks: rows.map((row) => formatTaskRow(row, db)),
    students,
  });
}

export function updateTaskStatus(req, res) {
  if (req.user?.role !== ROLES.STUDENT) {
    return res.status(403).json({
      error: 'Permission denied: only Students can update task statuses.',
    });
  }

  const validation = validateStatusBody(req.body);
  if (!validation.valid) {
    return res.status(validation.status).json({ error: validation.error });
  }

  const { id: taskId } = req.params;
  const { status: nextStatus } = validation;
  const db = getDatabase();

  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!task) {
    return res.status(404).json({ error: `Task '${taskId}' not found.` });
  }

  if (!isTaskAssignedToStudentRow(task, req.user)) {
    return res.status(403).json({
      error: 'Permission denied: Students can update status only on tasks assigned to them.',
    });
  }

  const existingStatusRow = db
    .prepare('SELECT status FROM task_statuses WHERE task_id = ?')
    .get(taskId);
  const oldStatus = existingStatusRow?.status || DEFAULT_STATUS;
  const timestamp = new Date().toISOString();
  const isCompleted = nextStatus === 'Completed';

  const applyUpdate = db.transaction(() => {
    db.prepare(
      `INSERT INTO task_statuses (
         task_id, status, updated_by, updated_by_name, updated_at,
         completed_by, completed_by_name, completed_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(task_id) DO UPDATE SET
         status = excluded.status,
         updated_by = excluded.updated_by,
         updated_by_name = excluded.updated_by_name,
         updated_at = excluded.updated_at,
         completed_by = excluded.completed_by,
         completed_by_name = excluded.completed_by_name,
         completed_at = excluded.completed_at`
    ).run(
      taskId,
      nextStatus,
      req.user.id,
      req.user.name,
      timestamp,
      isCompleted ? req.user.id : null,
      isCompleted ? req.user.name : null,
      isCompleted ? timestamp : null
    );

    db.prepare(
      `INSERT INTO activity_logs (
         task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
       )
       VALUES (?, ?, ?, ?, 'STATUS_UPDATED', ?, ?, ?)`
    ).run(
      taskId,
      req.user.id,
      req.user.name,
      req.user.role,
      oldStatus,
      nextStatus,
      timestamp
    );
  });

  applyUpdate();

  return res.status(200).json({
    task: getFormattedTaskById(db, taskId),
  });
}

export function updateTaskOwner(req, res) {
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
  const db = getDatabase();

  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!task) {
    return res.status(404).json({ error: `Task '${taskId}' not found.` });
  }

  const targetStudent = studentId
    ? db
        .prepare("SELECT id, name, role FROM users WHERE id = ? AND role = 'student'")
        .get(studentId)
    : db
        .prepare(
          "SELECT id, name, role FROM users WHERE LOWER(TRIM(name)) = LOWER(?) AND role = 'student'"
        )
        .get(assignedOwner);

  if (!targetStudent) {
    return res.status(400).json({
      error: 'Task owner can only be reassigned to a registered Student.',
    });
  }

  const oldOwner = task.assigned_owner;
  const timestamp = new Date().toISOString();

  const applyUpdate = db.transaction(() => {
    db.prepare('UPDATE tasks SET assigned_owner = ? WHERE id = ?').run(
      targetStudent.name,
      taskId
    );

    db.prepare(
      `INSERT INTO activity_logs (
         task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
       )
       VALUES (?, ?, ?, ?, 'OWNER_REASSIGNED', ?, ?, ?)`
    ).run(
      taskId,
      req.user.id,
      req.user.name,
      req.user.role,
      oldOwner,
      targetStudent.name,
      timestamp
    );
  });

  applyUpdate();

  return res.status(200).json({
    task: getFormattedTaskById(db, taskId),
  });
}

export function updateTaskReview(req, res) {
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
  const db = getDatabase();

  const task = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
  if (!task) {
    return res.status(404).json({ error: `Task '${taskId}' not found.` });
  }

  if (!isOwnerAssignedTaskRow(task, db)) {
    return res.status(403).json({
      error:
        'Permission denied: Owner Review Status applies only to Owner-assigned tasks.',
    });
  }

  const existingReview = db
    .prepare('SELECT review_status FROM owner_reviews WHERE task_id = ?')
    .get(taskId);
  const oldReviewStatus =
    existingReview?.review_status || DEFAULT_OWNER_REVIEW_STATUS;
  const timestamp = new Date().toISOString();

  const applyUpdate = db.transaction(() => {
    db.prepare(
      `INSERT INTO owner_reviews (
         task_id, review_status, reviewed_by, reviewed_by_name, reviewed_at
       )
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(task_id) DO UPDATE SET
         review_status = excluded.review_status,
         reviewed_by = excluded.reviewed_by,
         reviewed_by_name = excluded.reviewed_by_name,
         reviewed_at = excluded.reviewed_at`
    ).run(taskId, nextReviewStatus, req.user.id, req.user.name, timestamp);

    db.prepare(
      `INSERT INTO activity_logs (
         task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
       )
       VALUES (?, ?, ?, ?, 'REVIEW_UPDATED', ?, ?, ?)`
    ).run(
      taskId,
      req.user.id,
      req.user.name,
      req.user.role,
      oldReviewStatus,
      nextReviewStatus,
      timestamp
    );
  });

  applyUpdate();

  return res.status(200).json({
    task: getFormattedTaskById(db, taskId),
  });
}

export function getActivityLogs(req, res) {
  const db = getDatabase();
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
    ? db
        .prepare(`${baseQuery} WHERE al.task_id = ? ORDER BY al.id DESC LIMIT ?`)
        .all(taskId, limit)
    : db
        .prepare(`${baseQuery} ORDER BY al.id DESC LIMIT ?`)
        .all(limit);

  return res.status(200).json({
    logs: rows,
  });
}
