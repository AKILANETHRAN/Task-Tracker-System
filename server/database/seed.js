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
 * Idempotently seed the 7 default accounts (matching existing accounts by phone number
 * and updating their name, role, and password hash without changing existing IDs),
 * plus all 26 original Excel tasks and initial status/review rows.
 * Works identically on both PostgreSQL (Neon) and SQLite.
 */
export async function seedDatabase(dbArg) {
  const db = dbArg || (await getDatabase());

  const userActions = [];
  for (const user of PREDEFINED_USERS) {
    const existing = await db.queryOne(
      'SELECT id, name, phone, password_hash, role FROM users WHERE phone = ?',
      [user.phone]
    );

    if (existing) {
      const passwordMatches = bcrypt.compareSync(
        user.password,
        existing.password_hash
      );
      const needsUpdate =
        existing.name !== user.name ||
        existing.role !== user.role ||
        !passwordMatches;

      userActions.push({
        mode: needsUpdate ? 'update' : 'noop',
        payload: needsUpdate
          ? {
              id: existing.id,
              name: user.name,
              role: user.role,
              password_hash: passwordMatches
                ? existing.password_hash
                : bcrypt.hashSync(user.password, BCRYPT_SALT_ROUNDS),
            }
          : null,
      });
    } else {
      userActions.push({
        mode: 'insert',
        payload: {
          id: user.id,
          name: user.name,
          phone: user.phone,
          password_hash: bcrypt.hashSync(user.password, BCRYPT_SALT_ROUNDS),
          role: user.role,
          created_at: user.registeredAt || new Date().toISOString(),
        },
      });
    }
  }

  return db.transaction(async (tx) => {
    let insertedUsers = 0;
    let updatedUsers = 0;
    let insertedTasks = 0;

    for (const action of userActions) {
      if (action.mode === 'insert') {
        const { id, name, phone, password_hash, role, created_at } = action.payload;
        const result = await tx.execute(
          `INSERT INTO users (id, name, phone, password_hash, role, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(phone) DO NOTHING`,
          [id, name, phone, password_hash, role, created_at]
        );
        insertedUsers += result.changes;
      } else if (action.mode === 'update') {
        const { id, name, role, password_hash } = action.payload;
        const result = await tx.execute(
          `UPDATE users
           SET name = ?, role = ?, password_hash = ?
           WHERE id = ?`,
          [name, role, password_hash, id]
        );
        updatedUsers += result.changes;
      }
    }

    for (const task of EXCEL_TASKS) {
      const result = await tx.execute(
        `INSERT INTO tasks (
           id, excel_row, day, title, original_owner, assigned_owner,
           batch, start_date, end_date, duration, stage, dependencies, milestone
         )
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO NOTHING`,
        [
          task.id,
          task.excelRow,
          task.day,
          task.title,
          task.owner,
          task.owner,
          task.batch,
          task.startDate,
          task.endDate,
          task.durationLabel,
          task.stage,
          task.dependencies,
          task.milestone || null,
        ]
      );
      insertedTasks += result.changes;

      await tx.execute(
        `INSERT INTO task_statuses (task_id, status)
         VALUES (?, ?)
         ON CONFLICT(task_id) DO NOTHING`,
        [task.id, DEFAULT_STATUS]
      );

      if (task.owner.trim().toLowerCase() === 'owner') {
        await tx.execute(
          `INSERT INTO owner_reviews (task_id, review_status)
           VALUES (?, ?)
           ON CONFLICT(task_id) DO NOTHING`,
          [task.id, DEFAULT_OWNER_REVIEW_STATUS]
        );
      }
    }

    const userCountRow = await tx.queryOne('SELECT COUNT(*) AS count FROM users');
    const taskCountRow = await tx.queryOne('SELECT COUNT(*) AS count FROM tasks');

    return {
      dialect: db.dialect,
      insertedUsers,
      updatedUsers,
      insertedTasks,
      totalUsers: Number(userCountRow?.count ?? 0),
      totalTasks: Number(taskCountRow?.count ?? 0),
    };
  });
}

const isExecutedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isExecutedDirectly) {
  try {
    const db = await getDatabase();
    const summary = await seedDatabase(db);
    console.log('Database seeded successfully:', summary);
  } finally {
    await closeDatabase();
  }
}
