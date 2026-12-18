import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

const DEFAULT_DB_PATH = './database/task_tracker.sqlite';
let dbInstance = null;

/**
 * Resolve configured SQLite file path safely inside server root unless absolute.
 */
export function resolveDatabasePath() {
  if (process.env.DB_PATH) {
    return path.isAbsolute(process.env.DB_PATH)
      ? process.env.DB_PATH
      : path.resolve(SERVER_ROOT, process.env.DB_PATH);
  }
  if (process.env.VERCEL) {
    return path.join('/tmp', 'task_tracker.sqlite');
  }
  return path.resolve(SERVER_ROOT, DEFAULT_DB_PATH);
}

function getColumnNames(db, tableName) {
  return db
    .prepare(`PRAGMA table_info(${tableName})`)
    .all()
    .map((col) => col.name);
}

/**
 * Upgrade existing SQLite databases in-place so deleting a user preserves
 * task_statuses, owner_reviews, and activity_logs without cascade deletion.
 */
function migrateExistingTables(db) {
  const statusCols = getColumnNames(db, 'task_statuses');
  if (!statusCols.includes('updated_by_name')) {
    db.exec('ALTER TABLE task_statuses ADD COLUMN updated_by_name TEXT;');
  }
  if (!statusCols.includes('completed_by_name')) {
    db.exec('ALTER TABLE task_statuses ADD COLUMN completed_by_name TEXT;');
  }
  db.exec(`
    UPDATE task_statuses
    SET updated_by_name = COALESCE(
      updated_by_name,
      (SELECT name FROM users WHERE users.id = task_statuses.updated_by)
    ),
    completed_by_name = COALESCE(
      completed_by_name,
      (SELECT name FROM users WHERE users.id = task_statuses.completed_by)
    )
    WHERE updated_by IS NOT NULL OR completed_by IS NOT NULL;
  `);

  const reviewCols = getColumnNames(db, 'owner_reviews');
  if (!reviewCols.includes('reviewed_by_name')) {
    db.exec('ALTER TABLE owner_reviews ADD COLUMN reviewed_by_name TEXT;');
  }
  db.exec(`
    UPDATE owner_reviews
    SET reviewed_by_name = COALESCE(
      reviewed_by_name,
      (SELECT name FROM users WHERE users.id = owner_reviews.reviewed_by)
    )
    WHERE reviewed_by IS NOT NULL;
  `);

  const activityDef = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'activity_logs'")
    .get();
  const activityCols = getColumnNames(db, 'activity_logs');
  const needsActivityRebuild =
    !activityCols.includes('user_name') ||
    !activityCols.includes('user_role') ||
    /FOREIGN KEY\s*\(\s*user_id\s*\)\s*REFERENCES\s+users\s*\(\s*id\s*\)\s*ON DELETE CASCADE/i.test(
      activityDef?.sql || ''
    );

  if (needsActivityRebuild) {
    db.pragma('foreign_keys = OFF');
    const rebuild = db.transaction(() => {
      db.exec(`
        CREATE TABLE activity_logs_migrated (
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

        INSERT INTO activity_logs_migrated (
          id, task_id, user_id, user_name, user_role, action, old_value, new_value, created_at
        )
        SELECT
          al.id,
          al.task_id,
          al.user_id,
          COALESCE(u.name, 'Unknown User'),
          COALESCE(u.role, 'unknown'),
          al.action,
          al.old_value,
          al.new_value,
          al.created_at
        FROM activity_logs al
        LEFT JOIN users u ON u.id = al.user_id;

        DROP TABLE activity_logs;
        ALTER TABLE activity_logs_migrated RENAME TO activity_logs;

        CREATE INDEX IF NOT EXISTS idx_activity_logs_task_id ON activity_logs(task_id);
        CREATE INDEX IF NOT EXISTS idx_activity_logs_user_id ON activity_logs(user_id);
        CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON activity_logs(created_at DESC);
      `);
    });
    rebuild();
    db.pragma('foreign_keys = ON');
  }
}

/**
 * Initialize SQLite schema idempotently from schema.sql and run safe migrations.
 */
export function initializeSchema(db) {
  const schemaPath = path.join(SERVER_ROOT, 'database', 'schema.sql');
  const schemaSql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(schemaSql);
  migrateExistingTables(db);
}

/**
 * Return singleton better-sqlite3 connection with foreign keys and WAL enabled.
 */
export function getDatabase() {
  if (dbInstance) {
    return dbInstance;
  }

  const dbPath = resolveDatabasePath();
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  db.pragma('journal_mode = WAL');

  initializeSchema(db);
  dbInstance = db;
  return dbInstance;
}

/**
 * Close the active SQLite connection cleanly.
 */
export function closeDatabase() {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
