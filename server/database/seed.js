import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
  EXCEL_TASKS,
} from '../../src/data/tasks.js';
import { PREDEFINED_USERS } from '../../src/data/users.js';
import { closeDatabase, getDatabase } from '../config/database.js';

const BCRYPT_SALT_ROUNDS = 10;

/**
 * Idempotently seed predefined users, all 26 original Excel tasks,
 * default statuses, and default owner reviews for Owner-assigned tasks.
 * Existing user accounts, task assignments, statuses, and reviews are never overwritten.
 */
export function seedDatabase(db = getDatabase()) {
  const selectUserStmt = db.prepare('SELECT id FROM users WHERE id = ? OR phone = ?');
  const insertUserStmt = db.prepare(`
    INSERT OR IGNORE INTO users (id, name, phone, password_hash, role, created_at)
    VALUES (@id, @name, @phone, @password_hash, @role, @created_at)
  `);

  const insertTaskStmt = db.prepare(`
    INSERT OR IGNORE INTO tasks (
      id, excel_row, day, title, original_owner, assigned_owner,
      batch, start_date, end_date, duration, stage, dependencies, milestone
    )
    VALUES (
      @id, @excel_row, @day, @title, @original_owner, @assigned_owner,
      @batch, @start_date, @end_date, @duration, @stage, @dependencies, @milestone
    )
  `);

  const insertDefaultStatusStmt = db.prepare(`
    INSERT OR IGNORE INTO task_statuses (task_id, status)
    VALUES (?, ?)
  `);

  const insertDefaultReviewStmt = db.prepare(`
    INSERT OR IGNORE INTO owner_reviews (task_id, review_status)
    VALUES (?, ?)
  `);

  const preparedUsers = PREDEFINED_USERS.map((user) => {
    const existing = selectUserStmt.get(user.id, user.phone);
    return {
      id: user.id,
      name: user.name,
      phone: user.phone,
      password_hash: existing
        ? null
        : bcrypt.hashSync(user.password, BCRYPT_SALT_ROUNDS),
      role: user.role,
      created_at: user.registeredAt || new Date().toISOString(),
    };
  });

  const runSeed = db.transaction(() => {
    let insertedUsers = 0;
    let insertedTasks = 0;

    for (const user of preparedUsers) {
      if (!user.password_hash) continue;
      const result = insertUserStmt.run(user);
      insertedUsers += result.changes;
    }

    for (const task of EXCEL_TASKS) {
      const result = insertTaskStmt.run({
        id: task.id,
        excel_row: task.excelRow,
        day: task.day,
        title: task.title,
        original_owner: task.owner,
        assigned_owner: task.owner,
        batch: task.batch,
        start_date: task.startDate,
        end_date: task.endDate,
        duration: task.durationLabel,
        stage: task.stage,
        dependencies: task.dependencies,
        milestone: task.milestone || null,
      });
      insertedTasks += result.changes;

      insertDefaultStatusStmt.run(task.id, DEFAULT_STATUS);

      if (task.owner.trim().toLowerCase() === 'owner') {
        insertDefaultReviewStmt.run(task.id, DEFAULT_OWNER_REVIEW_STATUS);
      }
    }

    return {
      insertedUsers,
      insertedTasks,
      totalUsers: db.prepare('SELECT COUNT(*) AS count FROM users').get().count,
      totalTasks: db.prepare('SELECT COUNT(*) AS count FROM tasks').get().count,
    };
  });

  return runSeed();
}

const isExecutedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isExecutedDirectly) {
  try {
    const db = getDatabase();
    const summary = seedDatabase(db);
    console.log('Database seeded successfully:', summary);
  } finally {
    closeDatabase();
  }
}
