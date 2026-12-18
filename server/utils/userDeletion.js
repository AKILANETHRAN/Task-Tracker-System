import {
  ROLES,
  isTaskAssignedToStudentRow,
  sanitizeDbUser,
} from './permissions.js';

/**
 * List all registered user accounts (without password hashes).
 */
export async function listRegisteredUsers(db) {
  const rows = await db.queryAll(
    'SELECT id, name, phone, role, created_at FROM users ORDER BY created_at ASC, name ASC'
  );
  return rows.map(sanitizeDbUser);
}

/**
 * Find all tasks currently assigned to the given user.
 */
export async function getUserAssignedTasks(db, user) {
  if (!user) return [];

  const allTasks = await db.queryAll(
    'SELECT id, title, original_owner, assigned_owner, stage FROM tasks ORDER BY excel_row ASC'
  );

  if (user.role === ROLES.STUDENT) {
    return allTasks.filter((task) => isTaskAssignedToStudentRow(task, user));
  }

  const normalizedUserName = (user.name || '').trim().toLowerCase();
  const directMatches = allTasks.filter(
    (task) => (task.assigned_owner || '').trim().toLowerCase() === normalizedUserName
  );

  if (user.role === ROLES.OWNER) {
    const ownerCountRow = await db.queryOne(
      "SELECT COUNT(*) AS count FROM users WHERE role = 'owner'"
    );
    const ownerCount = Number(ownerCountRow?.count ?? 0);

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
export async function previewUserDeletion(db, phone) {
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

  const row = await db.queryOne(
    'SELECT id, name, phone, role, created_at FROM users WHERE phone = ?',
    [normalizedPhone]
  );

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
  const assignedTasks = await getUserAssignedTasks(db, user);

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
export async function deleteUserByPhone(db, phone, { confirmed = false } = {}) {
  if (confirmed !== true) {
    return {
      deleted: false,
      reason: 'CONFIRMATION_REQUIRED',
      error: 'Explicit confirmation is required before deleting a user account.',
    };
  }

  const normalizedPhone = typeof phone === 'string' ? phone.trim() : '';

  return db.transaction(async (tx) => {
    const preview = await previewUserDeletion(tx, normalizedPhone);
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

    await tx.execute(
      'UPDATE task_statuses SET updated_by_name = COALESCE(updated_by_name, ?) WHERE updated_by = ?',
      [target.name, target.id]
    );
    await tx.execute(
      'UPDATE task_statuses SET completed_by_name = COALESCE(completed_by_name, ?) WHERE completed_by = ?',
      [target.name, target.id]
    );
    await tx.execute(
      'UPDATE owner_reviews SET reviewed_by_name = COALESCE(reviewed_by_name, ?) WHERE reviewed_by = ?',
      [target.name, target.id]
    );
    await tx.execute(
      'UPDATE activity_logs SET user_name = COALESCE(user_name, ?), user_role = COALESCE(user_role, ?) WHERE user_id = ?',
      [target.name, target.role, target.id]
    );

    const result = await tx.execute(
      'DELETE FROM users WHERE id = ? AND phone = ?',
      [target.id, target.phone]
    );

    if (result.changes !== 1) {
      throw new Error(`Expected to delete 1 user row, deleted ${result.changes}.`);
    }

    return {
      deleted: true,
      deletedUser: target,
    };
  });
}
