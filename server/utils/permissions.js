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
 * Determine whether a task row is currently assigned to the given Student.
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
 * Determine whether a task row is currently assigned to an Owner account.
 */
export async function isOwnerAssignedTaskRow(taskRow, db, ownerNamesSet = null) {
  if (!taskRow) return false;
  const effectiveOwner = (taskRow.assigned_owner || '').trim();
  if (!effectiveOwner) return false;

  const lowerOwner = effectiveOwner.toLowerCase();
  if (lowerOwner === 'owner') {
    return true;
  }

  if (ownerNamesSet) {
    return ownerNamesSet.has(lowerOwner);
  }

  const ownerMatch = await db.queryOne(
    "SELECT id FROM users WHERE role = 'owner' AND LOWER(TRIM(name)) = LOWER(?)",
    [effectiveOwner]
  );

  return Boolean(ownerMatch);
}
