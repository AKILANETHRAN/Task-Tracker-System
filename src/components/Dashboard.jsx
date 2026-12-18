import { useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_STATUS,
  TASK_SOURCE_METADATA,
  matchesAssignedMember,
  parseTaskDate,
} from '../data/tasks';
import { ROLE_LABELS } from '../data/users';
import {
  loadOriginalTasks,
  loadOwnerReviews,
  loadRegisteredStudents,
  loadTaskOwners,
  loadTaskStatuses,
  loadUsers,
  saveOwnerReviewUpdate,
  saveTaskOwnerUpdate,
  saveTaskStatusUpdate,
} from '../utils/localStorage';
import TaskFilters from './TaskFilters';
import TaskTable from './TaskTable';

const INITIAL_FILTERS = {
  search: '',
  member: 'All',
  batch: 'All',
  stage: 'All',
  status: 'All',
  sortBy: 'excelOrder',
  sortDir: 'asc',
};

export default function Dashboard({ user, permissions }) {
  const [tasks] = useState(() => loadOriginalTasks());
  const [statusMap, setStatusMap] = useState(() => loadTaskStatuses());
  const [ownerMap, setOwnerMap] = useState(() => loadTaskOwners());
  const [ownerReviewMap, setOwnerReviewMap] = useState(() => loadOwnerReviews());
  const [allUsers, setAllUsers] = useState(() => loadUsers());
  const [registeredStudents, setRegisteredStudents] = useState(() =>
    loadRegisteredStudents()
  );
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [permissionNotice, setPermissionNotice] = useState('');

  useEffect(() => {
    const handleStorageChange = () => {
      setStatusMap(loadTaskStatuses());
      setOwnerMap(loadTaskOwners());
      setOwnerReviewMap(loadOwnerReviews());
      setAllUsers(loadUsers());
      setRegisteredStudents(loadRegisteredStudents());
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const handleStatusChange = (taskId, nextStatus) => {
    if (!permissions.canUpdateTaskStatus) {
      setPermissionNotice('Permission denied: only Students can update task statuses.');
      return;
    }

    const result = saveTaskStatusUpdate(taskId, nextStatus, user);
    setStatusMap(result.statuses);
    setPermissionNotice(result.success ? '' : result.error || '');
  };

  const handleOwnerChange = (taskId, nextOwnerName) => {
    if (!permissions.canUpdateTaskOwner) {
      setPermissionNotice('Permission denied: only Owners can reassign task owners.');
      return;
    }

    const result = saveTaskOwnerUpdate(taskId, nextOwnerName, user);
    setOwnerMap(result.owners);
    setPermissionNotice(result.success ? '' : result.error || '');
  };

  const handleOwnerReviewChange = (taskId, nextReviewStatus) => {
    if (!permissions.canUpdateOwnerReview) {
      setPermissionNotice(
        'Permission denied: only Owners can update Owner Review Status.'
      );
      return;
    }

    const result = saveOwnerReviewUpdate(taskId, nextReviewStatus, user);
    setOwnerReviewMap(result.reviews);
    setPermissionNotice(result.success ? '' : result.error || '');
  };

  const handleFilterChange = (key, value) => {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const handleResetFilters = () => {
    setFilters(INITIAL_FILTERS);
  };

  const hasActiveFilters =
    filters.search.trim() !== '' ||
    filters.member !== 'All' ||
    filters.batch !== 'All' ||
    filters.stage !== 'All' ||
    filters.status !== 'All' ||
    filters.sortBy !== 'excelOrder' ||
    filters.sortDir !== 'asc';

  const memberOptions = useMemo(() => {
    const names = new Set(registeredStudents.map((student) => student.name));
    const hasOwnerTasks = tasks.some(
      (task) => (ownerMap[task.id]?.owner || task.owner) === 'Owner'
    );
    if (hasOwnerTasks) {
      names.add('Owner');
    }
    return Array.from(names);
  }, [registeredStudents, tasks, ownerMap]);

  const summary = useMemo(() => {
    let notStarted = 0;
    let inProgress = 0;
    let completed = 0;

    for (const task of tasks) {
      const status = statusMap[task.id]?.status || DEFAULT_STATUS;
      if (status === 'Completed') {
        completed += 1;
      } else if (status === 'In Progress') {
        inProgress += 1;
      } else {
        notStarted += 1;
      }
    }

    const total = tasks.length;
    const completionPct =
      total > 0 ? Math.round((completed / total) * 100) : 0;

    return {
      total,
      notStarted,
      inProgress,
      completed,
      completionPct,
    };
  }, [tasks, statusMap]);

  const visibleTasks = useMemo(() => {
    const query = filters.search.trim().toLowerCase();

    const filtered = tasks.filter((task) => {
      if (query) {
        const matchesQuery =
          task.id.toLowerCase().includes(query) ||
          task.title.toLowerCase().includes(query);
        if (!matchesQuery) return false;
      }

      const effectiveOwner = ownerMap[task.id]?.owner || task.owner;
      if (!matchesAssignedMember(effectiveOwner, filters.member)) {
        return false;
      }

      if (filters.batch !== 'All' && task.batch !== filters.batch) {
        return false;
      }

      if (filters.stage !== 'All' && task.stage !== filters.stage) {
        return false;
      }

      const taskStatus = statusMap[task.id]?.status || DEFAULT_STATUS;
      if (filters.status !== 'All' && taskStatus !== filters.status) {
        return false;
      }

      return true;
    });

    const direction = filters.sortDir === 'desc' ? -1 : 1;

    return [...filtered].sort((a, b) => {
      let comparison = 0;

      if (filters.sortBy === 'startDate') {
        const dateA = parseTaskDate(a.startDate)?.getTime() ?? 0;
        const dateB = parseTaskDate(b.startDate)?.getTime() ?? 0;
        comparison = dateA - dateB;
      } else if (filters.sortBy === 'endDate') {
        const dateA = parseTaskDate(a.endDate)?.getTime() ?? 0;
        const dateB = parseTaskDate(b.endDate)?.getTime() ?? 0;
        comparison = dateA - dateB;
      } else if (filters.sortBy === 'id') {
        comparison = a.id.localeCompare(b.id, undefined, {
          numeric: true,
          sensitivity: 'base',
        });
      } else {
        comparison = a.excelRow - b.excelRow;
      }

      if (comparison === 0) {
        comparison = a.excelRow - b.excelRow;
      }

      return comparison * direction;
    });
  }, [tasks, statusMap, ownerMap, filters]);

  const roleLabel = ROLE_LABELS[permissions.role] || user.role;

  const roleBannerConfig = permissions.isStudent
    ? {
        className: 'role-info-student',
        pillClass: 'access-pill-student',
        pillText: 'Student · Assigned Task Status Updates',
        title: `Student Access (${roleLabel}):`,
        message:
          'You can update Task Statuses only for tasks assigned to you. Other tasks, task owners, and Owner Review statuses are read-only.',
      }
    : permissions.isOwner
    ? {
        className: 'role-info-owner',
        pillClass: 'access-pill-owner',
        pillText: 'Owner · Assignment & Owner Review',
        title: `Owner Access (${roleLabel}):`,
        message:
          'You can reassign task owners to registered Students and update Owner Review Status on Owner-assigned tasks only. Student task statuses are read-only.',
      }
    : {
        className: 'role-info-mentor',
        pillClass: 'access-pill-mentor',
        pillText: 'Mentor · Read-Only Access',
        title: `Mentor Access (${roleLabel} · Read-Only):`,
        message:
          'You can view all tasks, dashboard summaries, task statuses, Owner Review statuses, assigned students, and update history. Modifying statuses, owners, or task details is disabled.',
      };

  return (
    <main className="workspace-container">
      <div className={`role-info-banner ${roleBannerConfig.className}`} role="status">
        <strong>{roleBannerConfig.title}</strong> {roleBannerConfig.message}
      </div>

      {permissionNotice && (
        <div className="alert-error" role="alert">
          <span className="alert-icon" aria-hidden="true">
            !
          </span>
          <span>{permissionNotice}</span>
        </div>
      )}

      <section className="dashboard-header-card" aria-labelledby="dashboard-title">
        <div className="dashboard-header-top">
          <div>
            <p className="section-eyebrow">
              Source: {TASK_SOURCE_METADATA.fileName} ·{' '}
              {TASK_SOURCE_METADATA.sheetName}
            </p>
            <h1 id="dashboard-title" className="welcome-title">
              Project Task Dashboard
            </h1>
          </div>

          <span className={`access-pill ${roleBannerConfig.pillClass}`}>
            {roleBannerConfig.pillText}
          </span>
        </div>

        <div className="summary-cards-grid">
          <article className="summary-card">
            <span className="summary-label">Total Tasks</span>
            <strong className="summary-value">{summary.total}</strong>
          </article>

          <article className="summary-card summary-card-neutral">
            <span className="summary-label">Not Started</span>
            <strong className="summary-value">{summary.notStarted}</strong>
          </article>

          <article className="summary-card summary-card-progress">
            <span className="summary-label">In Progress</span>
            <strong className="summary-value">{summary.inProgress}</strong>
          </article>

          <article className="summary-card summary-card-completed">
            <span className="summary-label">Completed</span>
            <strong className="summary-value">{summary.completed}</strong>
          </article>

          <article className="summary-card summary-card-pct">
            <div className="summary-pct-header">
              <span className="summary-label">Overall Completion</span>
              <strong className="summary-value">{summary.completionPct}%</strong>
            </div>
            <div
              className="progress-track"
              role="progressbar"
              aria-valuenow={summary.completionPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Overall task completion percentage"
            >
              <div
                className="progress-fill"
                style={{ width: `${summary.completionPct}%` }}
              />
            </div>
          </article>
        </div>
      </section>

      <TaskFilters
        filters={filters}
        memberOptions={memberOptions}
        onFilterChange={handleFilterChange}
        onResetFilters={handleResetFilters}
        hasActiveFilters={hasActiveFilters}
        filteredCount={visibleTasks.length}
        totalCount={tasks.length}
      />

      <TaskTable
        tasks={visibleTasks}
        currentUser={user}
        allUsers={allUsers}
        statusMap={statusMap}
        ownerMap={ownerMap}
        ownerReviewMap={ownerReviewMap}
        registeredStudents={registeredStudents}
        canUpdateStatus={permissions.canUpdateTaskStatus}
        canUpdateOwner={permissions.canUpdateTaskOwner}
        canUpdateOwnerReview={permissions.canUpdateOwnerReview}
        onStatusChange={handleStatusChange}
        onOwnerChange={handleOwnerChange}
        onOwnerReviewChange={handleOwnerReviewChange}
        onResetFilters={handleResetFilters}
      />
    </main>
  );
}
