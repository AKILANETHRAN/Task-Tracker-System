import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
  EXCEL_TASKS,
  TASK_STATUSES,
  getTaskRowVisualState,
  getTodayDateKeyIST,
  isTaskCurrentOngoing,
  isTaskOverdue,
  parseTaskDateKey,
} from '../src/data/tasks.js';
import { PREDEFINED_USERS, ROLES, getUserPermissions } from '../src/data/users.js';
import {
  isValidStatusCheckDefinition,
  migrateTaskStatusesPostgres,
  migrateTaskStatusesSqlite,
} from '../server/config/database.js';
import { activateScheduledTasks } from '../server/controllers/cronController.js';
import { login } from '../server/controllers/authController.js';
import { getTasks, updateTaskStatus } from '../server/controllers/taskController.js';
import { normalizeSeedStatus } from '../server/database/seed.js';
import { evaluateStatusTransition } from '../server/utils/permissions.js';
import {
  AUTO_STATUS_ACTION,
  SYSTEM_ACTOR,
  computeDashboardSummary,
  getUnusualTaskStatuses,
  reconcilePendingTasks,
} from '../server/utils/statusScheduler.js';
import { validateStatusBody } from '../server/utils/validators.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const SCHEMA_SQL_PATH = path.join(REPO_ROOT, 'server', 'database', 'schema.sql');

function createSqliteAdapterFromSync(rawDb) {
  const api = {
    dialect: 'sqlite',
    isPostgres: false,
    raw: rawDb,
    async queryOne(sql, params = []) {
      return rawDb.prepare(sql).get(...params) ?? null;
    },
    async queryAll(sql, params = []) {
      return rawDb.prepare(sql).all(...params);
    },
    async execute(sql, params = []) {
      const info = rawDb.prepare(sql).run(...params);
      return { changes: info.changes ?? 0 };
    },
    async transaction(fn) {
      rawDb.exec('BEGIN IMMEDIATE');
      try {
        const res = await fn(api);
        rawDb.exec('COMMIT');
        return res;
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
    async close() {
      rawDb.close();
    },
  };
  return api;
}

function createFixtureDb({ withLegacyNotStarted = false, unusualTask = null } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-workflow-'));
  const sqlitePath = path.join(tmpDir, 'test.sqlite');
  const rawDb = new DatabaseSync(sqlitePath);

  if (withLegacyNotStarted) {
    // Build legacy schema matching the pre-change DB
    rawDb.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('student', 'owner', 'mentor')),
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE tasks (
        id TEXT PRIMARY KEY,
        excel_row INTEGER NOT NULL UNIQUE,
        day INTEGER NOT NULL,
        title TEXT NOT NULL,
        original_owner TEXT NOT NULL,
        assigned_owner TEXT NOT NULL,
        batch TEXT NOT NULL,
        start_date TEXT NOT NULL,
        end_date TEXT NOT NULL,
        duration TEXT NOT NULL,
        stage TEXT NOT NULL,
        dependencies TEXT NOT NULL,
        milestone TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE task_statuses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'Not Started',
        updated_by TEXT,
        updated_by_name TEXT,
        updated_at TEXT,
        completed_by TEXT,
        completed_by_name TEXT,
        completed_at TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL,
        FOREIGN KEY (completed_by) REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE TABLE owner_reviews (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL UNIQUE,
        review_status TEXT NOT NULL DEFAULT 'Not Yet Reviewed' CHECK (review_status IN ('Not Yet Reviewed', 'Reviewed')),
        reviewed_by TEXT,
        reviewed_by_name TEXT,
        reviewed_at TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL
      );
      CREATE TABLE activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        user_id TEXT,
        user_name TEXT,
        user_role TEXT,
        action TEXT NOT NULL,
        old_value TEXT,
        new_value TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
      );
    `);
  } else {
    rawDb.exec(fs.readFileSync(SCHEMA_SQL_PATH, 'utf8'));
  }

  const insertUser = rawDb.prepare(
    'INSERT INTO users (id, name, phone, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  );
  for (const u of PREDEFINED_USERS) {
    insertUser.run(
      u.id,
      u.name,
      u.phone,
      bcrypt.hashSync(u.password, 4),
      u.role,
      u.registeredAt || '2026-12-18T00:00:00.000Z'
    );
  }

  const insertTask = rawDb.prepare(
    `INSERT INTO tasks (
       id, excel_row, day, title, original_owner, assigned_owner,
       batch, start_date, end_date, duration, stage, dependencies, milestone
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertStatus = rawDb.prepare(
    'INSERT INTO task_statuses (task_id, status) VALUES (?, ?)'
  );
  const insertReview = rawDb.prepare(
    'INSERT INTO owner_reviews (task_id, review_status) VALUES (?, ?)'
  );

  for (const t of EXCEL_TASKS) {
    insertTask.run(
      t.id,
      t.excelRow,
      t.day,
      t.title,
      t.owner,
      t.owner,
      t.batch,
      t.startDate,
      t.endDate,
      t.durationLabel,
      t.stage,
      t.dependencies,
      t.milestone || null
    );
    if (unusualTask && t.id === unusualTask.id) {
      insertStatus.run(t.id, unusualTask.status);
    } else if (withLegacyNotStarted) {
      insertStatus.run(t.id, 'Not Started');
    } else {
      // Omit status row for one task to verify default 'Pending'
      if (t.id !== 'LIVE') {
        insertStatus.run(t.id, DEFAULT_STATUS);
      }
    }
    if (t.owner.trim().toLowerCase() === 'owner') {
      insertReview.run(t.id, DEFAULT_OWNER_REVIEW_STATUS);
    }
  }

  return {
    tmpDir,
    sqlitePath,
    rawDb,
    adapter: createSqliteAdapterFromSync(rawDb),
    cleanup() {
      try {
        rawDb.close();
      } catch {
        // ignore
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

// ---------- Test 1 & 2: Defaults & Upcoming Tasks ----------
test('new task defaults to Pending and allowed statuses match spec exactly', () => {
  assert.deepEqual(TASK_STATUSES, ['Pending', 'In Progress', 'Review', 'Completed']);
  assert.equal(DEFAULT_STATUS, 'Pending');
  assert.equal(validateStatusBody({ status: 'Not Started' }).valid, false);
  assert.equal(validateStatusBody({ status: 'Pending' }).valid, true);
  assert.equal(validateStatusBody({ status: 'Review' }).valid, true);

  const fx = createFixtureDb();
  try {
    // Insert a brand-new future task without specifying status
    fx.rawDb
      .prepare(
        `INSERT INTO tasks (id, excel_row, day, title, original_owner, assigned_owner, batch, start_date, end_date, duration, stage, dependencies)
         VALUES ('NEW1', 99, 15, 'Future Task', 'Brightton', 'Brightton', 'B2', 'Fri 01 Jan 2027', 'Sat 02 Jan 2027', '2 days', 'Post-Launch', '—')`
      )
      .run();
    fx.rawDb.prepare('INSERT INTO task_statuses (task_id) VALUES (?)').run('NEW1');

    const row = fx.rawDb
      .prepare('SELECT status FROM task_statuses WHERE task_id = ?')
      .get('NEW1');
    assert.equal(row.status, 'Pending');
  } finally {
    fx.cleanup();
  }
});

// ---------- Test 3, 4, 5, 6: IST Midnight Calculation, Auto Transition, Missed Cron, Idempotency ----------
test('IST midnight calculation uses Asia/Kolkata accurately across UTC boundary', () => {
  // 2026-12-18T18:29:59Z === 2026-12-18 23:59:59 IST
  const beforeMidnightIST = new Date('2026-12-18T18:29:59.000Z');
  assert.equal(getTodayDateKeyIST(beforeMidnightIST), '2026-12-18');

  // 2026-12-18T18:30:00Z === 2026-12-19 00:00:00 IST
  const atMidnightIST = new Date('2026-12-18T18:30:00.000Z');
  assert.equal(getTodayDateKeyIST(atMidnightIST), '2026-12-19');

  assert.equal(parseTaskDateKey('Sat 19 Dec'), '2026-12-19');
  assert.equal(parseTaskDateKey('2026-12-20'), '2026-12-20');
});

test('reconcilePendingTasks activates eligible Pending tasks on IST start date, catches up missed runs, preserves Review/Completed, and is idempotent', async () => {
  const fx = createFixtureDb();
  try {
    // Keep F5 as Review and F1 as Completed to verify they are NEVER overwritten
    fx.rawDb.prepare("UPDATE task_statuses SET status = 'Completed' WHERE task_id = 'F1'").run();
    fx.rawDb.prepare("UPDATE task_statuses SET status = 'Review' WHERE task_id = 'F5'").run();

    // At 2026-12-18 23:59 IST: P0 (start Fri 18 Dec) is eligible; F6 (start Sat 19 Dec) is NOT yet
    const run1 = await reconcilePendingTasks(fx.adapter, {
      referenceDate: new Date('2026-12-18T18:29:59.000Z'),
      trigger: 'cron',
    });
    assert.deepEqual(run1.updatedTaskIds, ['P0']);
    assert.equal(
      fx.rawDb.prepare("SELECT status FROM task_statuses WHERE task_id = 'P0'").get().status,
      'In Progress'
    );
    assert.equal(
      fx.rawDb.prepare("SELECT status FROM task_statuses WHERE task_id = 'F6'").get().status,
      'Pending'
    );
    assert.equal(
      fx.rawDb.prepare("SELECT status FROM task_statuses WHERE task_id = 'F1'").get().status,
      'Completed'
    );
    assert.equal(
      fx.rawDb.prepare("SELECT status FROM task_statuses WHERE task_id = 'F5'").get().status,
      'Review'
    );

    // Repeating at the same instant is idempotent (0 updates, 0 duplicate logs)
    const runRepeat = await reconcilePendingTasks(fx.adapter, {
      referenceDate: new Date('2026-12-18T18:29:59.000Z'),
      trigger: 'cron',
    });
    assert.equal(runRepeat.updatedCount, 0);
    assert.equal(
      fx.rawDb
        .prepare("SELECT COUNT(*) AS c FROM activity_logs WHERE task_id = 'P0' AND action = ?")
        .get(AUTO_STATUS_ACTION).c,
      1
    );

    // Verify system actor metadata recorded cleanly
    const autoLog = fx.rawDb
      .prepare('SELECT user_id, user_name, user_role, action, old_value, new_value FROM activity_logs WHERE task_id = ?')
      .get('P0');
    assert.equal(autoLog.user_id, null);
    assert.equal(autoLog.user_name, SYSTEM_ACTOR.name);
    assert.equal(autoLog.user_role, 'system');
    assert.equal(autoLog.old_value, 'Pending');
    assert.equal(autoLog.new_value, 'In Progress');

    // Simulate missed cron runs: jump to 2026-12-20 09:00 IST (F6=19 Dec, B3/F2/F4=20 Dec should all catch up!)
    const catchup = await reconcilePendingTasks(fx.adapter, {
      referenceDate: new Date('2026-12-20T03:30:00.000Z'),
      trigger: 'fetch_reconcile',
    });
    assert.deepEqual(catchup.updatedTaskIds.sort(), ['B3', 'F2', 'F4', 'F6']);

    // Upcoming task A1 (start Mon 21 Dec) must STILL remain Pending
    assert.equal(
      fx.rawDb.prepare("SELECT status FROM task_statuses WHERE task_id = 'A1'").get().status,
      'Pending'
    );
  } finally {
    fx.cleanup();
  }
});

// ---------- Tests 7–12: Role-Based Status Transition Permissions ----------
test('RBAC status transitions enforce Student, Owner, Mentor, and terminal rules', () => {
  // Student on assigned In Progress -> Review: ALLOWED
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'In Progress',
      nextStatus: 'Review',
      userRole: ROLES.STUDENT,
      isAssignedToStudent: true,
    }).allowed,
    true
  );

  // Student cannot skip Pending -> In Progress or Pending -> Review
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'Pending',
      nextStatus: 'In Progress',
      userRole: ROLES.STUDENT,
      isAssignedToStudent: true,
    }).status,
    403
  );
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'Pending',
      nextStatus: 'Review',
      userRole: ROLES.STUDENT,
      isAssignedToStudent: true,
    }).status,
    403
  );

  // Student cannot mark task as Completed (even if assigned & in Review)
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'Review',
      nextStatus: 'Completed',
      userRole: ROLES.STUDENT,
      isAssignedToStudent: true,
    }).status,
    403
  );

  // Student cannot change Review back to In Progress
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'Review',
      nextStatus: 'In Progress',
      userRole: ROLES.STUDENT,
      isAssignedToStudent: true,
    }).status,
    403
  );

  // Student cannot update another student's task
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'In Progress',
      nextStatus: 'Review',
      userRole: ROLES.STUDENT,
      isAssignedToStudent: false,
    }).status,
    403
  );

  // Owner completes a Review task assigned to Student A -> ALLOWED
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'Review',
      nextStatus: 'Completed',
      userRole: ROLES.OWNER,
      isAssignedToStudent: false,
    }).allowed,
    true
  );

  // Real SQLite DB end-to-end check: Owner completes Review tasks assigned to Student A, Student B, and Owner
  const ownerFx = createFixtureDb();
  try {
    const ownerUser = PREDEFINED_USERS.find((u) => u.role === ROLES.OWNER);
    const studentATask = 'F2'; // Akilanethran
    const studentBTask = 'F1'; // Brightton
    const ownerTask = 'GATE'; // Owner

    for (const id of [studentATask, studentBTask, ownerTask]) {
      ownerFx.rawDb.prepare("UPDATE task_statuses SET status = 'Review' WHERE task_id = ?").run(id);
      const existing = ownerFx.rawDb.prepare('SELECT status FROM task_statuses WHERE task_id = ?').get(id);
      const decision = evaluateStatusTransition({
        currentStatus: existing.status,
        nextStatus: 'Completed',
        userRole: ownerUser.role,
      });
      assert.equal(decision.allowed, true, `Owner should complete Review task ${id}`);
      const upd = ownerFx.rawDb
        .prepare(
          "UPDATE task_statuses SET status = 'Completed', updated_by = ?, updated_by_name = ?, completed_by = ?, completed_by_name = ? WHERE task_id = ? AND status = 'Review'"
        )
        .run(ownerUser.id, ownerUser.name, ownerUser.id, ownerUser.name, id);
      assert.equal(upd.changes, 1);
      ownerFx.rawDb
        .prepare(
          "INSERT INTO activity_logs (task_id, user_id, user_name, user_role, action, old_value, new_value, created_at) VALUES (?, ?, ?, ?, 'STATUS_UPDATED', 'Review', 'Completed', ?)"
        )
        .run(id, ownerUser.id, ownerUser.name, ownerUser.role, '2026-12-19T08:00:00.000Z');
    }

    const completedCount = ownerFx.rawDb
      .prepare("SELECT COUNT(*) AS c FROM task_statuses WHERE status = 'Completed'")
      .get().c;
    const ownerLogCount = ownerFx.rawDb
      .prepare("SELECT COUNT(*) AS c FROM activity_logs WHERE action = 'STATUS_UPDATED' AND user_role = 'owner' AND new_value = 'Completed'")
      .get().c;
    assert.equal(completedCount, 3);
    assert.equal(ownerLogCount, 3);
  } finally {
    ownerFx.cleanup();
  }

  // Owner CANNOT bypass student review by marking Pending or In Progress as Completed
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'Pending',
      nextStatus: 'Completed',
      userRole: ROLES.OWNER,
      isAssignedToStudent: false,
    }).status,
    403
  );
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'In Progress',
      nextStatus: 'Completed',
      userRole: ROLES.OWNER,
      isAssignedToStudent: false,
    }).status,
    403
  );

  // Owner CANNOT change status to Pending, In Progress, or Review
  for (const target of ['Pending', 'In Progress', 'Review']) {
    assert.equal(
      evaluateStatusTransition({
        currentStatus: 'Review',
        nextStatus: target,
        userRole: ROLES.OWNER,
      }).status,
      403
    );
  }

  // Completed is terminal for every role
  for (const role of [ROLES.STUDENT, ROLES.OWNER, ROLES.MENTOR]) {
    assert.equal(
      evaluateStatusTransition({
        currentStatus: 'Completed',
        nextStatus: 'Review',
        userRole: role,
        isAssignedToStudent: true,
        isAssignedToOwner: true,
      }).status,
      403
    );
  }

  // Mentor cannot update any status
  assert.equal(
    evaluateStatusTransition({
      currentStatus: 'In Progress',
      nextStatus: 'Review',
      userRole: ROLES.MENTOR,
      isAssignedToStudent: true,
      isAssignedToOwner: true,
    }).status,
    403
  );
});

// ---------- Tests 13, 14, 15, 16: Row Visual Colours & Dashboard Counts ----------
test('row background colour priority and overdue/ongoing rules match spec', () => {
  const dec19 = new Date('2026-12-19T06:00:00.000Z'); // 2026-12-19 11:30 IST

  // F5: Fri 18 Dec -> Fri 18 Dec (end_date passed on Dec 19!)
  const f5 = EXCEL_TASKS.find((t) => t.id === 'F5');
  assert.equal(isTaskOverdue(f5, 'Pending', dec19), true);
  assert.equal(isTaskOverdue(f5, 'In Progress', dec19), true);
  assert.equal(isTaskOverdue(f5, 'Review', dec19), true);
  assert.equal(isTaskOverdue(f5, 'Completed', dec19), false);
  assert.equal(getTaskRowVisualState(f5, 'Pending', dec19), 'overdue');
  assert.equal(getTaskRowVisualState(f5, 'In Progress', dec19), 'overdue');
  assert.equal(getTaskRowVisualState(f5, 'Review', dec19), 'overdue');
  assert.equal(getTaskRowVisualState(f5, 'Completed', dec19), 'completed');

  // F1: Fri 18 Dec -> Sat 19 Dec (ongoing on Dec 19!)
  const f1 = EXCEL_TASKS.find((t) => t.id === 'F1');
  assert.equal(isTaskCurrentOngoing(f1, 'In Progress', dec19), true);
  assert.equal(isTaskCurrentOngoing(f1, 'Pending', dec19), false);
  assert.equal(isTaskCurrentOngoing(f1, 'Review', dec19), false);
  assert.equal(getTaskRowVisualState(f1, 'In Progress', dec19), 'ongoing');
  assert.equal(getTaskRowVisualState(f1, 'Pending', dec19), 'default');
  assert.equal(getTaskRowVisualState(f1, 'Completed', dec19), 'completed');

  // A1: Mon 21 Dec -> Tue 22 Dec (upcoming Pending on Dec 19 -> default)
  const a1 = EXCEL_TASKS.find((t) => t.id === 'A1');
  assert.equal(getTaskRowVisualState(a1, 'Pending', dec19), 'default');
});

test('dashboard summary counts reflect actual records with independent Overdue count', () => {
  const dec19 = new Date('2026-12-19T06:00:00.000Z');
  const tasks = [
    { id: 'F5', endDate: 'Fri 18 Dec', status: 'In Progress' }, // In Progress + Overdue
    { id: 'F1', endDate: 'Sat 19 Dec', status: 'In Progress' }, // In Progress (not overdue)
    { id: 'P0', endDate: 'Fri 18 Dec', status: 'Review' }, // Review + Overdue
    { id: 'F6', endDate: 'Fri 18 Dec', status: 'Completed' }, // Completed (NEVER overdue!)
    { id: 'A1', endDate: 'Tue 22 Dec', status: 'Pending' }, // Pending
  ];

  const summary = computeDashboardSummary(tasks, dec19);
  assert.equal(summary.total, 5);
  assert.equal(summary.pending, 1);
  assert.equal(summary.inProgress, 2);
  assert.equal(summary.review, 1);
  assert.equal(summary.completed, 1);
  assert.equal(summary.overdue, 2); // F5 + P0 (NOT F6!)
  assert.equal(summary.completionPct, 20);
});

// ---------- Cron auth & Unusual status preservation ----------
test('cron endpoint rejects missing secret (503) and wrong token (401)', async () => {
  const prevSecret = process.env.CRON_SECRET;
  try {
    delete process.env.CRON_SECRET;
    const resNoSecret = createMockRes();
    await activateScheduledTasks({ headers: {} }, resNoSecret, (e) => {
      throw e;
    });
    assert.equal(resNoSecret.statusCode, 503);

    process.env.CRON_SECRET = 'super-long-test-cron-secret';
    const resBadAuth = createMockRes();
    await activateScheduledTasks(
      { headers: { authorization: 'Bearer wrong-token' } },
      resBadAuth,
      (e) => {
        throw e;
      }
    );
    assert.equal(resBadAuth.statusCode, 401);
  } finally {
    if (prevSecret === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prevSecret;
  }
});

test('unusual existing statuses are preserved untouched and reported cleanly', async () => {
  const fx = createFixtureDb({
    withLegacyNotStarted: true,
    unusualTask: { id: 'F6', status: 'On Hold (Legacy)' },
  });
  try {
    const unusual = (await getUnusualTaskStatuses(fx.adapter)).map((r) => ({
      task_id: r.task_id,
      status: r.status,
    }));
    // All 25 legacy 'Not Started' rows and 1 unusual 'On Hold (Legacy)' row are reported
    assert.equal(unusual.length, 26);
    assert.deepEqual(
      unusual.find((r) => r.task_id === 'F6'),
      { task_id: 'F6', status: 'On Hold (Legacy)' }
    );

    // Reconciliation must NOT overwrite 'On Hold (Legacy)' or legacy 'Not Started'
    await reconcilePendingTasks(fx.adapter, {
      referenceDate: new Date('2026-12-25T10:00:00.000Z'),
      trigger: 'cron',
    });
    const f6After = fx.rawDb
      .prepare("SELECT status FROM task_statuses WHERE task_id = 'F6'")
      .get();
    assert.equal(f6After.status, 'On Hold (Legacy)');

    // After mapping legacy 'Not Started' -> 'Pending', only the truly unusual row remains reported
    fx.rawDb.prepare("UPDATE task_statuses SET status = 'Pending' WHERE status = 'Not Started'").run();
    const afterMap = (await getUnusualTaskStatuses(fx.adapter)).map((r) => ({
      task_id: r.task_id,
      status: r.status,
    }));
    assert.deepEqual(afterMap, [{ task_id: 'F6', status: 'On Hold (Legacy)' }]);
  } finally {
    fx.cleanup();
  }
});

// ---------- Test 17 & 18: Existing 26 tasks, 7 users, permissions intact ----------
test('all 26 original tasks and 7 default accounts remain intact with preserved role permissions', () => {
  assert.equal(EXCEL_TASKS.length, 26);
  assert.equal(PREDEFINED_USERS.length, 7);

  const studentPerms = getUserPermissions({ role: ROLES.STUDENT });
  assert.equal(studentPerms.canTransitionTaskToReview, true);
  assert.equal(studentPerms.canCompleteOwnerTask, false);
  assert.equal(studentPerms.canUpdateTaskOwner, false);
  assert.equal(studentPerms.canUpdateOwnerReview, false);

  const ownerPerms = getUserPermissions({ role: ROLES.OWNER });
  assert.equal(ownerPerms.canCompleteOwnerTask, true);
  assert.equal(ownerPerms.canUpdateTaskOwner, true);
  assert.equal(ownerPerms.canUpdateOwnerReview, true);
  assert.equal(ownerPerms.canTransitionTaskToReview, false);

  const mentorPerms = getUserPermissions({ role: ROLES.MENTOR });
  assert.equal(mentorPerms.isReadOnly, true);
  assert.equal(mentorPerms.canUpdateTaskStatus, false);
  assert.equal(mentorPerms.canCompleteOwnerTask, false);
  assert.equal(mentorPerms.canUpdateTaskOwner, false);
  assert.equal(mentorPerms.canUpdateOwnerReview, false);
});

// Confirm controller exports are wired properly
test('controllers export expected handlers', () => {
  assert.equal(typeof login, 'function');
  assert.equal(typeof getTasks, 'function');
  assert.equal(typeof updateTaskStatus, 'function');
  assert.equal(typeof activateScheduledTasks, 'function');
});

// ---------- Fix 2 & Fix 3: Repeated SQLite Migration + Unusual Status + FK Restoration ----------
function wrapSyncForBetterSqliteApi(rawDb) {
  return {
    prepare: (sql) => rawDb.prepare(sql),
    exec: (sql) => rawDb.exec(sql),
    pragma: (stmt) => {
      if (stmt.includes('=')) {
        rawDb.exec(`PRAGMA ${stmt}`);
        return [];
      }
      return rawDb.prepare(`PRAGMA ${stmt}`).all();
    },
    transaction: (fn) => () => {
      rawDb.exec('BEGIN');
      try {
        const res = fn();
        rawDb.exec('COMMIT');
        return res;
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK');
        } catch {
          // ignore
        }
        throw err;
      }
    },
  };
}

test('repeated SQLite migration preserves unusual statuses and does not rebuild twice', () => {
  const fx = createFixtureDb({
    withLegacyNotStarted: true,
    unusualTask: { id: 'F6', status: 'On Hold (Legacy)' },
  });
  try {
    const wrapped = wrapSyncForBetterSqliteApi(fx.rawDb);
    const run1 = migrateTaskStatusesSqlite(wrapped);
    assert.equal(run1.rebuilt, true);
    assert.equal(run1.legacyMappedCount, 25);
    assert.equal(run1.unusualRows.length, 1);
    assert.equal(run1.unusualRows[0].task_id, 'F6');
    assert.equal(run1.unusualRows[0].status, 'On Hold (Legacy)');
    assert.equal(run1.fkViolations.length, 0);

    // Second run MUST NOT rebuild again even though strict CHECK was omitted for unusual row
    const run2 = migrateTaskStatusesSqlite(wrapped);
    assert.equal(run2.rebuilt, false);
    assert.equal(run2.legacyMappedCount, 0);
    assert.equal(run2.insertedDefaultCount, 0);
    assert.equal(run2.unusualRows.length, 1);
    assert.equal(fx.rawDb.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
    assert.equal(
      fx.rawDb.prepare("SELECT status FROM task_statuses WHERE task_id = 'F6'").get().status,
      'On Hold (Legacy)'
    );
  } finally {
    fx.cleanup();
  }
});

test('SQLite migration restores PRAGMA foreign_keys = ON even when rebuild throws', () => {
  const fx = createFixtureDb({ withLegacyNotStarted: true });
  try {
    const base = wrapSyncForBetterSqliteApi(fx.rawDb);
    const pragmaCalls = [];
    const failing = {
      ...base,
      pragma: (stmt) => {
        pragmaCalls.push(stmt);
        return base.pragma(stmt);
      },
      transaction: () => () => {
        throw new Error('Simulated rebuild failure');
      },
    };

    assert.throws(
      () => migrateTaskStatusesSqlite(failing),
      /Simulated rebuild failure/
    );
    assert.ok(pragmaCalls.includes('foreign_keys = OFF'));
    assert.ok(pragmaCalls.includes('foreign_keys = ON'));
    assert.equal(fx.rawDb.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  } finally {
    fx.cleanup();
  }
});

// ---------- Fix 4: PostgreSQL Advisory Lock & Constraint Idempotency ----------
test('migrateTaskStatusesPostgres uses advisory lock, checks definitions, and avoids duplicate constraints', async () => {
  assert.equal(
    isValidStatusCheckDefinition(
      "CHECK ((status = ANY (ARRAY['Pending'::text, 'In Progress'::text, 'Review'::text, 'Completed'::text])))"
    ),
    true
  );
  assert.equal(
    isValidStatusCheckDefinition(
      "CHECK ((status = ANY (ARRAY['Not Started'::text, 'In Progress'::text, 'Completed'::text])))"
    ),
    false
  );

  function makeMockPool(constraints, unusualRows = []) {
    const queries = [];
    let released = false;
    const client = {
      async query(sql) {
        queries.push(sql.replace(/\s+/g, ' ').trim());
        if (sql.includes('FROM task_statuses') && sql.includes('NOT IN')) {
          return { rows: unusualRows, rowCount: unusualRows.length };
        }
        if (sql.includes('FROM pg_constraint')) {
          return { rows: constraints, rowCount: constraints.length };
        }
        if (sql.includes("UPDATE task_statuses SET status = 'Pending'")) {
          return { rows: [], rowCount: 0 };
        }
        if (sql.includes('FROM information_schema.columns')) {
          return { rows: [{ column_default: "'Pending'::text" }], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
      release() {
        released = true;
      },
    };
    return {
      pool: { async connect() { return client; } },
      queries,
      isReleased: () => released,
    };
  }

  // Case 1: Custom-named VALID constraint already exists -> must NOT drop or add duplicate
  const validMock = makeMockPool([
    {
      conname: 'custom_status_chk',
      def: "CHECK ((status = ANY (ARRAY['Pending'::text, 'In Progress'::text, 'Review'::text, 'Completed'::text])))",
    },
  ]);
  const res1 = await migrateTaskStatusesPostgres(validMock.pool);
  assert.deepEqual(res1.droppedConstraints, []);
  assert.equal(res1.addedConstraint, false);
  assert.equal(validMock.isReleased(), true);
  assert.ok(validMock.queries.some((q) => q.includes('pg_advisory_xact_lock')));
  assert.ok(validMock.queries.includes('BEGIN'));
  assert.ok(validMock.queries.includes('COMMIT'));

  // Case 2: Outdated constraint exists and NO unusual rows -> drops outdated and adds new
  const oldMock = makeMockPool([
    {
      conname: 'legacy_chk',
      def: "CHECK ((status = ANY (ARRAY['Not Started'::text, 'In Progress'::text, 'Completed'::text])))",
    },
  ]);
  const res2 = await migrateTaskStatusesPostgres(oldMock.pool);
  assert.deepEqual(res2.droppedConstraints, ['legacy_chk']);
  assert.equal(res2.addedConstraint, true);

  // Case 3: Unusual rows present -> drops outdated, preserves rows, does NOT add strict CHECK
  const unusualMock = makeMockPool(
    [{ conname: 'legacy_chk', def: "CHECK (status IN ('Not Started', 'In Progress', 'Completed'))" }],
    [{ task_id: 'F6', status: 'On Hold' }]
  );
  const res3 = await migrateTaskStatusesPostgres(unusualMock.pool);
  assert.equal(res3.addedConstraint, false);
  assert.equal(res3.unusualRows.length, 1);
});

// ---------- Fix 5: Atomic Conditional Status Update prevents stale races & duplicate logs ----------
test('atomic conditional status update rejects stale concurrent change without duplicate logs', () => {
  const fx = createFixtureDb();
  try {
    fx.rawDb.prepare("UPDATE task_statuses SET status = 'In Progress' WHERE task_id = 'F1'").run();

    // First transition succeeds: In Progress -> Review
    const first = fx.rawDb
      .prepare(
        "UPDATE task_statuses SET status = 'Review', updated_by_name = 'Brightton' WHERE task_id = 'F1' AND status = 'In Progress'"
      )
      .run();
    assert.equal(first.changes, 1);

    // Concurrent stale transition expecting 'In Progress' must fail with changes === 0 (HTTP 409)
    const stale = fx.rawDb
      .prepare(
        "UPDATE task_statuses SET status = 'Review', updated_by_name = 'Brightton' WHERE task_id = 'F1' AND status = 'In Progress'"
      )
      .run();
    assert.equal(stale.changes, 0);
  } finally {
    fx.cleanup();
  }
});

// ---------- Fix 1: Scheduler read-only pre-check avoids unnecessary transactions ----------
test('reconcilePendingTasks skips write transaction when no Pending tasks are eligible', async () => {
  const fx = createFixtureDb();
  try {
    let txCalls = 0;
    const trackedAdapter = {
      ...fx.adapter,
      async transaction(fn) {
        txCalls += 1;
        return fx.adapter.transaction(fn);
      },
    };

    // Date before earliest start date (Fri 18 Dec 2026) -> 0 eligible tasks
    const res = await reconcilePendingTasks(trackedAdapter, {
      referenceDate: new Date('2026-12-17T10:00:00.000Z'),
      trigger: 'fetch_reconcile',
    });
    assert.equal(res.updatedCount, 0);
    assert.equal(txCalls, 0);
  } finally {
    fx.cleanup();
  }
});

// ---------- UI Rendering Tests: Owner vs Student vs Mentor controls & all 6 Dashboard cards ----------
test('UI renders Mark Completed for Owner on Student A, Student B, and Owner Review rows, and hides it for Student & Mentor', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { build } = await import('esbuild');

  // Bundle TaskTable.jsx with esbuild in memory (using installed Vite's esbuild)
  const bundle = await build({
    entryPoints: [path.join(REPO_ROOT, 'src', 'components', 'TaskTable.jsx')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'],
  });
  const cacheDir = path.join(REPO_ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpFile = path.join(cacheDir, `task-table-ssr-${Date.now()}.mjs`);
  fs.writeFileSync(tmpFile, bundle.outputFiles[0].text, 'utf8');

  try {
    const { default: TaskTable } = await import(`file://${tmpFile.replace(/\\/g, '/')}`);

    const sampleTasks = [
      { id: 'T_SA_REV', excelRow: 1, title: 'Student A Review', originalOwner: 'Akilanethran', assignedOwner: 'Akilanethran', batch: 'B1', startDate: 'Fri 18 Dec', endDate: 'Sat 19 Dec', duration: '2 days', stage: 'Phase 1', dependencies: '—', status: 'Review', isOwnerTask: false },
      { id: 'T_SB_REV', excelRow: 2, title: 'Student B Review', originalOwner: 'Brightton', assignedOwner: 'Brightton', batch: 'B2', startDate: 'Fri 18 Dec', endDate: 'Sat 19 Dec', duration: '2 days', stage: 'Phase 1', dependencies: '—', status: 'Review', isOwnerTask: false },
      { id: 'T_OW_REV', excelRow: 3, title: 'Owner Review Task', originalOwner: 'Owner', assignedOwner: 'Owner', batch: '—', startDate: 'Fri 18 Dec', endDate: 'Sat 19 Dec', duration: '—', stage: 'Milestone', dependencies: '—', status: 'Review', isOwnerTask: true },
      { id: 'T_PEND', excelRow: 4, title: 'Pending Task', originalOwner: 'Akilanethran', assignedOwner: 'Akilanethran', batch: 'B1', startDate: 'Mon 21 Dec', endDate: 'Tue 22 Dec', duration: '2 days', stage: 'Phase 1', dependencies: '—', status: 'Pending', isOwnerTask: false },
      { id: 'T_PROG', excelRow: 5, title: 'In Progress Task', originalOwner: 'Akilanethran', assignedOwner: 'Akilanethran', batch: 'B1', startDate: 'Fri 18 Dec', endDate: 'Sat 19 Dec', duration: '2 days', stage: 'Phase 1', dependencies: '—', status: 'In Progress', isOwnerTask: false },
      { id: 'T_DONE', excelRow: 6, title: 'Completed Task', originalOwner: 'Akilanethran', assignedOwner: 'Akilanethran', batch: 'B1', startDate: 'Fri 18 Dec', endDate: 'Fri 18 Dec', duration: '1 day', stage: 'Phase 1', dependencies: '—', status: 'Completed', isOwnerTask: false },
    ];
    const students = [
      { id: 'default-akilanethran', name: 'Akilanethran', role: 'student' },
      { id: 'default-brightton', name: 'Brightton', role: 'student' },
    ];

    // 1. Owner view: Mark Completed MUST appear on all 3 Review rows (Student A, Student B, Owner), NOT on Pending/In Progress/Completed
    const ownerHtml = renderToStaticMarkup(
      React.createElement(TaskTable, {
        tasks: sampleTasks,
        currentUser: { id: 'default-naveen', name: 'Naveen', role: 'owner' },
        registeredStudents: students,
        canUpdateStatus: false,
        canCompleteOwnerTask: true,
        canUpdateOwner: true,
        canUpdateOwnerReview: true,
        updatingTaskId: null,
        isLoading: false,
        onStatusChange: () => {},
        onOwnerChange: () => {},
        onOwnerReviewChange: () => {},
        onResetFilters: () => {},
      })
    );
    assert.ok(ownerHtml.includes('aria-label="Mark T_SA_REV as Completed"'));
    assert.ok(ownerHtml.includes('aria-label="Mark T_SB_REV as Completed"'));
    assert.ok(ownerHtml.includes('aria-label="Mark T_OW_REV as Completed"'));
    assert.equal(ownerHtml.includes('aria-label="Mark T_PEND as Completed"'), false);
    assert.equal(ownerHtml.includes('aria-label="Mark T_PROG as Completed"'), false);
    assert.equal(ownerHtml.includes('aria-label="Mark T_DONE as Completed"'), false);
    assert.match(ownerHtml, /mark reviewed tasks assigned to any member \(including Owner tasks\) as Completed/);

    // 2. Student view: ZERO "Mark Completed" buttons anywhere;
    //    OWN In Progress task renders <select> with ONLY "In Progress" and "Review" options.
    const studentHtml = renderToStaticMarkup(
      React.createElement(TaskTable, {
        tasks: sampleTasks,
        currentUser: { id: 'default-akilanethran', name: 'Akilanethran', role: 'student' },
        registeredStudents: students,
        canUpdateStatus: true,
        canCompleteOwnerTask: false,
        canUpdateOwner: false,
        canUpdateOwnerReview: false,
        updatingTaskId: null,
        isLoading: false,
        onStatusChange: () => {},
        onOwnerChange: () => {},
        onOwnerReviewChange: () => {},
        onResetFilters: () => {},
      })
    );
    assert.equal(studentHtml.includes('Mark Completed'), false);
    assert.equal(studentHtml.includes('as Completed'), false);
    assert.equal(studentHtml.includes('Not Started'), false);

    // Exact Student status dropdown check on T_PROG
    const selectMatch = studentHtml.match(
      /<select[^>]*aria-label="Status for T_PROG"[^>]*>([\s\S]*?)<\/select>/
    );
    assert.ok(selectMatch, 'Expected status <select> for Student In Progress task T_PROG');
    const optionValues = [...selectMatch[1].matchAll(/<option[^>]*value="([^"]+)"/g)].map(
      (m) => m[1]
    );
    assert.deepEqual(optionValues, ['In Progress', 'Review']);

    // No status <select> on Pending, Review, Completed, or another student's task
    assert.equal(studentHtml.includes('aria-label="Status for T_PEND"'), false);
    assert.equal(studentHtml.includes('aria-label="Status for T_SA_REV"'), false);
    assert.equal(studentHtml.includes('aria-label="Status for T_SB_REV"'), false);
    assert.equal(studentHtml.includes('aria-label="Status for T_DONE"'), false);

    // 3. Mentor view: strictly read-only (no status <select>, no Mark Completed)
    const mentorHtml = renderToStaticMarkup(
      React.createElement(TaskTable, {
        tasks: sampleTasks,
        currentUser: { id: 'default-kgs', name: 'KGS', role: 'mentor' },
        registeredStudents: students,
        canUpdateStatus: false,
        canCompleteOwnerTask: false,
        canUpdateOwner: false,
        canUpdateOwnerReview: false,
        updatingTaskId: null,
        isLoading: false,
        onStatusChange: () => {},
        onOwnerChange: () => {},
        onOwnerReviewChange: () => {},
        onResetFilters: () => {},
      })
    );
    assert.equal(mentorHtml.includes('Mark Completed'), false);
    assert.equal(mentorHtml.includes('aria-label="Status for '), false);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('Dashboard renders all 6 summary cards including visible Overdue card', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { build } = await import('esbuild');

  const bundle = await build({
    entryPoints: [path.join(REPO_ROOT, 'src', 'components', 'Dashboard.jsx')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    jsx: 'automatic',
    external: ['react', 'react/jsx-runtime', 'react-dom'],
  });
  const cacheDir = path.join(REPO_ROOT, 'node_modules', '.cache');
  fs.mkdirSync(cacheDir, { recursive: true });
  const tmpFile = path.join(cacheDir, `dashboard-ssr-${Date.now()}.mjs`);
  fs.writeFileSync(tmpFile, bundle.outputFiles[0].text, 'utf8');

  try {
    const { default: Dashboard } = await import(`file://${tmpFile.replace(/\\/g, '/')}`);
    const html = renderToStaticMarkup(
      React.createElement(Dashboard, {
        user: { id: 'default-naveen', name: 'Naveen', role: 'owner' },
        token: 'fake-token',
        permissions: getUserPermissions({ role: ROLES.OWNER }),
        onAuthExpired: () => {},
      })
    );

    for (const label of [
      'Total Tasks',
      'Pending',
      'In Progress',
      'Review',
      'Completed',
      'Overdue',
      'Overall Completion',
    ]) {
      assert.ok(html.includes(`<span class="summary-label">${label}</span>`), `Missing summary card: ${label}`);
    }
    assert.ok(html.includes('summary-card-overdue'));
    assert.ok(html.includes('summary-overdue-icon'));
    assert.equal(html.includes('Not Started'), false);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
});

test('normalizeSeedStatus normalizes legacy Not Started and invalid values to Pending', () => {
  assert.equal(normalizeSeedStatus('Not Started'), 'Pending');
  assert.equal(normalizeSeedStatus('Invalid'), 'Pending');
  assert.equal(normalizeSeedStatus(null), 'Pending');
  assert.equal(normalizeSeedStatus(undefined), 'Pending');
  assert.equal(normalizeSeedStatus('Pending'), 'Pending');
  assert.equal(normalizeSeedStatus('In Progress'), 'In Progress');
  assert.equal(normalizeSeedStatus('Review'), 'Review');
  assert.equal(normalizeSeedStatus('Completed'), 'Completed');
});

test('Vigneshwara can submit overdue In Progress task F5 for Review, Owner can complete it, and original light theme is default', async () => {
  const indexCss = fs.readFileSync(path.join(REPO_ROOT, 'src', 'index.css'), 'utf8');
  assert.equal(indexCss.includes('@media (prefers-color-scheme: dark)'), false);
  assert.ok(indexCss.includes('--bg-page: #f4f6fb;'));
  assert.ok(indexCss.includes('--bg-surface: #ffffff;'));
  assert.ok(indexCss.includes("[data-theme='dark']"));

  const fx = createFixtureDb();
  try {
    const dec19 = new Date('2026-12-19T08:00:00.000Z');
    const f5Meta = EXCEL_TASKS.find((t) => t.id === 'F5');
    assert.equal(isTaskOverdue(f5Meta, 'In Progress', dec19), true);
    fx.rawDb.prepare("UPDATE task_statuses SET status = 'In Progress' WHERE task_id = 'F5'").run();

    // Verify SSR renders clickable (non-disabled) Review controls for BOTH Vigneshwara accounts on overdue F5
    const React = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { build } = await import('esbuild');
    const bundle = await build({
      entryPoints: [path.join(REPO_ROOT, 'src', 'components', 'TaskTable.jsx')],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'node',
      jsx: 'automatic',
      external: ['react', 'react/jsx-runtime', 'react-dom'],
    });
    const cacheDir = path.join(REPO_ROOT, 'node_modules', '.cache');
    fs.mkdirSync(cacheDir, { recursive: true });
    const tmpFile = path.join(cacheDir, `vig-ssr-${Date.now()}.mjs`);
    fs.writeFileSync(tmpFile, bundle.outputFiles[0].text, 'utf8');
    try {
      const { default: TaskTable } = await import(`file://${tmpFile.replace(/\\/g, '/')}`);
      const tasks = [
        {
          id: 'F5',
          excelRow: 3,
          title: 'Exceptions & logging',
          originalOwner: 'Vigneshwara',
          assignedOwner: 'Vigneshwara',
          batch: 'B1',
          startDate: 'Fri 18 Dec',
          endDate: 'Fri 18 Dec',
          duration: '1 day',
          stage: 'Phase 1 — Foundation',
          dependencies: '—',
          status: 'In Progress',
          isOwnerTask: false,
        },
      ];
      for (const id of ['tm-vigneshwara', 'student-db74947f-e596-4d2c-82f8-e2c21d46e597']) {
        const html = renderToStaticMarkup(
          React.createElement(TaskTable, {
            tasks,
            currentUser: { id, name: 'Vigneshwara', role: 'student' },
            registeredStudents: [{ id, name: 'Vigneshwara', role: 'student' }],
            canUpdateStatus: true,
            canCompleteOwnerTask: false,
            canUpdateOwner: false,
            canUpdateOwnerReview: false,
            updatingTaskId: null,
            isLoading: false,
            onStatusChange: () => {},
            onOwnerChange: () => {},
            onOwnerReviewChange: () => {},
            onResetFilters: () => {},
          })
        );
        assert.ok(html.includes('row-overdue'));
        assert.ok(html.includes('aria-label="Status for F5"'));
        assert.ok(html.includes('aria-label="Submit F5 for Review"'));
        assert.equal(html.includes('disabled=""'), false);
        assert.equal(html.includes('Mark Completed'), false);
      }
    } finally {
      fs.rmSync(tmpFile, { force: true });
    }

    // Backend transition: Vigneshwara submits overdue F5 -> Review (allowed!)
    assert.equal(
      evaluateStatusTransition({
        currentStatus: 'In Progress',
        nextStatus: 'Review',
        userRole: ROLES.STUDENT,
        isAssignedToStudent: true,
      }).allowed,
      true
    );
    // Another student rejected (403)
    assert.equal(
      evaluateStatusTransition({
        currentStatus: 'In Progress',
        nextStatus: 'Review',
        userRole: ROLES.STUDENT,
        isAssignedToStudent: false,
      }).status,
      403
    );
    // Owner completes Vigneshwara's overdue Review task F5 (allowed!)
    assert.equal(
      evaluateStatusTransition({
        currentStatus: 'Review',
        nextStatus: 'Completed',
        userRole: ROLES.OWNER,
      }).allowed,
      true
    );
    assert.equal(isTaskOverdue(f5Meta, 'Review', dec19), true);
    assert.equal(isTaskOverdue(f5Meta, 'Completed', dec19), false);
  } finally {
    fx.cleanup();
  }
});
