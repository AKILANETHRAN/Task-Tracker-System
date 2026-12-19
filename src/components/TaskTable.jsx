import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
  OWNER_REVIEW_STATUSES,
  getTaskRowVisualState,
  isTaskAssignedToStudent,
  isTaskOverdue,
} from '../data/tasks';

const STATUS_CLASS_MAP = Object.freeze({
  Pending: 'status-badge-pending',
  'In Progress': 'status-badge-in-progress',
  Review: 'status-badge-review',
  Completed: 'status-badge-completed',
});

const REVIEW_CLASS_MAP = Object.freeze({
  'Not Yet Reviewed': 'review-badge-pending',
  Reviewed: 'review-badge-done',
});

function formatTimestamp(isoString) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getLatestUpdateMeta(task) {
  const statusTime = task.updatedAt ? new Date(task.updatedAt).getTime() : 0;
  const reviewTime =
    task.isOwnerTask && task.reviewedAt
      ? new Date(task.reviewedAt).getTime()
      : 0;

  if (reviewTime > statusTime && task.reviewedBy) {
    return {
      user: task.reviewedBy,
      time: formatTimestamp(task.reviewedAt),
    };
  }

  if (task.updatedBy) {
    return {
      user: task.updatedBy,
      time: formatTimestamp(task.updatedAt),
    };
  }

  return null;
}

export default function TaskTable({
  tasks,
  currentUser,
  registeredStudents,
  canUpdateStatus,
  canCompleteOwnerTask = false,
  canUpdateOwner,
  canUpdateOwnerReview,
  updatingTaskId,
  isLoading,
  onStatusChange,
  onOwnerChange,
  onOwnerReviewChange,
  onResetFilters,
}) {
  const studentNames = registeredStudents.map((student) => student.name);

  return (
    <section className="table-card" aria-label="Task waterfall table">
      <div className="table-card-header">
        <div>
          <h2 className="card-heading">Project Tasks</h2>
          <p className="table-subtitle">
            {canUpdateStatus
              ? 'Student mode: submit your assigned In Progress tasks for Review. Completed status and Owner Reviews are restricted to the Owner.'
              : canUpdateOwner
              ? 'Owner mode: reassign task owners to registered Students, update Owner Review on Owner-assigned tasks, and mark reviewed tasks assigned to any member (including Owner tasks) as Completed.'
              : 'Mentor mode (Read-Only): view all tasks, statuses, Owner Review statuses, assigned students, and activity history. Editing is disabled.'}
          </p>
        </div>

        <div className="row-legend" aria-label="Task row colour legend">
          <span className="legend-item">
            <span className="legend-swatch legend-overdue" aria-hidden="true" />
            Overdue
          </span>
          <span className="legend-item">
            <span className="legend-swatch legend-ongoing" aria-hidden="true" />
            Ongoing (In Progress)
          </span>
          <span className="legend-item">
            <span className="legend-swatch legend-completed" aria-hidden="true" />
            Completed
          </span>
        </div>
      </div>

      {isLoading && tasks.length === 0 ? (
        <div className="empty-state">
          <p>Loading tasks from SQLite...</p>
        </div>
      ) : tasks.length === 0 ? (
        <div className="empty-state">
          <p>No tasks match the current search or filter criteria.</p>
          <button
            type="button"
            className="btn-reset-filters"
            onClick={onResetFilters}
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="table-scroll-wrapper">
          <table className="task-table">
            <thead>
              <tr>
                <th scope="col">Task ID</th>
                <th scope="col">Task Name</th>
                <th scope="col">Assigned Member</th>
                <th scope="col">Batch</th>
                <th scope="col">Start Date</th>
                <th scope="col">End Date</th>
                <th scope="col">Duration</th>
                <th scope="col">Stage</th>
                <th scope="col">Dependencies</th>
                <th scope="col">Status</th>
                <th scope="col">Owner Review</th>
                <th scope="col">Last Updated</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const currentStatus = task.status || DEFAULT_STATUS;
                const currentOwner = task.assignedOwner || task.originalOwner;
                const ownerAssigned = Boolean(task.isOwnerTask);
                const assignedToCurrentStudent =
                  canUpdateStatus &&
                  isTaskAssignedToStudent(
                    { ...task, owner: currentOwner },
                    {},
                    currentUser
                  );
                const canStudentSubmitReview =
                  assignedToCurrentStudent && currentStatus === 'In Progress';
                const canOwnerMarkCompleted =
                  canCompleteOwnerTask && currentStatus === 'Review';
                const currentReviewStatus =
                  task.reviewStatus || DEFAULT_OWNER_REVIEW_STATUS;
                const overdue = isTaskOverdue(task, currentStatus);
                const visualState = getTaskRowVisualState(task, currentStatus);
                const completedAtLabel = formatTimestamp(task.completedAt);
                const reviewedAtLabel = formatTimestamp(task.reviewedAt);
                const latestMeta = getLatestUpdateMeta(task);
                const ownerInStudents = studentNames.includes(currentOwner);
                const isBusy = updatingTaskId === task.id;

                const rowClasses = [
                  visualState === 'completed'
                    ? 'row-completed'
                    : visualState === 'overdue'
                    ? 'row-overdue'
                    : visualState === 'ongoing'
                    ? 'row-ongoing'
                    : task.milestone
                    ? 'row-milestone'
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <tr
                    key={task.id}
                    className={rowClasses}
                    data-row-state={visualState}
                  >
                    <td className="cell-id">
                      <span className="task-id-code">{task.id}</span>
                      {task.milestone && (
                        <span className="milestone-tag">{task.milestone}</span>
                      )}
                    </td>

                    <td className="cell-title">
                      <span className="task-title-text">{task.title}</span>
                    </td>

                    <td className="cell-owner">
                      {canUpdateOwner ? (
                        <select
                          aria-label={`Assigned owner for ${task.id}`}
                          value={currentOwner}
                          disabled={isBusy}
                          onChange={(event) =>
                            onOwnerChange(task.id, event.target.value)
                          }
                          className="owner-select"
                        >
                          {!ownerInStudents && (
                            <option value={currentOwner} disabled>
                              {currentOwner} (Original)
                            </option>
                          )}
                          {registeredStudents.map((student) => (
                            <option key={student.id} value={student.name}>
                              {student.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span>{currentOwner}</span>
                      )}

                      {task.originalOwner &&
                        currentOwner !== task.originalOwner && (
                          <div className="owner-meta">
                            Original: {task.originalOwner}
                          </div>
                        )}
                    </td>

                    <td>
                      <span className="batch-pill">{task.batch}</span>
                    </td>

                    <td className="cell-date">{task.startDate}</td>

                    <td className="cell-date">
                      <div className="end-date-cell">
                        <span>{task.endDate}</span>
                        {overdue && (
                          <span className="overdue-pill">Overdue</span>
                        )}
                      </div>
                    </td>

                    <td className="cell-duration">{task.duration}</td>

                    <td className="cell-stage">
                      <span className="stage-pill">{task.stage}</span>
                    </td>

                    <td className="cell-deps">{task.dependencies}</td>

                    <td className="cell-status">
                      <div className="status-stack">
                        {canStudentSubmitReview ? (
                          <>
                            <select
                              aria-label={`Status for ${task.id}`}
                              value={currentStatus}
                              disabled={isBusy}
                              onChange={(event) => {
                                const nextValue = event.target.value;
                                if (nextValue === 'Review') {
                                  onStatusChange(task.id, 'Review');
                                }
                              }}
                              className={`status-select ${
                                STATUS_CLASS_MAP[currentStatus] || 'status-badge-in-progress'
                              }`}
                            >
                              <option value="In Progress">In Progress</option>
                              <option value="Review">Review</option>
                            </select>
                            <button
                              type="button"
                              className="status-action-btn status-action-review"
                              disabled={isBusy}
                              aria-label={`Submit ${task.id} for Review`}
                              onClick={() => onStatusChange(task.id, 'Review')}
                            >
                              {isBusy ? 'Updating...' : 'Submit for Review'}
                            </button>
                          </>
                        ) : (
                          <span
                            className={`status-badge ${
                              STATUS_CLASS_MAP[currentStatus] || 'status-badge-pending'
                            }`}
                          >
                            {currentStatus}
                          </span>
                        )}

                        {canOwnerMarkCompleted && (
                          <button
                            type="button"
                            className="status-action-btn status-action-complete"
                            disabled={isBusy}
                            aria-label={`Mark ${task.id} as Completed`}
                            onClick={() => onStatusChange(task.id, 'Completed')}
                          >
                            {isBusy ? 'Updating...' : 'Mark Completed'}
                          </button>
                        )}
                      </div>

                      {currentStatus === 'Completed' && task.completedBy && (
                        <div className="completion-meta">
                          Completed by {task.completedBy}
                          {completedAtLabel ? ` · ${completedAtLabel}` : ''}
                        </div>
                      )}
                    </td>

                    <td className="cell-owner-review">
                      {ownerAssigned ? (
                        <div className="owner-review-cell">
                          {canUpdateOwnerReview ? (
                            <select
                              aria-label={`Owner review status for ${task.id}`}
                              value={currentReviewStatus}
                              disabled={isBusy}
                              onChange={(event) =>
                                onOwnerReviewChange(task.id, event.target.value)
                              }
                              className={`review-select ${
                                REVIEW_CLASS_MAP[currentReviewStatus] || ''
                              }`}
                            >
                              {OWNER_REVIEW_STATUSES.map((reviewOption) => (
                                <option key={reviewOption} value={reviewOption}>
                                  {reviewOption}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span
                              className={`review-badge ${
                                REVIEW_CLASS_MAP[currentReviewStatus] || ''
                              }`}
                            >
                              {currentReviewStatus}
                            </span>
                          )}

                          {currentReviewStatus === 'Reviewed' &&
                            task.reviewedBy && (
                              <div className="review-meta">
                                Reviewed by {task.reviewedBy}
                                {reviewedAtLabel ? ` · ${reviewedAtLabel}` : ''}
                              </div>
                            )}
                        </div>
                      ) : (
                        <span className="muted-dash">—</span>
                      )}
                    </td>

                    <td className="cell-updated">
                      {latestMeta ? (
                        <div className="updated-meta">
                          <span className="updated-user">
                            {latestMeta.user}
                          </span>
                          {latestMeta.time && (
                            <span className="updated-time">
                              {latestMeta.time}
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="muted-dash">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
