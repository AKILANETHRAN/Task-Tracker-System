import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');

dotenv.config({ path: path.join(SERVER_ROOT, '.env') });

const DEFAULT_DB_PATH = './database/task_tracker.sqlite';
let dbAdapterPromise = null;
let sqliteTxQueue = Promise.resolve();

/**
 * Return configured PostgreSQL connection string if present.
 */
export function getPostgresConnectionString() {
  return (
    process.env.DATABASE_URL_POOLED ||
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    ''
  ).trim();
}

export function isPostgresConfigured() {
  return Boolean(getPostgresConnectionString());
}

/**
 * Resolve local SQLite path. Refuses ephemeral /tmp storage on Vercel.
 */
export function resolveDatabasePath() {
  if (process.env.VERCEL && !isPostgresConfigured()) {
    throw new Error(
      'Production database is not configured: set DATABASE_URL (Neon PostgreSQL). Ephemeral /tmp SQLite storage is disabled on Vercel.'
    );
  }

  const configuredPath = process.env.DB_PATH || DEFAULT_DB_PATH;
  return path.isAbsolute(configuredPath)
    ? configuredPath
    : path.resolve(SERVER_ROOT, configuredPath);
}

/**
 * Convert `?` placeholders outside single-quoted string literals to `$1, $2, ...`.
 */
function convertPlaceholdersToPostgres(sql) {
  let paramIndex = 0;
  let result = '';
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        result += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      result += ch;
    } else if (ch === '?' && !inSingleQuote) {
      paramIndex += 1;
      result += `$${paramIndex}`;
    } else {
      result += ch;
    }
  }

  return result;
}

function getSqliteColumnNames(rawDb, tableName) {
  return rawDb
    .prepare(`PRAGMA table_info(${tableName})`)
    .all()
    .map((col) => col.name);
}

/**
 * Upgrade existing SQLite databases in-place so deleting a user preserves
 * task_statuses, owner_reviews, and activity_logs without cascade deletion.
 */
function migrateExistingSqliteTables(rawDb) {
  const statusCols = getSqliteColumnNames(rawDb, 'task_statuses');
  if (!statusCols.includes('updated_by_name')) {
    rawDb.exec('ALTER TABLE task_statuses ADD COLUMN updated_by_name TEXT;');
  }
  if (!statusCols.includes('completed_by_name')) {
    rawDb.exec('ALTER TABLE task_statuses ADD COLUMN completed_by_name TEXT;');
  }
  rawDb.exec(`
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

  const reviewCols = getSqliteColumnNames(rawDb, 'owner_reviews');
  if (!reviewCols.includes('reviewed_by_name')) {
    rawDb.exec('ALTER TABLE owner_reviews ADD COLUMN reviewed_by_name TEXT;');
  }
  rawDb.exec(`
    UPDATE owner_reviews
    SET reviewed_by_name = COALESCE(
      reviewed_by_name,
      (SELECT name FROM users WHERE users.id = owner_reviews.reviewed_by)
    )
    WHERE reviewed_by IS NOT NULL;
  `);

  const activityDef = rawDb
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'activity_logs'"
    )
    .get();
  const activityCols = getSqliteColumnNames(rawDb, 'activity_logs');
  const needsActivityRebuild =
    !activityCols.includes('user_name') ||
    !activityCols.includes('user_role') ||
    /FOREIGN KEY\s*\(\s*user_id\s*\)\s*REFERENCES\s+users\s*\(\s*id\s*\)\s*ON DELETE CASCADE/i.test(
      activityDef?.sql || ''
    );

  if (needsActivityRebuild) {
    rawDb.pragma('foreign_keys = OFF');
    const rebuild = rawDb.transaction(() => {
      rawDb.exec(`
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
    rawDb.pragma('foreign_keys = ON');
  }
}

function createSqliteAdapter(rawDb) {
  const makeQueryApi = (dbHandle) => ({
    dialect: 'sqlite',
    isPostgres: false,
    raw: dbHandle,
    async queryOne(sql, params = []) {
      const row = dbHandle.prepare(sql).get(...params);
      return row ?? null;
    },
    async queryAll(sql, params = []) {
      return dbHandle.prepare(sql).all(...params);
    },
    async execute(sql, params = []) {
      const info = dbHandle.prepare(sql).run(...params);
      return { changes: info.changes ?? 0 };
    },
  });

  const baseApi = makeQueryApi(rawDb);

  return {
    ...baseApi,
    async transaction(fn) {
      const runSerialized = sqliteTxQueue.then(async () => {
        rawDb.exec('BEGIN IMMEDIATE');
        try {
          const result = await fn(baseApi);
          rawDb.exec('COMMIT');
          return result;
        } catch (error) {
          try {
            rawDb.exec('ROLLBACK');
          } catch {
            // Ignore rollback error if transaction already closed
          }
          throw error;
        }
      });

      sqliteTxQueue = runSerialized.catch(() => {});
      return runSerialized;
    },
    async close() {
      rawDb.close();
    },
  };
}

function createPostgresAdapter(pool) {
  const makeQueryApi = (queryable) => ({
    dialect: 'postgres',
    isPostgres: true,
    raw: queryable,
    async queryOne(sql, params = []) {
      const pgSql = convertPlaceholdersToPostgres(sql);
      const res = await queryable.query(pgSql, params);
      return res.rows[0] ?? null;
    },
    async queryAll(sql, params = []) {
      const pgSql = convertPlaceholdersToPostgres(sql);
      const res = await queryable.query(pgSql, params);
      return res.rows;
    },
    async execute(sql, params = []) {
      const pgSql = convertPlaceholdersToPostgres(sql);
      const res = await queryable.query(pgSql, params);
      return { changes: res.rowCount ?? 0 };
    },
  });

  const poolApi = makeQueryApi(pool);

  return {
    ...poolApi,
    async transaction(fn) {
      const client = await pool.connect();
      const clientApi = makeQueryApi(client);
      try {
        await client.query('BEGIN');
        const result = await fn(clientApi);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback failure
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

/**
 * Initialize schema and return singleton async database adapter
 * (Neon PostgreSQL when DATABASE_URL is set, local SQLite otherwise).
 */
export async function getDatabase() {
  if (dbAdapterPromise) {
    return dbAdapterPromise;
  }

  dbAdapterPromise = (async () => {
    if (isPostgresConfigured()) {
      const { Pool } = await import('@neondatabase/serverless');
      const pool = new Pool({
        connectionString: getPostgresConnectionString(),
      });
      const schemaPath = path.join(SERVER_ROOT, 'database', 'postgresSchema.sql');
      const schemaSql = fs.readFileSync(schemaPath, 'utf8');
      await pool.query(schemaSql);
      return createPostgresAdapter(pool);
    }

    const dbPath = resolveDatabasePath();
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const { default: Database } = await import('better-sqlite3');
    const rawDb = new Database(dbPath);
    rawDb.pragma('foreign_keys = ON');
    rawDb.pragma('journal_mode = WAL');

    const schemaPath = path.join(SERVER_ROOT, 'database', 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    rawDb.exec(schemaSql);
    migrateExistingSqliteTables(rawDb);

    return createSqliteAdapter(rawDb);
  })().catch((error) => {
    dbAdapterPromise = null;
    throw error;
  });

  return dbAdapterPromise;
}

/**
 * Close the active database connection/pool cleanly.
 */
export async function closeDatabase() {
  if (!dbAdapterPromise) return;
  try {
    const db = await dbAdapterPromise;
    await db.close();
  } finally {
    dbAdapterPromise = null;
  }
}
