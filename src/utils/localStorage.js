import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
  EXCEL_TASKS,
  OWNER_REVIEW_STATUSES,
  TASK_STATUSES,
  isOwnerAssignedTask,
  isTaskAssignedToStudent,
} from '../data/tasks.js';
import {
  PREDEFINED_USERS,
  ROLES,
  authenticateUserFromList,
  getUserPermissions,
  normalizeRole,
  sanitizeUser,
  validateRegistrationData,
} from '../data/users.js';

export const STORAGE_KEYS = Object.freeze({
  USERS: 'task_tracker_users',
  AUTH_SESSION: 'task_tracker_auth_session',
  AUTH_TOKEN: 'task_tracker_auth_token',
  ORIGINAL_TASKS: 'task_tracker_original_tasks',
  TASK_STATUSES: 'task_tracker_task_statuses',
  TASK_OWNERS: 'task_tracker_task_owners',
  OWNER_REVIEWS: 'task_tracker_owner_reviews',
  LEGACY_BACKUP: 'task_tracker_legacy_backup_v1',
});

/**
 * Preserve a one-time backup snapshot of pre-API LocalStorage data without deleting existing keys.
 */
export function backupLegacyLocalStorage() {
  try {
    if (window.localStorage.getItem(STORAGE_KEYS.LEGACY_BACKUP)) {
      return;
    }

    const legacyKeys = [
      STORAGE_KEYS.USERS,
      STORAGE_KEYS.ORIGINAL_TASKS,
      STORAGE_KEYS.TASK_STATUSES,
      STORAGE_KEYS.TASK_OWNERS,
      STORAGE_KEYS.OWNER_REVIEWS,
    ];

    const snapshot = {};
    let hasLegacyData = false;

    for (const key of legacyKeys) {
      const value = window.localStorage.getItem(key);
      if (value !== null) {
        hasLegacyData = true;
        try {
          snapshot[key] = JSON.parse(value);
        } catch {
          snapshot[key] = value;
        }
      }
    }

    if (hasLegacyData) {
      window.localStorage.setItem(
        STORAGE_KEYS.LEGACY_BACKUP,
        JSON.stringify({
          backedUpAt: new Date().toISOString(),
          data: snapshot,
        })
      );
    }
  } catch (error) {
    console.error('Failed to back up LocalStorage data:', error);
  }
}

export function saveAuthToken(token) {
  if (!token) return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.AUTH_TOKEN, token);
  } catch (error) {
    console.error('Failed to save auth token:', error);
  }
}

export function loadAuthToken() {
  try {
    return window.localStorage.getItem(STORAGE_KEYS.AUTH_TOKEN) || null;
  } catch (error) {
    console.error('Failed to load auth token:', error);
    return null;
  }
}

export function clearAuthToken() {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.AUTH_TOKEN);
  } catch (error) {
    console.error('Failed to clear auth token:', error);
  }
}

/**
 * Load all registered users from LocalStorage, seeding and migrating safely if needed.
 */
export function loadUsers() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.USERS);
    if (!raw) {
      window.localStorage.setItem(
        STORAGE_KEYS.USERS,
        JSON.stringify(PREDEFINED_USERS)
      );
      return [...PREDEFINED_USERS];
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      window.localStorage.setItem(
        STORAGE_KEYS.USERS,
        JSON.stringify(PREDEFINED_USERS)
      );
      return [...PREDEFINED_USERS];
    }

    let migrated = false;
    const normalizedUsers = [];

    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') {
        migrated = true;
        continue;
      }

      const normalizedRole = normalizeRole(entry.role);
      if (!normalizedRole || !entry.id || !entry.name || !entry.phone) {
        migrated = true;
        continue;
      }

      if (normalizedRole !== entry.role || !entry.registeredAt) {
        migrated = true;
      }

      normalizedUsers.push({
        ...entry,
        loginId: entry.loginId || entry.phone,
        role: normalizedRole,
        registeredAt: entry.registeredAt || new Date().toISOString(),
      });
    }

    if (normalizedUsers.length === 0) {
      window.localStorage.setItem(
        STORAGE_KEYS.USERS,
        JSON.stringify(PREDEFINED_USERS)
      );
      return [...PREDEFINED_USERS];
    }

    if (migrated) {
      window.localStorage.setItem(
        STORAGE_KEYS.USERS,
        JSON.stringify(normalizedUsers)
      );
    }

    return normalizedUsers;
  } catch (error) {
    console.error('Failed to load users:', error);
    return [...PREDEFINED_USERS];
  }
}

/**
 * Register a new Student or Mentor account and persist it in LocalStorage.
 */
export function registerUser(input) {
  const existingUsers = loadUsers();
  const validation = validateRegistrationData(input, existingUsers);

  if (!validation.success) {
    return validation;
  }

  const nextUsers = [...existingUsers, validation.user];

  try {
    window.localStorage.setItem(STORAGE_KEYS.USERS, JSON.stringify(nextUsers));
  } catch (error) {
    console.error('Failed to persist registered user:', error);
    return {
      success: false,
      fieldErrors: {},
      error: 'Unable to save registration in browser storage.',
    };
  }

  return {
    success: true,
    user: sanitizeUser(validation.user),
  };
}

/**
 * Authenticate a user against all registered accounts in LocalStorage,
 * validating phone number, password, and selected role.
 */
export function authenticateUser(phone, password, selectedRole) {
  const users = loadUsers();
  return authenticateUserFromList(phone, password, selectedRole, users);
}

/**
 * Return all registered Students (sanitized) for Mentor task reassignment.
 */
export function loadRegisteredStudents() {
  return loadUsers()
    .map(sanitizeUser)
    .filter((user) => user && user.role === ROLES.STUDENT);
}

/**
 * Persist the authenticated user's session in LocalStorage.
 */
export function saveAuthSession(user) {
  if (!user?.id) return;

  try {
    const payload = {
      userId: user.id,
      loggedInAt: new Date().toISOString(),
    };
    window.localStorage.setItem(
      STORAGE_KEYS.AUTH_SESSION,
      JSON.stringify(payload)
    );
  } catch (error) {
    console.error('Failed to save auth session:', error);
  }
}

/**
 * Restore and validate an existing auth session against registered users.
 */
export function loadAuthSession() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.AUTH_SESSION);
    if (!raw) return null;

    const parsed = JSON.parse(raw);
    const users = loadUsers();
    const matched = users.find((entry) => entry.id === parsed?.userId);
    const safeUser = sanitizeUser(matched);

    if (!safeUser) {
      clearAuthSession();
      return null;
    }

    return {
      user: safeUser,
      loggedInAt: parsed.loggedInAt || null,
    };
  } catch (error) {
    console.error('Failed to load auth session:', error);
    clearAuthSession();
    return null;
  }
}

/**
 * Remove only the active auth session, preserving all registered accounts and task data.
 */
export function clearAuthSession() {
  try {
    window.localStorage.removeItem(STORAGE_KEYS.AUTH_SESSION);
  } catch (error) {
    console.error('Failed to clear auth session:', error);
  }
}

/**
 * Persist and return the immutable original Excel task records.
 */
export function loadOriginalTasks() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.ORIGINAL_TASKS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length === EXCEL_TASKS.length) {
        return parsed;
      }
    }

    window.localStorage.setItem(
      STORAGE_KEYS.ORIGINAL_TASKS,
      JSON.stringify(EXCEL_TASKS)
    );
    return EXCEL_TASKS;
  } catch (error) {
    console.error('Failed to load original tasks:', error);
    return EXCEL_TASKS;
  }
}

/**
 * Load persisted per-task status records separately from original task details.
 */
export function loadTaskStatuses() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.TASK_STATUSES);
    if (!raw) return {};

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    const validMap = {};
    for (const [taskId, record] of Object.entries(parsed)) {
      if (
        record &&
        typeof record === 'object' &&
        TASK_STATUSES.includes(record.status)
      ) {
        validMap[taskId] = {
          status: record.status,
          updatedBy: record.updatedBy || null,
          updatedAt: record.updatedAt || null,
          completedBy:
            record.status === 'Completed' ? record.completedBy || null : null,
          completedAt:
            record.status === 'Completed' ? record.completedAt || null : null,
        };
      }
    }

    return validMap;
  } catch (error) {
    console.error('Failed to load task statuses:', error);
    return {};
  }
}

/**
 * Update a task's status in LocalStorage.
 * Enforces Student-only permission and requires the task to be assigned to that Student.
 */
export function saveTaskStatusUpdate(taskId, nextStatus, user) {
  const currentStatuses = loadTaskStatuses();
  const permissions = getUserPermissions(user);

  if (!permissions.canUpdateTaskStatus) {
    return {
      success: false,
      error: 'Permission denied: only Students can update task statuses.',
      statuses: currentStatuses,
    };
  }

  const task = EXCEL_TASKS.find((entry) => entry.id === taskId);
  if (!task || !TASK_STATUSES.includes(nextStatus) || !user?.name) {
    return {
      success: false,
      error: 'Invalid task or status value.',
      statuses: currentStatuses,
    };
  }

  const currentOwners = loadTaskOwners();
  if (!isTaskAssignedToStudent(task, currentOwners, user)) {
    return {
      success: false,
      error: 'Permission denied: you can only update the status of tasks assigned to you.',
      statuses: currentStatuses,
    };
  }

  const timestamp = new Date().toISOString();
  const isCompleted = nextStatus === 'Completed';

  const updatedStatuses = {
    ...currentStatuses,
    [taskId]: {
      status: nextStatus || DEFAULT_STATUS,
      updatedBy: user.name,
      updatedAt: timestamp,
      completedBy: isCompleted ? user.name : null,
      completedAt: isCompleted ? timestamp : null,
    },
  };

  try {
    window.localStorage.setItem(
      STORAGE_KEYS.TASK_STATUSES,
      JSON.stringify(updatedStatuses)
    );
  } catch (error) {
    console.error('Failed to save task statuses:', error);
    return {
      success: false,
      error: 'Failed to save task status in browser storage.',
      statuses: currentStatuses,
    };
  }

  return {
    success: true,
    statuses: updatedStatuses,
  };
}

/**
 * Load Mentor-reassigned task owner records separately from original Excel tasks.
 */
export function loadTaskOwners() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.TASK_OWNERS);
    if (!raw) return {};

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    const validMap = {};
    for (const [taskId, record] of Object.entries(parsed)) {
      if (record && typeof record === 'object' && typeof record.owner === 'string' && record.owner.trim()) {
        validMap[taskId] = {
          owner: record.owner.trim(),
          ownerUserId: record.ownerUserId || null,
          updatedBy: record.updatedBy || null,
          updatedAt: record.updatedAt || null,
        };
      }
    }

    return validMap;
  } catch (error) {
    console.error('Failed to load task owners:', error);
    return {};
  }
}

/**
 * Reassign a task's Assigned Member / Owner to a registered Student.
 * Enforces Owner-only permission in application logic.
 */
export function saveTaskOwnerUpdate(taskId, nextOwnerName, user) {
  const currentOwners = loadTaskOwners();
  const permissions = getUserPermissions(user);

  if (!permissions.canUpdateTaskOwner) {
    return {
      success: false,
      error: 'Permission denied: only Owners can reassign task owners.',
      owners: currentOwners,
    };
  }

  const taskExists = EXCEL_TASKS.some((task) => task.id === taskId);
  const students = loadRegisteredStudents();
  const targetStudent = students.find(
    (student) => student.name === nextOwnerName
  );

  if (!taskExists || !targetStudent || !user?.name) {
    return {
      success: false,
      error: 'Task owner can only be reassigned to a registered Student.',
      owners: currentOwners,
    };
  }

  const updatedOwners = {
    ...currentOwners,
    [taskId]: {
      owner: targetStudent.name,
      ownerUserId: targetStudent.id,
      updatedBy: user.name,
      updatedAt: new Date().toISOString(),
    },
  };

  try {
    window.localStorage.setItem(
      STORAGE_KEYS.TASK_OWNERS,
      JSON.stringify(updatedOwners)
    );
  } catch (error) {
    console.error('Failed to save task owners:', error);
    return {
      success: false,
      error: 'Failed to save task owner in browser storage.',
      owners: currentOwners,
    };
  }

  return {
    success: true,
    owners: updatedOwners,
  };
}

/**
 * Load persisted Owner Review Status records independently from Student Task Statuses.
 */
export function loadOwnerReviews() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.OWNER_REVIEWS);
    if (!raw) return {};

    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    const validMap = {};
    for (const [taskId, record] of Object.entries(parsed)) {
      if (
        record &&
        typeof record === 'object' &&
        OWNER_REVIEW_STATUSES.includes(record.reviewStatus)
      ) {
        validMap[taskId] = {
          reviewStatus: record.reviewStatus,
          reviewedBy: record.reviewedBy || null,
          reviewedAt: record.reviewedAt || null,
        };
      }
    }

    return validMap;
  } catch (error) {
    console.error('Failed to load owner reviews:', error);
    return {};
  }
}

/**
 * Update Owner Review Status for an Owner-assigned task only.
 * Enforces Owner-only permission and rejects student-assigned tasks.
 */
export function saveOwnerReviewUpdate(taskId, nextReviewStatus, user) {
  const currentReviews = loadOwnerReviews();
  const permissions = getUserPermissions(user);

  if (!permissions.canUpdateOwnerReview) {
    return {
      success: false,
      error: 'Permission denied: only Owners can update Owner Review Status.',
      reviews: currentReviews,
    };
  }

  const task = EXCEL_TASKS.find((entry) => entry.id === taskId);
  if (!task || !OWNER_REVIEW_STATUSES.includes(nextReviewStatus) || !user?.name) {
    return {
      success: false,
      error: 'Invalid task or Owner Review Status value.',
      reviews: currentReviews,
    };
  }

  const currentOwners = loadTaskOwners();
  const users = loadUsers();
  if (!isOwnerAssignedTask(task, currentOwners, users)) {
    return {
      success: false,
      error: 'Permission denied: Owner Review Status applies only to Owner-assigned tasks.',
      reviews: currentReviews,
    };
  }

  const updatedReviews = {
    ...currentReviews,
    [taskId]: {
      reviewStatus: nextReviewStatus || DEFAULT_OWNER_REVIEW_STATUS,
      reviewedBy: user.name,
      reviewedAt: new Date().toISOString(),
    },
  };

  try {
    window.localStorage.setItem(
      STORAGE_KEYS.OWNER_REVIEWS,
      JSON.stringify(updatedReviews)
    );
  } catch (error) {
    console.error('Failed to save owner reviews:', error);
    return {
      success: false,
      error: 'Failed to save Owner Review Status in browser storage.',
      reviews: currentReviews,
    };
  }

  return {
    success: true,
    reviews: updatedReviews,
  };
}
