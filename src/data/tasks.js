export const TASK_STATUSES = Object.freeze([
  'Not Started',
  'In Progress',
  'Completed',
]);

export const DEFAULT_STATUS = 'Not Started';

export const OWNER_REVIEW_STATUSES = Object.freeze([
  'Not Yet Reviewed',
  'Reviewed',
]);

export const DEFAULT_OWNER_REVIEW_STATUS = 'Not Yet Reviewed';

export const TASK_SOURCE_METADATA = Object.freeze({
  fileName: 'task_waterfall_10day.xlsx',
  sheetName: '10-Day Waterfall',
  scheduleYear: 2026,
  totalTaskRows: 26,
  noteRows: [
    'Row 28: Batches: B1 = Akilanethran + Vigneshwara (Backend & Access) · B2 = Nickson + Brightton (Product, Data & Public)',
    'Row 29: Source: docs/multi_event_plan_v1.2.md §7 gantt — Dec 18 start, live Dec 28',
  ],
});

/**
 * Exact tasks imported from task_waterfall_10day.xlsx ("10-Day Waterfall", rows 2-27).
 * Original task metadata is immutable and kept separate from editable status state.
 */
export const EXCEL_TASKS = [
  {
    excelRow: 2,
    day: 1,
    id: 'F1',
    title: 'Schema + MySQL foundation',
    batch: 'B2',
    owner: 'Brightton',
    startDate: 'Fri 18 Dec',
    endDate: 'Sat 19 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Phase 1 — Foundation',
    dependencies: '—',
    milestone: null,
  },
  {
    excelRow: 3,
    day: 1,
    id: 'F5',
    title: 'Exceptions & logging',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Fri 18 Dec',
    endDate: 'Fri 18 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Phase 1 — Foundation',
    dependencies: '—',
    milestone: null,
  },
  {
    excelRow: 4,
    day: 1,
    id: 'P0',
    title: 'Public-page UI kit',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Fri 18 Dec',
    endDate: 'Sat 19 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Phase 1 — Foundation',
    dependencies: '—',
    milestone: null,
  },
  {
    excelRow: 5,
    day: 2,
    id: 'F6',
    title: 'Test harness',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Sat 19 Dec',
    endDate: 'Sun 20 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Phase 1 — Foundation',
    dependencies: 'F5',
    milestone: null,
  },
  {
    excelRow: 6,
    day: 3,
    id: 'B3',
    title: 'Calendar + event pages + ICS',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Sun 20 Dec',
    endDate: 'Mon 21 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 2 — First wave',
    dependencies: 'P0',
    milestone: null,
  },
  {
    excelRow: 7,
    day: 3,
    id: 'F2',
    title: 'Check-in engine port',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Sun 20 Dec',
    endDate: 'Mon 21 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Phase 1 — Foundation',
    dependencies: 'F1',
    milestone: null,
  },
  {
    excelRow: 8,
    day: 3,
    id: 'F4',
    title: 'SQLite→MySQL data migration',
    batch: 'B2',
    owner: 'Brightton',
    startDate: 'Sun 20 Dec',
    endDate: 'Sun 20 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Phase 1 — Foundation',
    dependencies: 'F1',
    milestone: null,
  },
  {
    excelRow: 9,
    day: 4,
    id: 'A1',
    title: 'Chapters CRUD',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Mon 21 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 2 — First wave',
    dependencies: 'F6',
    milestone: null,
  },
  {
    excelRow: 10,
    day: 4,
    id: 'A6',
    title: 'Member directory + merge',
    batch: 'B2',
    owner: 'Brightton',
    startDate: 'Mon 21 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 2 — First wave',
    dependencies: 'F4',
    milestone: null,
  },
  {
    excelRow: 11,
    day: 5,
    id: 'A3',
    title: 'Chapter-scoped navigation',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Tue 22 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B3',
    milestone: null,
  },
  {
    excelRow: 12,
    day: 5,
    id: 'F3',
    title: 'Access core / RBAC',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Tue 22 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Phase 1 — Foundation',
    dependencies: 'F2',
    milestone: null,
  },
  {
    excelRow: 13,
    day: 5,
    id: 'GATE',
    title: 'Phase-1 gate — owner review',
    batch: '—',
    owner: 'Owner',
    startDate: 'Tue 22 Dec',
    endDate: 'Tue 22 Dec',
    durationDays: null,
    durationLabel: '—',
    stage: 'Milestone',
    dependencies: 'F3',
    milestone: 'GATE',
  },
  {
    excelRow: 14,
    day: 6,
    id: 'A2',
    title: 'Users, scopes & password reset',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Wed 23 Dec',
    endDate: 'Thu 24 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 2 — First wave',
    dependencies: 'F3',
    milestone: null,
  },
  {
    excelRow: 15,
    day: 6,
    id: 'A4',
    title: 'Global views',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Wed 23 Dec',
    endDate: 'Wed 23 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A3',
    milestone: null,
  },
  {
    excelRow: 16,
    day: 6,
    id: 'B1',
    title: 'Events CRUD + presets + clone',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Wed 23 Dec',
    endDate: 'Thu 24 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A1',
    milestone: null,
  },
  {
    excelRow: 17,
    day: 6,
    id: 'B10',
    title: 'Report card / analytics',
    batch: 'B2',
    owner: 'Brightton',
    startDate: 'Wed 23 Dec',
    endDate: 'Thu 24 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A6',
    milestone: null,
  },
  {
    excelRow: 18,
    day: 7,
    id: 'B8',
    title: 'Mobile pass',
    batch: 'B2',
    owner: 'Nickson (+Vig)',
    startDate: 'Thu 24 Dec',
    endDate: 'Fri 25 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A4',
    milestone: null,
  },
  {
    excelRow: 19,
    day: 7,
    id: 'REV',
    title: 'Wave-1 review — owner',
    batch: '—',
    owner: 'Owner',
    startDate: 'Thu 24 Dec',
    endDate: 'Thu 24 Dec',
    durationDays: null,
    durationLabel: '—',
    stage: 'Milestone',
    dependencies: 'A2',
    milestone: 'REV',
  },
  {
    excelRow: 20,
    day: 8,
    id: 'A5',
    title: 'Tests: access',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Fri 25 Dec',
    endDate: 'Fri 25 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A2',
    milestone: null,
  },
  {
    excelRow: 21,
    day: 8,
    id: 'B2',
    title: 'Choices management',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Fri 25 Dec',
    endDate: 'Fri 25 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B1',
    milestone: null,
  },
  {
    excelRow: 22,
    day: 9,
    id: 'B4',
    title: 'Registration + spot reg + feedback',
    batch: 'B1',
    owner: 'Akilanethran',
    startDate: 'Sat 26 Dec',
    endDate: 'Sun 27 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'A5',
    milestone: null,
  },
  {
    excelRow: 23,
    day: 9,
    id: 'B6',
    title: 'QR codes',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Sat 26 Dec',
    endDate: 'Sat 26 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B2',
    milestone: null,
  },
  {
    excelRow: 24,
    day: 9,
    id: 'B9',
    title: 'Roster / print',
    batch: 'B2',
    owner: 'Nickson',
    startDate: 'Sat 26 Dec',
    endDate: 'Sat 26 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B8',
    milestone: null,
  },
  {
    excelRow: 25,
    day: 10,
    id: 'B7',
    title: 'Tests: events flows',
    batch: 'B1',
    owner: 'Vigneshwara',
    startDate: 'Sun 27 Dec',
    endDate: 'Mon 28 Dec',
    durationDays: 2,
    durationLabel: '2 days',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B6',
    milestone: null,
  },
  {
    excelRow: 26,
    day: 11,
    id: 'B5',
    title: 'Scoped admin + sync + undo + wa.me',
    batch: 'B1+B2',
    owner: 'Akilanethran + Brightton',
    startDate: 'Mon 28 Dec',
    endDate: 'Mon 28 Dec',
    durationDays: 1,
    durationLabel: '1 day',
    stage: 'Stage 3 — Remaining',
    dependencies: 'B4',
    milestone: null,
  },
  {
    excelRow: 27,
    day: 11,
    id: 'LIVE',
    title: 'Go-live — merge + deploy',
    batch: '—',
    owner: 'Owner',
    startDate: 'Mon 28 Dec',
    endDate: 'Mon 28 Dec',
    durationDays: null,
    durationLabel: '—',
    stage: 'Go-live',
    dependencies: 'all',
    milestone: 'LIVE',
  },
];

const MONTHS = Object.freeze({
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  may: 4,
  jun: 5,
  jul: 6,
  aug: 7,
  sep: 8,
  oct: 9,
  nov: 10,
  dec: 11,
});

/**
 * Parse an Excel date label such as "Fri 18 Dec" into a local Date (year 2026).
 */
export function parseTaskDate(dateLabel) {
  if (!dateLabel || typeof dateLabel !== 'string') return null;
  const match = dateLabel.trim().match(/^(?:[A-Za-z]+\s+)?(\d{1,2})\s+([A-Za-z]+)$/);
  if (!match) return null;

  const dayOfMonth = Number(match[1]);
  const monthIndex = MONTHS[match[2].slice(0, 3).toLowerCase()];
  if (monthIndex === undefined || Number.isNaN(dayOfMonth)) return null;

  return new Date(TASK_SOURCE_METADATA.scheduleYear, monthIndex, dayOfMonth);
}

/**
 * Determine whether a task is overdue relative to today's calendar date.
 */
export function isTaskOverdue(task, status, referenceDate = new Date()) {
  if (!task || status === 'Completed') return false;
  const endDate = parseTaskDate(task.endDate);
  if (!endDate) return false;

  const todayStart = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );

  return todayStart.getTime() > endDate.getTime();
}

/**
 * Extract individual assignee tokens from an owner string such as
 * "Nickson (+Vig)" or "Akilanethran + Brightton".
 */
export function getAssignedMemberTokens(ownerValue) {
  if (!ownerValue || typeof ownerValue !== 'string') return [];

  const normalized = ownerValue.replace(/\(\s*\+\s*Vig\s*\)/gi, '+ Vigneshwara');
  return normalized
    .split('+')
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Determine whether a task's current effective owner is an Owner account
 * based on actual task-owner assignment data.
 */
export function isOwnerAssignedTask(task, ownerMap = {}, usersList = []) {
  if (!task) return false;
  const effectiveOwner = (ownerMap[task.id]?.owner || task.owner || '').trim();
  if (!effectiveOwner) return false;

  if (effectiveOwner.toLowerCase() === 'owner') {
    return true;
  }

  return Array.isArray(usersList)
    ? usersList.some(
        (u) =>
          u?.role === 'owner' &&
          typeof u.name === 'string' &&
          u.name.trim().toLowerCase() === effectiveOwner.toLowerCase()
      )
    : false;
}

/**
 * Determine whether a task is currently assigned to the given Student user.
 */
export function isTaskAssignedToStudent(task, ownerMap = {}, studentUser = null) {
  if (!task || !studentUser?.name) return false;
  const effectiveOwner = (ownerMap[task.id]?.owner || task.owner || '').trim();
  if (!effectiveOwner) return false;

  const studentName = studentUser.name.trim().toLowerCase();
  const tokens = getAssignedMemberTokens(effectiveOwner).map((t) =>
    t.toLowerCase()
  );

  return tokens.includes(studentName);
}

/**
 * Member filter helper supporting shared task ownership (e.g. "Nickson (+Vig)", "Akilanethran + Brightton").
 */
export function matchesAssignedMember(ownerValue, selectedMember) {
  if (!selectedMember || selectedMember === 'All') return true;
  if (!ownerValue) return false;

  const target = selectedMember.trim().toLowerCase();
  const tokens = getAssignedMemberTokens(ownerValue).map((t) => t.toLowerCase());
  return tokens.includes(target);
}

export const ASSIGNED_MEMBER_OPTIONS = [
  'Akilanethran',
  'Brightton',
  'Nickson',
  'Vigneshwara',
  'Owner',
];

export const BATCH_OPTIONS = Array.from(
  new Set(EXCEL_TASKS.map((task) => task.batch))
);

export const STAGE_OPTIONS = Array.from(
  new Set(EXCEL_TASKS.map((task) => task.stage))
);
