import { getDatabase } from '../server/config/database.js';
import { seedDatabase } from '../server/database/seed.js';
import { createApp } from '../server/server.js';

let initPromise = null;

async function getApp() {
  if (!initPromise) {
    initPromise = (async () => {
      const db = await getDatabase();
      await seedDatabase(db);
      return createApp();
    })().catch((error) => {
      initPromise = null;
      throw error;
    });
  }
  return initPromise;
}

export default async function handler(req, res) {
  try {
    const app = await getApp();
    return app(req, res);
  } catch (error) {
    console.error('Serverless API initialization failed:', error);
    return res.status(500).json({
      error: error.message || 'Server initialization failed.',
    });
  }
}
