import crypto from 'node:crypto';
import { getDatabase } from '../config/database.js';
import { reconcilePendingTasks } from '../utils/statusScheduler.js';

function isValidCronAuthorization(authHeader, expectedSecret) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return false;
  }
  const provided = authHeader.slice(7).trim();
  if (!provided) return false;

  const providedBuf = Buffer.from(provided, 'utf8');
  const expectedBuf = Buffer.from(expectedSecret, 'utf8');
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

/**
 * Scheduled endpoint invoked by Vercel Cron at 19:30 UTC (01:00 IST daily).
 * Vercel Hobby daily cron timing is imprecise; GET /api/tasks also reconciles missed runs.
 * Protected strictly by CRON_SECRET. Never exposes secret values.
 */
export async function activateScheduledTasks(req, res, next) {
  const configuredSecret = (process.env.CRON_SECRET || '').trim();
  if (!configuredSecret) {
    return res.status(503).json({
      error: 'Cron endpoint is not configured: CRON_SECRET is missing.',
    });
  }

  if (!isValidCronAuthorization(req.headers.authorization, configuredSecret)) {
    return res.status(401).json({
      error: 'Unauthorized cron request.',
    });
  }

  try {
    const db = await getDatabase();
    const result = await reconcilePendingTasks(db, {
      trigger: 'cron',
    });

    return res.status(200).json({
      status: 'ok',
      ...result,
    });
  } catch (error) {
    return next(error);
  }
}
