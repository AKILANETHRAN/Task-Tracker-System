import { getDatabase } from '../server/config/database.js';
import { seedDatabase } from '../server/database/seed.js';
import { createApp } from '../server/server.js';

let initialized = false;
let appInstance = null;

function getApp() {
  if (!initialized) {
    const db = getDatabase();
    seedDatabase(db);
    appInstance = createApp();
    initialized = true;
  }
  return appInstance;
}

export default function handler(req, res) {
  const app = getApp();
  return app(req, res);
}
