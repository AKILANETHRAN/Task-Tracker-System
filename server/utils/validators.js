import {
  OWNER_REVIEW_STATUSES,
  TASK_STATUSES,
} from '../../src/data/tasks.js';
import { ROLES, normalizeRole } from './permissions.js';

const PHONE_REGEX = /^\d{10}$/;

export function validateRegisterBody(body) {
  const name =
    typeof (body?.name ?? body?.fullName) === 'string'
      ? (body.name ?? body.fullName).trim()
      : '';
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const password = typeof body?.password === 'string' ? body.password.trim() : '';
  const requestedRole = body?.role;

  if (!name || name.length < 2) {
    return {
      valid: false,
      status: 400,
      error: 'Full name must be at least 2 characters.',
    };
  }

  if (!PHONE_REGEX.test(phone)) {
    return {
      valid: false,
      status: 400,
      error: 'Phone number must be exactly 10 digits.',
    };
  }

  if (!password || password.length < 4) {
    return {
      valid: false,
      status: 400,
      error: 'Password must be at least 4 characters.',
    };
  }

  let assignedRole = ROLES.STUDENT;
  if (requestedRole !== undefined && requestedRole !== null && requestedRole !== '') {
    const normalized = normalizeRole(requestedRole);
    if (!normalized) {
      return {
        valid: false,
        status: 400,
        error: 'Role must be one of: student, owner, or mentor.',
      };
    }
    assignedRole = normalized;
  }

  return {
    valid: true,
    data: {
      name,
      phone,
      password,
      role: assignedRole,
    },
  };
}

export function validateLoginBody(body) {
  const phone = typeof body?.phone === 'string' ? body.phone.trim() : '';
  const password = typeof body?.password === 'string' ? body.password.trim() : '';
  const hasRole =
    body?.role !== undefined && body?.role !== null && body?.role !== '';
  const role = hasRole ? normalizeRole(body.role) : null;

  if (!PHONE_REGEX.test(phone)) {
    return {
      valid: false,
      status: 400,
      error: 'Phone number must be exactly 10 digits.',
    };
  }

  if (!password) {
    return {
      valid: false,
      status: 400,
      error: 'Password is required.',
    };
  }

  if (hasRole && !role) {
    return {
      valid: false,
      status: 400,
      error: 'Role must be one of: student, owner, or mentor.',
    };
  }

  return {
    valid: true,
    data: {
      phone,
      password,
      role,
    },
  };
}

export function validateStatusBody(body) {
  const status = typeof body?.status === 'string' ? body.status.trim() : '';
  if (!TASK_STATUSES.includes(status)) {
    return {
      valid: false,
      status: 400,
      error: `Status must be one of: ${TASK_STATUSES.join(', ')}.`,
    };
  }
  return { valid: true, status };
}

export function validateOwnerBody(body) {
  const assignedOwner =
    typeof (body?.assignedOwner ?? body?.assigned_owner ?? body?.owner) === 'string'
      ? (body.assignedOwner ?? body.assigned_owner ?? body.owner).trim()
      : '';
  const studentId =
    typeof (body?.studentId ?? body?.userId ?? body?.ownerUserId) === 'string'
      ? (body.studentId ?? body.userId ?? body.ownerUserId).trim()
      : '';

  if (!assignedOwner && !studentId) {
    return {
      valid: false,
      status: 400,
      error: 'Provide a registered Student name (assignedOwner) or studentId.',
    };
  }

  return { valid: true, assignedOwner, studentId };
}

export function validateReviewBody(body) {
  const reviewStatus =
    typeof (body?.reviewStatus ?? body?.review_status) === 'string'
      ? (body.reviewStatus ?? body.review_status).trim()
      : '';

  if (!OWNER_REVIEW_STATUSES.includes(reviewStatus)) {
    return {
      valid: false,
      status: 400,
      error: `Review status must be one of: ${OWNER_REVIEW_STATUSES.join(', ')}.`,
    };
  }

  return { valid: true, reviewStatus };
}
