import {
  ROLES,
  isTaskAssignedToStudentRow,
  sanitizeDbUser,
} from './permissions.js';

/**
 * List all registered user accounts (without password hashes).
 */
export function listRegisteredUsers(db) {
  return db
    .prepare(
      'SELECT id, name, phone, role, created_at FROM users ORDER BY created_at ASC, name ASC'
    )
    .all()
    .map(sanitizeDbUser);
}

/**
 * Find all tasks currently assigned to the given user.
 */
export function getUserAssignedTasks(db, user) {
  if (!user) return [];

  const allTasks = db
    .prepare(
      'SELECT id, title, original_owner, assigned_owner, stage FROM tasks ORDER BY excel_row ASC'
    )
    .all();

  if (user.role === ROLES.STUDENT) {
    return allTasks.filter((task) => isTaskAssignedToStudentRow(task, user));
  }

  const normalizedUserName = (user.name || '').trim().toLowerCase();
  const directMatches = allTasks.filter(
    (task) => (task.assigned_owner || '').trim().toLowerCase() === normalizedUserName
  );

  if (user.role === ROLES.OWNER) {
    const ownerCount = db
      .prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'owner'")
      .get().count;

    if (ownerCount <= 1) {
      const genericOwnerTasks = allTasks.filter(
        (task) => (task.assigned_owner || '').trim().toLowerCase() === 'owner'
      );
      const seen = new Set(directMatches.map((t) => t.id));
      for (const task of genericOwnerTasks) {
        if (!seen.has(task.id)) {
          directMatches.push(task);
        }
      }
    }
  }

  return directMatches;
}

/**
 * Inspect a registered user by phone number and check whether deletion is safe.
 */
export function previewUserDeletion(db, phone) {
  const normalizedPhone = typeof phone === 'string' ? phone.trim() : '';
  if (!/^\d{10}$/.test(normalizedPhone)) {
    return {
      found: false,
      error: 'Phone number must be exactly 10 digits.',
      user: null,
      assignedTasks: [],
      canDelete: false,
    };
  }

  const row = db
    .prepare(
      'SELECT id, name, phone, role, created_at FROM users WHERE phone = ?'
    )
    .get(normalizedPhone);

  if (!row) {
    return {
      found: false,
      error: `No registered user found with phone number ${normalizedPhone}.`,
      user: null,
      assignedTasks: [],
      canDelete: false,
    };
  }

  const user = sanitizeDbUser(row);
  const assignedTasks = getUserAssignedTasks(db, user);

  return {
    found: true,
    error: null,
    user,
    assignedTasks,
    canDelete: assignedTasks.length === 0,
  };
}

/**
 * Safely delete a single registered user account by phone number.
 * Preserves all 26 tasks, task_statuses, owner_reviews, and activity_logs.
 */
export function deleteUserByPhone(db, phone, { confirmed = false } = {}) {
  if (confirmed !== true) {
    return {
      deleted: false,
      reason: 'CONFIRMATION_REQUIRED',
      error: 'Explicit confirmation is required before deleting a user account.',
    };
  }

  const normalizedPhone = typeof phone === 'string' ? phone.trim() : '';

  const runDelete = db.transaction(() => {
    const preview = previewUserDeletion(db, normalizedPhone);
    if (!preview.found) {
      return {
        deleted: false,
        reason: 'USER_NOT_FOUND',
        error: preview.error,
      };
    }

    if (preview.assignedTasks.length > 0) {
      return {
        deleted: false,
        reason: 'USER_HAS_ASSIGNED_TASKS',
        error: `Cannot delete ${preview.user.name} (${preview.user.phone}) because ${preview.assignedTasks.length} task(s) are still assigned to this user. Reassign those tasks first.`,
        user: preview.user,
        assignedTasks: preview.assignedTasks,
      };
    }

    const target = preview.user;

    // Preserve display names/roles in historical records before clearing user FK references
    db.prepare(
      'UPDATE task_statuses SET updated_by_name = COALESCE(updated_by_name, ?) WHERE updated_by = ?'
    ).run(target.name, target.id);
    db.prepare(
      'UPDATE task_statuses SET completed_by_name = COALESCE(completed_by_name, ?) WHERE completed_by = ?'
    ).run(target.name, target.id);
    db.prepare(
      'UPDATE owner_reviews SET reviewed_by_name = COALESCE(reviewed_by_name, ?) WHERE reviewed_by = ?'
    ).run(target.name, target.id);
    db.prepare(
      'UPDATE activity_logs SET user_name = COALESCE(user_name, ?), user_role = COALESCE(user_role, ?) WHERE user_id = ?'
    ).run(target.name, target.role, target.id);

    const result = db
      .prepare('DELETE FROM users WHERE id = ? AND phone = ?')
      .run(target.id, target.phone);

    if (result.changes !== 1) {
      throw new Error(`Expected to delete 1 user row, deleted ${result.changes}.`);
    }

    return {
      deleted: true,
      deletedUser: target,
    };
  });

  return runDelete();
}
