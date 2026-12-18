import {
  getAssignedMemberTokens,
} from '../../src/data/tasks.js';
import {
  ROLES,
  getUserPermissions,
  normalizeRole,
} from '../../src/data/users.js';

export { ROLES, getUserPermissions, normalizeRole };

/**
 * Strip password_hash or password fields before sending any user object in API responses.
 */
export function sanitizeDbUser(userRow) {
  if (!userRow) return null;
  const { password_hash: _hash, password: _password, ...safeUser } = userRow;
  return safeUser;
}

/**
 * Determine whether a SQLite task row is currently assigned to the given Student.
 */
export function isTaskAssignedToStudentRow(taskRow, studentUser) {
  if (!taskRow || !studentUser?.name) return false;
  const effectiveOwner = (taskRow.assigned_owner || '').trim();
  if (!effectiveOwner) return false;

  const studentName = studentUser.name.trim().toLowerCase();
  const tokens = getAssignedMemberTokens(effectiveOwner).map((t) =>
    t.toLowerCase()
  );
  return tokens.includes(studentName);
}

/**
 * Determine whether a SQLite task row is currently assigned to an Owner account.
 */
export function isOwnerAssignedTaskRow(taskRow, db) {
  if (!taskRow) return false;
  const effectiveOwner = (taskRow.assigned_owner || '').trim();
  if (!effectiveOwner) return false;

  if (effectiveOwner.toLowerCase() === 'owner') {
    return true;
  }

  const ownerMatch = db
    .prepare(
      "SELECT id FROM users WHERE role = 'owner' AND LOWER(TRIM(name)) = LOWER(?)"
    )
    .get(effectiveOwner);

  return Boolean(ownerMatch);
}
