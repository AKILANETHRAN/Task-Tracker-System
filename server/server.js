import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import dotenv from 'dotenv';
import express from 'express';
import { closeDatabase, getDatabase } from './config/database.js';
import { activateScheduledTasks } from './controllers/cronController.js';
import { seedDatabase } from './database/seed.js';
import { reconcilePendingTasks } from './utils/statusScheduler.js';
import authRoutes from './routes/authRoutes.js';
import taskRoutes from './routes/taskRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '.env') });

export function createApp() {
  const app = express();

  const allowedOrigin = process.env.CLIENT_ORIGIN;
  const allowedOrigins = allowedOrigin
    ? allowedOrigin.split(',').map((item) => item.trim()).filter(Boolean)
    : [];
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (allowedOrigins.length > 0) {
          return callback(null, allowedOrigins.includes(origin));
        }
        if (process.env.VERCEL || origin === 'http://localhost:5173') {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true,
    })
  );
  app.use(express.json());

  app.get('/api/health', async (_req, res) => {
    try {
      const db = await getDatabase();
      await db.queryOne('SELECT 1 AS ok');
      res.status(200).json({ status: 'ok', database: db.dialect });
    } catch (error) {
      res.status(503).json({
        status: 'error',
        error: error.message || 'Database connection unavailable.',
      });
    }
  });

  app.get('/api/cron/activate-tasks', activateScheduledTasks);

  app.use('/api/auth', authRoutes);
  app.use('/api', taskRoutes);

  app.use((_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err, _req, res, _next) => {
    console.error('Unhandled server error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}

const isExecutedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isExecutedDirectly) {
  const db = await getDatabase();
  await seedDatabase(db);
  await reconcilePendingTasks(db, { trigger: 'startup' });

  const port = Number(process.env.PORT) || 5000;
  const app = createApp();

  const server = app.listen(port, () => {
    console.log(`Task Tracker API listening on http://localhost:${port} (${db.dialect})`);
  });

  const shutdown = () => {
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
