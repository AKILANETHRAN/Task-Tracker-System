import { getDatabase } from '../config/database.js';
import { verifyAuthToken } from '../utils/jwt.js';

/**
 * Verify JWT Bearer token and attach the current safe user row from SQLite.
 */
export function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'Authentication required. Provide a Bearer token.',
    });
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return res.status(401).json({
      error: 'Authentication token is missing.',
    });
  }

  try {
    const decoded = verifyAuthToken(token);
    const db = getDatabase();
    const user = db
      .prepare(
        'SELECT id, name, phone, role, created_at FROM users WHERE id = ?'
      )
      .get(decoded.sub);

    if (!user) {
      return res.status(401).json({
        error: 'Invalid session: user account no longer exists.',
      });
    }

    req.user = user;
    return next();
  } catch {
    return res.status(401).json({
      error: 'Invalid or expired authentication token.',
    });
  }
}
