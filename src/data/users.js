export const ROLES = Object.freeze({
  STUDENT: 'student',
  OWNER: 'owner',
  MENTOR: 'mentor',
});

export const ROLE_LABELS = Object.freeze({
  [ROLES.STUDENT]: 'Student',
  [ROLES.OWNER]: 'Owner',
  [ROLES.MENTOR]: 'Mentor',
});

export const ROLE_OPTIONS = Object.freeze([
  {
    value: ROLES.STUDENT,
    label: 'Student',
    description: 'Update task statuses',
  },
  {
    value: ROLES.OWNER,
    label: 'Owner',
    description: 'Reassign task owners',
  },
  {
    value: ROLES.MENTOR,
    label: 'Mentor',
    description: 'Read-only oversight',
  },
]);

const LEGACY_ROLE_MAP = Object.freeze({
  team_member: ROLES.STUDENT,
  teacher: ROLES.MENTOR,
});

const PREDEFINED_SEED_TIMESTAMP = '2026-12-18T00:00:00.000Z';

/**
 * Default predefined accounts covering Student, Owner, and Mentor roles.
 * Login ID and initial password both correspond to each user's phone number.
 */
export const PREDEFINED_USERS = [
  {
    id: 'tm-akilanethran',
    name: 'Akilanethran',
    phone: '9000000001',
    loginId: '9000000001',
    password: '9000000001',
    role: ROLES.STUDENT,
    registeredAt: PREDEFINED_SEED_TIMESTAMP,
  },
  {
    id: 'tm-brightton',
    name: 'Brightton',
    phone: '9000000002',
    loginId: '9000000002',
    password: '9000000002',
    role: ROLES.STUDENT,
    registeredAt: PREDEFINED_SEED_TIMESTAMP,
  },
  {
    id: 'tm-nickson',
    name: 'Nickson',
    phone: '9000000003',
    loginId: '9000000003',
    password: '9000000003',
    role: ROLES.STUDENT,
    registeredAt: PREDEFINED_SEED_TIMESTAMP,
  },
  {
    id: 'tm-vigneshwara',
    name: 'Vigneshwara',
    phone: '9000000004',
    loginId: '9000000004',
    password: '9000000004',
    role: ROLES.STUDENT,
    registeredAt: PREDEFINED_SEED_TIMESTAMP,
  },
  {
    id: 'teacher-1',
    name: 'Teacher 1',
    phone: '9000000005',
    loginId: '9000000005',
    password: '9000000005',
    role: ROLES.MENTOR,
    registeredAt: PREDEFINED_SEED_TIMESTAMP,
  },
  {
    id: 'teacher-2',
    name: 'Teacher 2',
    phone: '9000000006',
    loginId: '9000000006',
    password: '9000000006',
    role: ROLES.MENTOR,
    registeredAt: PREDEFINED_SEED_TIMESTAMP,
  },
  {
    id: 'teacher-3',
    name: 'Teacher 3',
    phone: '9000000007',
    loginId: '9000000007',
    password: '9000000007',
    role: ROLES.MENTOR,
    registeredAt: PREDEFINED_SEED_TIMESTAMP,
  },
  {
    id: 'owner-1',
    name: 'Project Owner',
    phone: '9000000008',
    loginId: '9000000008',
    password: '9000000008',
    role: ROLES.OWNER,
    registeredAt: PREDEFINED_SEED_TIMESTAMP,
  },
];

/**
 * Normalize legacy or current role strings into Student, Owner, or Mentor.
 * Never treats Owner as Mentor.
 */
export function normalizeRole(role) {
  if (
    role === ROLES.STUDENT ||
    role === ROLES.OWNER ||
    role === ROLES.MENTOR
  ) {
    return role;
  }

  if (typeof role === 'string') {
    const lower = role.trim().toLowerCase();
    if (
      lower === ROLES.STUDENT ||
      lower === ROLES.OWNER ||
      lower === ROLES.MENTOR
    ) {
      return lower;
    }
    if (LEGACY_ROLE_MAP[lower]) {
      return LEGACY_ROLE_MAP[lower];
    }
  }

  return null;
}

/**
 * Derive role-based permissions for an authenticated user.
 */
export function getUserPermissions(user) {
  const role = normalizeRole(user?.role);
  const isStudent = role === ROLES.STUDENT;
  const isOwner = role === ROLES.OWNER;
  const isMentor = role === ROLES.MENTOR;

  return {
    role,
    isStudent,
    isOwner,
    isMentor,
    isReadOnly: isMentor,
    canAccessDashboard: isStudent || isOwner || isMentor,
    canViewTasks: isStudent || isOwner || isMentor,
    canViewActivityLogs: isMentor,
    canUpdateTaskStatus: isStudent,
    canUpdateTaskOwner: isOwner,
    canUpdateOwnerReview: isOwner,
    canEditTaskDetails: false,
  };
}

/**
 * Return a safe public user object without exposing the password.
 */
export function sanitizeUser(user) {
  if (!user) return null;
  const { password: _password, ...safeUser } = user;
  const normalizedRole = normalizeRole(safeUser.role);
  if (!normalizedRole) return null;

  return {
    ...safeUser,
    role: normalizedRole,
  };
}

/**
 * Authenticate phone number, password, and selected role against registered users.
 * Rejects login if the selected role does not match the user's registered role.
 */
export function authenticateUserFromList(
  phoneInput,
  passwordInput,
  selectedRoleInput,
  usersList
) {
  const normalizedPhone = typeof phoneInput === 'string' ? phoneInput.trim() : '';
  const normalizedPassword =
    typeof passwordInput === 'string' ? passwordInput.trim() : '';
  const selectedRole = normalizeRole(selectedRoleInput);

  const fieldErrors = {};

  if (!selectedRole) {
    fieldErrors.role = 'Please select your role (Student, Owner, or Mentor).';
  }

  if (!normalizedPhone) {
    fieldErrors.phone = 'Please enter your registered 10-digit phone number.';
  } else if (!/^\d{10}$/.test(normalizedPhone)) {
    fieldErrors.phone = 'Phone number must be exactly 10 digits.';
  }

  if (!normalizedPassword) {
    fieldErrors.password = 'Please enter your password.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      success: false,
      fieldErrors,
      error: 'Please check your role, phone number, and password.',
    };
  }

  const users = Array.isArray(usersList) ? usersList : [];
  const matchedUser = users.find(
    (user) =>
      (user.phone === normalizedPhone || user.loginId === normalizedPhone) &&
      user.password === normalizedPassword
  );

  const safeUser = sanitizeUser(matchedUser);
  if (!safeUser) {
    return {
      success: false,
      fieldErrors: {},
      error:
        'Invalid phone number or password. Please check your credentials or register a new account.',
    };
  }

  if (safeUser.role !== selectedRole) {
    const registeredLabel = ROLE_LABELS[safeUser.role] || safeUser.role;
    const selectedLabel = ROLE_LABELS[selectedRole] || selectedRole;

    return {
      success: false,
      fieldErrors: {
        role: `Selected role does not match this account's registered role (${registeredLabel}).`,
      },
      error: `Role mismatch: this account is registered as ${registeredLabel}, not ${selectedLabel}. Please select ${registeredLabel} to sign in.`,
    };
  }

  return {
    success: true,
    user: safeUser,
  };
}

/**
 * Validate registration form input and build a new Student, Owner, or Mentor record.
 */
export function validateRegistrationData(input, existingUsers) {
  const fullName = typeof input?.fullName === 'string' ? input.fullName.trim() : '';
  const phone = typeof input?.phone === 'string' ? input.phone.trim() : '';
  const password = typeof input?.password === 'string' ? input.password : '';
  const confirmPassword =
    typeof input?.confirmPassword === 'string' ? input.confirmPassword : '';
  const role = normalizeRole(input?.role);

  const fieldErrors = {};

  if (!fullName) {
    fieldErrors.fullName = 'Full Name is required.';
  } else if (fullName.length < 2) {
    fieldErrors.fullName = 'Full Name must be at least 2 characters.';
  }

  if (!phone) {
    fieldErrors.phone = 'Phone Number is required.';
  } else if (!/^\d{10}$/.test(phone)) {
    fieldErrors.phone = 'Phone Number must be exactly 10 digits.';
  }

  if (!password.trim()) {
    fieldErrors.password = 'Password is required.';
  } else if (password.trim().length < 4) {
    fieldErrors.password = 'Password must be at least 4 characters.';
  }

  if (!confirmPassword) {
    fieldErrors.confirmPassword = 'Please confirm your password.';
  } else if (password.trim() !== confirmPassword.trim()) {
    fieldErrors.confirmPassword = 'Passwords do not match.';
  }

  if (
    !role ||
    (role !== ROLES.STUDENT && role !== ROLES.OWNER && role !== ROLES.MENTOR)
  ) {
    fieldErrors.role = 'Please select Student, Owner, or Mentor.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      success: false,
      fieldErrors,
      error: 'Please correct the highlighted registration fields.',
    };
  }

  const users = Array.isArray(existingUsers) ? existingUsers : [];
  const duplicate = users.find(
    (user) => user.phone === phone || user.loginId === phone
  );

  if (duplicate) {
    return {
      success: false,
      fieldErrors: {
        phone: 'This phone number is already registered.',
      },
      error:
        'An account with this phone number already exists. Please sign in instead.',
    };
  }

  const uniqueSuffix = Math.random().toString(36).slice(2, 7);
  const newUser = {
    id: `${role}-${Date.now()}-${uniqueSuffix}`,
    name: fullName,
    phone,
    loginId: phone,
    password: password.trim(),
    role,
    registeredAt: new Date().toISOString(),
  };

  return {
    success: true,
    user: newUser,
  };
}
