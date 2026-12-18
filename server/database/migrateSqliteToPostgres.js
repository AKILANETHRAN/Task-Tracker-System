import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import dotenv from 'dotenv';
import {
  closeDatabase,
  getDatabase,
  getPostgresConnectionString,
} from '../config/database.js';
import { seedDatabase } from './seed.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

/**
 * Non-destructively migrate existing local SQLite data into PostgreSQL (Neon).
 * Existing Postgres rows are preserved (never reset or overwritten destructively).
 */
export async function migrateSqliteToPostgres({
  sqlitePath = path.resolve(
    SERVER_ROOT,
    process.env.DB_PATH || './database/task_tracker.sqlite'
  ),
} = {}) {
  if (!getPostgresConnectionString()) {
    throw new Error(
      'DATABASE_URL (or POSTGRES_URL) must be set to migrate data into PostgreSQL.'
    );
  }

  if (!fs.existsSync(sqlitePath)) {
    throw new Error(`SQLite database not found at ${sqlitePath}`);
  }

  const sqlite = new Database(sqlitePath, { readonly: true });
  const pgDb = await getDatabase();

  if (!pgDb.isPostgres) {
    throw new Error('Target database adapter is not PostgreSQL.');
  }

  try {
    const users = sqlite
      .prepare('SELECT id, name, phone, password_hash, role, created_at FROM users')
      .all();
    const tasks = sqlite
      .prepare(
        `SELECT id, excel_row, day, title, original_owner, assigned_owner,
                batch, start_date, end_date, duration, stage, dependencies, milestone, created_at
         FROM tasks`
      )
      .all();
    const statuses = sqlite
      .prepare(
        `SELECT task_id, status, updated_by, updated_by_name, updated_at,
                completed_by, completed_by_name, completed_at
         FROM task_statuses`
      )
      .all();
    const reviews = sqlite
      .prepare(
        `SELECT task_id, review_status, reviewed_by, reviewed_by_name, reviewed_at
         FROM owner_reviews`
      )
      .all();
    const logs = sqlite
      .prepare(
        `SELECT id, task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
         FROM activity_logs`
      )
      .all();

    await pgDb.transaction(async (tx) => {
      for (const u of users) {
        await tx.execute(
          `INSERT INTO users (id, name, phone, password_hash, role, created_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(phone) DO NOTHING`,
          [u.id, u.name, u.phone, u.password_hash, u.role, u.created_at]
        );
      }

      for (const t of tasks) {
        await tx.execute(
          `INSERT INTO tasks (
             id, excel_row, day, title, original_owner, assigned_owner,
             batch, start_date, end_date, duration, stage, dependencies, milestone, created_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO NOTHING`,
          [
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
          ]
        );
      }

      for (const s of statuses) {
        const updatedByExists = s.updated_by
          ? await tx.queryOne('SELECT id FROM users WHERE id = ?', [s.updated_by])
          : null;
        const completedByExists = s.completed_by
          ? await tx.queryOne('SELECT id FROM users WHERE id = ?', [s.completed_by])
          : null;

        await tx.execute(
          `INSERT INTO task_statuses (
             task_id, status, updated_by, updated_by_name, updated_at,
             completed_by, completed_by_name, completed_at
           )
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(task_id) DO NOTHING`,
          [
            s.task_id,
            s.status,
            updatedByExists ? s.updated_by : null,
            s.updated_by_name,
            s.updated_at,
            completedByExists ? s.completed_by : null,
            s.completed_by_name,
            s.completed_at,
          ]
        );
      }

      for (const r of reviews) {
        const reviewedByExists = r.reviewed_by
          ? await tx.queryOne('SELECT id FROM users WHERE id = ?', [r.reviewed_by])
          : null;

        await tx.execute(
          `INSERT INTO owner_reviews (
             task_id, review_status, reviewed_by, reviewed_by_name, reviewed_at
           )
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(task_id) DO NOTHING`,
          [
            r.task_id,
            r.review_status,
            reviewedByExists ? r.reviewed_by : null,
            r.reviewed_by_name,
            r.reviewed_at,
          ]
        );
      }

      for (const l of logs) {
        const userExists = l.user_id
          ? await tx.queryOne('SELECT id FROM users WHERE id = ?', [l.user_id])
          : null;
        const duplicate = await tx.queryOne(
          `SELECT id FROM activity_logs
           WHERE task_id = ? AND action = ? AND COALESCE(old_value, '') = COALESCE(?, '')
             AND COALESCE(new_value, '') = COALESCE(?, '') AND created_at = ?`,
          [l.task_id, l.action, l.old_value, l.new_value, l.created_at]
        );
        if (!duplicate) {
          await tx.execute(
            `INSERT INTO activity_logs (
               task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
             )
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              l.task_id,
              userExists ? l.user_id : null,
              l.user_name,
              l.user_role,
              l.action,
              l.old_value,
              l.new_value,
              l.created_at,
            ]
          );
        }
      }
    });

    const seedSummary = await seedDatabase(pgDb);

    return {
      migratedFrom: sqlitePath,
      sourceCounts: {
        users: users.length,
        tasks: tasks.length,
        statuses: statuses.length,
        reviews: reviews.length,
        logs: logs.length,
      },
      seedSummary,
    };
  } finally {
    sqlite.close();
  }
}

const isExecutedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isExecutedDirectly) {
  try {
    const result = await migrateSqliteToPostgres();
    console.log('SQLite -> PostgreSQL migration completed:', result);
  } finally {
    await closeDatabase();
  }
}
