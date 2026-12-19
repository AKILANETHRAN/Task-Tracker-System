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
 * Helper: determine whether a PostgreSQL CHECK constraint definition
 * already enforces the 4-value workflow status set cleanly.
 */
export function isValidStatusCheckDefinition(def = '') {
  return (
    /status/i.test(def) &&
    def.includes("'Pending'") &&
    def.includes("'In Progress'") &&
    def.includes("'Review'") &&
    def.includes("'Completed'") &&
    !def.includes("'Not Started'")
  );
}

/**
 * Helper: determine whether a SQLite task_statuses table needs rebuilding.
 * Prevents repeated rebuilds when unusual legacy statuses are preserved without a CHECK constraint.
 */
function needsSqliteStatusRebuild(tableSql, { unusualCount, legacyCount }) {
  const hasPendingDefault = /DEFAULT\s+'Pending'/i.test(tableSql);
  const hasLegacyNotStartedDefault = /DEFAULT\s+'Not Started'/i.test(tableSql);
  const hasLegacyNotStartedToken = /'Not Started'/i.test(tableSql);
  const hasStrictNewCheck =
    tableSql.includes("'Pending'") &&
    tableSql.includes("'In Progress'") &&
    tableSql.includes("'Review'") &&
    tableSql.includes("'Completed'") &&
    !hasLegacyNotStartedToken;

  if (legacyCount > 0 || !hasPendingDefault || hasLegacyNotStartedDefault || hasLegacyNotStartedToken) {
    return true;
  }

  // If unusual rows exist, we intentionally keep the table without the strict CHECK constraint.
  // Do NOT rebuild repeatedly once DEFAULT 'Pending' is set and legacy 'Not Started' is gone.
  if (unusualCount > 0) {
    return false;
  }

  return !hasStrictNewCheck;
}

/**
 * Safely migrate task_statuses for existing SQLite databases:
 * - Preserves all existing rows, IDs, and metadata.
 * - Maps legacy 'Not Started' -> 'Pending'.
 * - Preserves and reports any unusual status values without altering them.
 * - Avoids rebuilding the table repeatedly on subsequent startups.
 * - Always restores PRAGMA foreign_keys = ON via try/finally.
 * - Runs PRAGMA foreign_key_check after migration and reports violations without deleting data.
 * - Inserts default 'Pending' only for tasks lacking a status row.
 */
export function migrateTaskStatusesSqlite(rawDb) {
  const statusDef = rawDb
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'task_statuses'"
    )
    .get();
  const tableSql = statusDef?.sql || '';

  const unusualRows = rawDb
    .prepare(
      `SELECT task_id, status FROM task_statuses
       WHERE status NOT IN ('Not Started', 'Pending', 'In Progress', 'Review', 'Completed')`
    )
    .all();

  if (unusualRows.length > 0) {
    console.warn(
      'Preserving unusual existing task status value(s) without modification:',
      unusualRows
    );
  }

  const legacyRows = rawDb
    .prepare("SELECT COUNT(*) AS count FROM task_statuses WHERE status = 'Not Started'")
    .get();
  const legacyCount = Number(legacyRows?.count ?? 0);

  const shouldRebuild = needsSqliteStatusRebuild(tableSql, {
    unusualCount: unusualRows.length,
    legacyCount,
  });

  if (shouldRebuild) {
    rawDb.pragma('foreign_keys = OFF');
    try {
      const rebuild = rawDb.transaction(() => {
        const checkClause =
          unusualRows.length === 0
            ? " CHECK (status IN ('Pending', 'In Progress', 'Review', 'Completed'))"
            : '';

        rawDb.exec(`
          CREATE TABLE task_statuses_migrated (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id TEXT NOT NULL UNIQUE,
            status TEXT NOT NULL DEFAULT 'Pending'${checkClause},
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

          INSERT INTO task_statuses_migrated (
            id, task_id, status, updated_by, updated_by_name, updated_at,
            completed_by, completed_by_name, completed_at
          )
          SELECT
            id,
            task_id,
            CASE WHEN status = 'Not Started' THEN 'Pending' ELSE status END,
            updated_by,
            updated_by_name,
            updated_at,
            completed_by,
            completed_by_name,
            completed_at
          FROM task_statuses;

          DROP TABLE task_statuses;
          ALTER TABLE task_statuses_migrated RENAME TO task_statuses;

          CREATE INDEX IF NOT EXISTS idx_task_statuses_status ON task_statuses(status);
        `);
      });
      rebuild();
    } finally {
      rawDb.pragma('foreign_keys = ON');
    }
  }

  // Provide default 'Pending' only for tasks that have no status row yet.
  const insertDefaultInfo = rawDb
    .prepare(
      `INSERT INTO task_statuses (task_id, status)
       SELECT t.id, 'Pending'
       FROM tasks t
       WHERE NOT EXISTS (
         SELECT 1 FROM task_statuses ts WHERE ts.task_id = t.id
       )`
    )
    .run();

  const fkViolations = rawDb.pragma('foreign_key_check');
  if (fkViolations.length > 0) {
    console.warn(
      'SQLite foreign_key_check reported violation(s) (no rows deleted or altered):',
      fkViolations
    );
  }

  return {
    rebuilt: shouldRebuild,
    unusualRows,
    legacyMappedCount: shouldRebuild ? legacyCount : 0,
    insertedDefaultCount: insertDefaultInfo.changes ?? 0,
    fkViolations,
  };
}

/**
 * Safely migrate task_statuses for existing PostgreSQL (Neon) databases:
 * - Uses a transaction + transaction-scoped advisory lock to prevent concurrent cold-start DDL races.
 * - Inspects actual CHECK constraint definitions instead of relying only on constraint name.
 * - Avoids creating duplicate constraints and is safe to run repeatedly.
 * - Preserves unusual legacy statuses without altering them.
 * - Inserts default 'Pending' only for tasks lacking a status row.
 */
export async function migrateTaskStatusesPostgres(pool) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('task_tracker_migrate_task_statuses_v1'))"
    );

    const unusualRes = await client.query(
      `SELECT task_id, status FROM task_statuses
       WHERE status NOT IN ('Not Started', 'Pending', 'In Progress', 'Review', 'Completed')
       ORDER BY task_id ASC`
    );
    const unusualRows = unusualRes.rows || [];
    if (unusualRows.length > 0) {
      console.warn(
        'Preserving unusual existing task status value(s) without modification:',
        unusualRows
      );
    }

    const constraintRes = await client.query(
      `SELECT conname, pg_get_constraintdef(oid) AS def
       FROM pg_constraint
       WHERE conrelid = 'task_statuses'::regclass AND contype = 'c'`
    );

    const droppedConstraints = [];
    let hasValidNewConstraint = false;

    for (const row of constraintRes.rows || []) {
      const def = row.def || '';
      if (!/\bstatus\b/i.test(def)) continue;

      if (isValidStatusCheckDefinition(def)) {
        hasValidNewConstraint = true;
      } else {
        await client.query(
          `ALTER TABLE task_statuses DROP CONSTRAINT "${row.conname.replace(/"/g, '""')}"`
        );
        droppedConstraints.push(row.conname);
      }
    }

    const updateRes = await client.query(
      "UPDATE task_statuses SET status = 'Pending' WHERE status = 'Not Started'"
    );
    const legacyMappedCount = updateRes.rowCount ?? 0;

    const defaultRes = await client.query(
      `SELECT column_default
       FROM information_schema.columns
       WHERE table_schema = current_schema()
         AND table_name = 'task_statuses'
         AND column_name = 'status'`
    );
    const currentDefault = defaultRes.rows?.[0]?.column_default || '';
    if (!currentDefault.includes("'Pending'")) {
      await client.query(
        "ALTER TABLE task_statuses ALTER COLUMN status SET DEFAULT 'Pending'"
      );
    }

    let addedConstraint = false;
    if (unusualRows.length === 0 && !hasValidNewConstraint) {
      await client.query(
        `ALTER TABLE task_statuses
         ADD CONSTRAINT task_statuses_status_check
         CHECK (status IN ('Pending', 'In Progress', 'Review', 'Completed'))`
      );
      addedConstraint = true;
    }

    const insertRes = await client.query(`
      INSERT INTO task_statuses (task_id, status)
      SELECT t.id, 'Pending'
      FROM tasks t
      WHERE NOT EXISTS (
        SELECT 1 FROM task_statuses ts WHERE ts.task_id = t.id
      )
      ON CONFLICT(task_id) DO NOTHING
    `);

    await client.query('COMMIT');

    return {
      unusualRows,
      droppedConstraints,
      addedConstraint,
      legacyMappedCount,
      insertedDefaultCount: insertRes.rowCount ?? 0,
    };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback error
    }
    throw error;
  } finally {
    client.release();
  }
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

  migrateTaskStatusesSqlite(rawDb);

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
      await migrateTaskStatusesPostgres(pool);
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
