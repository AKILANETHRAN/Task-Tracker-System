import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_STATUS,
  TASK_SOURCE_METADATA,
  isTaskOverdue,
  matchesAssignedMember,
  parseTaskDate,
} from '../data/tasks';
import { ROLE_LABELS } from '../data/users';
import {
  fetchActivityLogsApi,
  fetchTasksApi,
  updateTaskOwnerApi,
  updateTaskReviewApi,
  updateTaskStatusApi,
} from '../utils/api';
import ActivityLog from './ActivityLog';
import TaskFilters from './TaskFilters';
import TaskTable from './TaskTable';

const POLL_INTERVAL_MS = 10000;

const INITIAL_FILTERS = {
  search: '',
  member: 'All',
  batch: 'All',
  stage: 'All',
  status: 'All',
  sortBy: 'excelOrder',
  sortDir: 'asc',
};

export default function Dashboard({
  user,
  token,
  permissions,
  onAuthExpired,
}) {
  const [tasks, setTasks] = useState([]);
  const [registeredStudents, setRegisteredStudents] = useState([]);
  const [activityLogs, setActivityLogs] = useState([]);
  const [unusualStatuses, setUnusualStatuses] = useState([]);
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [updatingTaskId, setUpdatingTaskId] = useState(null);
  const [apiError, setApiError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);

  const handleApiFailure = useCallback(
    (error, fallbackMessage) => {
      if (error?.status === 401) {
        onAuthExpired();
        return;
      }
      setApiError(error?.message || fallbackMessage);
    },
    [onAuthExpired]
  );

  const refreshWorkspaceData = useCallback(
    async ({ silent = false } = {}) => {
      if (!token) return;

      if (!silent) {
        setIsSyncing(true);
      }

      try {
        const [tasksPayload, activityPayload] = await Promise.all([
          fetchTasksApi(token),
          fetchActivityLogsApi(token),
        ]);

        setTasks(Array.isArray(tasksPayload.tasks) ? tasksPayload.tasks : []);
        setRegisteredStudents(
          Array.isArray(tasksPayload.students) ? tasksPayload.students : []
        );
        setActivityLogs(
          Array.isArray(activityPayload.logs) ? activityPayload.logs : []
        );
        setUnusualStatuses(
          Array.isArray(tasksPayload.unusualStatuses)
            ? tasksPayload.unusualStatuses
            : []
        );
        setApiError('');
        setLastSyncedAt(new Date().toISOString());
      } catch (error) {
        handleApiFailure(
          error,
          'Unable to load latest tasks from the server.'
        );
      } finally {
        setIsLoading(false);
        setIsSyncing(false);
      }
    },
    [token, handleApiFailure]
  );

  useEffect(() => {
    refreshWorkspaceData({ silent: false });
  }, [refreshWorkspaceData]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        refreshWorkspaceData({ silent: true });
      }
    }, POLL_INTERVAL_MS);

    const handleFocus = () => {
      refreshWorkspaceData({ silent: true });
    };

    window.addEventListener('focus', handleFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleFocus);
    };
  }, [refreshWorkspaceData]);

  const applyTaskPatch = (updatedTask) => {
    if (!updatedTask) return;
    setTasks((prev) =>
      prev.map((item) => (item.id === updatedTask.id ? updatedTask : item))
    );
  };

  const handleStatusChange = async (taskId, nextStatus) => {
    const canTransition =
      permissions.canTransitionTaskToReview ||
      permissions.canCompleteOwnerTask ||
      permissions.canUpdateTaskStatus;
    if (!canTransition) {
      setApiError('Permission denied: your role cannot update task statuses.');
      return;
    }

    setUpdatingTaskId(taskId);
    setApiError('');

    try {
      const response = await updateTaskStatusApi(taskId, nextStatus, token);
      applyTaskPatch(response.task);
      await refreshWorkspaceData({ silent: true });
    } catch (error) {
      handleApiFailure(error, 'Failed to update task status.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleOwnerChange = async (taskId, nextOwnerName) => {
    if (!permissions.canUpdateTaskOwner) {
      setApiError('Permission denied: only Owners can reassign task owners.');
      return;
    }

    setUpdatingTaskId(taskId);
    setApiError('');

    try {
      const response = await updateTaskOwnerApi(taskId, nextOwnerName, token);
      applyTaskPatch(response.task);
      await refreshWorkspaceData({ silent: true });
    } catch (error) {
      handleApiFailure(error, 'Failed to reassign task owner.');
    } finally {
      setUpdatingTaskId(null);
    }
  };

  const handleOwnerReviewChange = async (taskId, nextReviewStatus) => {
    if (!permissions.canUpdateOwnerReview) {
      setApiError(
        'Permission denied: only Owners can update Owner Review Status.'
      );
      return;
    }

    setUpdatingTaskId(taskId);
    setApiError('');

    try {
      const response = await updateTaskReviewApi(taskId, nextReviewStatus, token);
      applyTaskPatch(response.task);
      await refreshWorkspaceData({ silent: true });
    } catch (error) {
      handleApiFailure(error, 'Failed to update Owner Review Status.');
    } finally {
      setUpdatingTaskId(null);
    }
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
      (task) => (task.assignedOwner || task.originalOwner) === 'Owner'
    );
    if (hasOwnerTasks) {
      names.add('Owner');
    }
    return Array.from(names);
  }, [registeredStudents, tasks]);

  // Global summary counts always reflect all database tasks (independent of table filters).
  const summary = useMemo(() => {
    let pending = 0;
    let inProgress = 0;
    let review = 0;
    let completed = 0;
    let overdue = 0;

    for (const task of tasks) {
      const status = task.status || DEFAULT_STATUS;
      if (status === 'Pending') {
        pending += 1;
      } else if (status === 'In Progress') {
        inProgress += 1;
      } else if (status === 'Review') {
        review += 1;
      } else if (status === 'Completed') {
        completed += 1;
      }

      if (isTaskOverdue(task, status)) {
        overdue += 1;
      }
    }

    const total = tasks.length;
    const completionPct =
      total > 0 ? Math.round((completed / total) * 100) : 0;

    return {
      total,
      pending,
      inProgress,
      review,
      completed,
      overdue,
      completionPct,
    };
  }, [tasks]);

  const visibleTasks = useMemo(() => {
    const query = filters.search.trim().toLowerCase();

    const filtered = tasks.filter((task) => {
      if (query) {
        const matchesQuery =
          task.id.toLowerCase().includes(query) ||
          task.title.toLowerCase().includes(query);
        if (!matchesQuery) return false;
      }

      const effectiveOwner = task.assignedOwner || task.originalOwner;
      if (!matchesAssignedMember(effectiveOwner, filters.member)) {
        return false;
      }

      if (filters.batch !== 'All' && task.batch !== filters.batch) {
        return false;
      }

      if (filters.stage !== 'All' && task.stage !== filters.stage) {
        return false;
      }

      const taskStatus = task.status || DEFAULT_STATUS;
      if (filters.status === 'Overdue') {
        if (!isTaskOverdue(task, taskStatus)) {
          return false;
        }
      } else if (filters.status !== 'All' && taskStatus !== filters.status) {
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
  }, [tasks, filters]);

  const roleLabel = ROLE_LABELS[permissions.role] || user.role;

  const roleBannerConfig = permissions.isStudent
    ? {
        className: 'role-info-student',
        pillClass: 'access-pill-student',
        pillText: 'Student · Submit In Progress to Review',
        title: `Student Access (${roleLabel}):`,
        message:
          'You can move your assigned In Progress tasks to Review. Pending → In Progress happens automatically at midnight IST, and only the Owner can mark Review tasks as Completed.',
      }
    : permissions.isOwner
    ? {
        className: 'role-info-owner',
        pillClass: 'access-pill-owner',
        pillText: 'Owner · Reassign, Review & Complete',
        title: `Owner Access (${roleLabel}):`,
        message:
          'You can reassign task owners to registered Students, update Owner Review Status on Owner-assigned tasks, and mark any task in Review as Completed. Pending and In Progress tasks cannot be completed directly.',
      }
    : {
        className: 'role-info-mentor',
        pillClass: 'access-pill-mentor',
        pillText: 'Mentor · Read-Only Access',
        title: `Mentor Access (${roleLabel} · Read-Only):`,
        message:
          'You can view all tasks, dashboard summaries, task statuses, Owner Review statuses, assigned students, and activity history. Modifying statuses, owners, or task details is disabled.',
      };

  const formattedSyncTime = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : null;

  return (
    <main className="workspace-container">
      <div className={`role-info-banner ${roleBannerConfig.className}`} role="status">
        <strong>{roleBannerConfig.title}</strong> {roleBannerConfig.message}
      </div>

      {apiError && (
        <div className="alert-error sync-alert" role="alert">
          <span className="alert-icon" aria-hidden="true">
            !
          </span>
          <span className="sync-alert-text">{apiError}</span>
          <button
            type="button"
            className="btn-reset-filters"
            onClick={() => refreshWorkspaceData({ silent: false })}
          >
            Retry
          </button>
        </div>
      )}

      {unusualStatuses.length > 0 && (
        <div className="alert-warning sync-alert" role="status">
          <strong>Unusual status preserved:</strong>{' '}
          {unusualStatuses
            .map((item) => `${item.task_id} (${item.status})`)
            .join(', ')}
        </div>
      )}

      <section className="dashboard-header-card" aria-labelledby="dashboard-title">
        <div className="dashboard-header-top">
          <div>
            <p className="section-eyebrow">
              Source: SQLite · {TASK_SOURCE_METADATA.fileName} (
              {TASK_SOURCE_METADATA.sheetName})
            </p>
            <h1 id="dashboard-title" className="welcome-title">
              Project Task Dashboard
            </h1>
          </div>

          <div className="dashboard-header-actions">
            <span className="sync-indicator">
              {isSyncing
                ? 'Syncing...'
                : formattedSyncTime
                ? `Synced ${formattedSyncTime}`
                : 'Connecting...'}
            </span>
            <button
              type="button"
              className="btn-reset-filters"
              onClick={() => refreshWorkspaceData({ silent: false })}
              disabled={isSyncing}
            >
              Refresh
            </button>
            <span className={`access-pill ${roleBannerConfig.pillClass}`}>
              {roleBannerConfig.pillText}
            </span>
          </div>
        </div>

        <p className="summary-scope-note">
          Global totals across all <strong>{summary.total}</strong> database tasks
          (independent of table filters below). Overdue is counted separately from
          workflow statuses; Completed tasks are never overdue.
        </p>

        <div className="summary-cards-grid">
          <article className="summary-card">
            <span className="summary-label">Total Tasks</span>
            <strong className="summary-value">{summary.total}</strong>
          </article>

          <article className="summary-card summary-card-pending">
            <span className="summary-label">Pending</span>
            <strong className="summary-value">{summary.pending}</strong>
          </article>

          <article className="summary-card summary-card-progress">
            <span className="summary-label">In Progress</span>
            <strong className="summary-value">{summary.inProgress}</strong>
          </article>

          <article className="summary-card summary-card-review">
            <span className="summary-label">Review</span>
            <strong className="summary-value">{summary.review}</strong>
          </article>

          <article className="summary-card summary-card-completed">
            <span className="summary-label">Completed</span>
            <strong className="summary-value">{summary.completed}</strong>
          </article>

          <article className="summary-card summary-card-overdue">
            <div className="summary-card-label-row">
              <svg
                className="summary-overdue-icon"
                viewBox="0 0 24 24"
                width="16"
                height="16"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 2" />
              </svg>
              <span className="summary-label">Overdue</span>
            </div>
            <strong className="summary-value">{summary.overdue}</strong>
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
        registeredStudents={registeredStudents}
        canUpdateStatus={permissions.canUpdateTaskStatus}
        canCompleteOwnerTask={Boolean(permissions.canCompleteOwnerTask)}
        canUpdateOwner={permissions.canUpdateTaskOwner}
        canUpdateOwnerReview={permissions.canUpdateOwnerReview}
        updatingTaskId={updatingTaskId}
        isLoading={isLoading}
        onStatusChange={handleStatusChange}
        onOwnerChange={handleOwnerChange}
        onOwnerReviewChange={handleOwnerReviewChange}
        onResetFilters={handleResetFilters}
      />

      <ActivityLog logs={activityLogs} isLoading={isLoading} />
    </main>
  );
}
