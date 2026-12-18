import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getDatabase } from '../config/database.js';
import { signAuthToken } from '../utils/jwt.js';
import { sanitizeDbUser } from '../utils/permissions.js';
import { validateLoginBody, validateRegisterBody } from '../utils/validators.js';

const BCRYPT_SALT_ROUNDS = 10;

export function register(req, res) {
  const validation = validateRegisterBody(req.body);
  if (!validation.valid) {
    return res.status(validation.status).json({ error: validation.error });
  }

  const { name, phone, password, role } = validation.data;
  const db = getDatabase();

  const existing = db
    .prepare('SELECT id FROM users WHERE phone = ?')
    .get(phone);

  if (existing) {
    return res.status(409).json({
      error: 'An account with this phone number already exists.',
    });
  }

  const id = `${role}-${crypto.randomUUID()}`;
  const passwordHash = bcrypt.hashSync(password, BCRYPT_SALT_ROUNDS);
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO users (id, name, phone, password_hash, role, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, name, phone, passwordHash, role, createdAt);

  const createdUser = db
    .prepare('SELECT id, name, phone, role, created_at FROM users WHERE id = ?')
    .get(id);

  const token = signAuthToken(createdUser);

  return res.status(201).json({
    token,
    user: sanitizeDbUser(createdUser),
  });
}

export function login(req, res) {
  const validation = validateLoginBody(req.body);
  if (!validation.valid) {
    return res.status(validation.status).json({ error: validation.error });
  }

  const { phone, password, role } = validation.data;
  const db = getDatabase();

  const user = db
    .prepare(
      'SELECT id, name, phone, password_hash, role, created_at FROM users WHERE phone = ?'
    )
    .get(phone);

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({
      error: 'Invalid phone number or password.',
    });
  }

  if (role && user.role !== role) {
    return res.status(403).json({
      error: `Role mismatch: account is registered as '${user.role}', not '${role}'.`,
    });
  }

  const safeUser = sanitizeDbUser(user);
  const token = signAuthToken(safeUser);

  return res.status(200).json({
    token,
    user: safeUser,
  });
}

export function getMe(req, res) {
  return res.status(200).json({
    user: sanitizeDbUser(req.user),
  });
}
