import {
  DEFAULT_OWNER_REVIEW_STATUS,
  DEFAULT_STATUS,
  OWNER_REVIEW_STATUSES,
  TASK_STATUSES,
  isOwnerAssignedTask,
  isTaskAssignedToStudent,
  isTaskOverdue,
} from '../data/tasks';

const STATUS_CLASS_MAP = Object.freeze({
  'Not Started': 'status-badge-not-started',
  'In Progress': 'status-badge-in-progress',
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

function getLatestUpdateMeta(statusRecord, reviewRecord, isOwnerTask) {
  const statusTime = statusRecord?.updatedAt
    ? new Date(statusRecord.updatedAt).getTime()
    : 0;
  const reviewTime =
    isOwnerTask && reviewRecord?.reviewedAt
      ? new Date(reviewRecord.reviewedAt).getTime()
      : 0;

  if (reviewTime > statusTime && reviewRecord?.reviewedBy) {
    return {
      user: reviewRecord.reviewedBy,
      time: formatTimestamp(reviewRecord.reviewedAt),
    };
  }

  if (statusRecord?.updatedBy) {
    return {
      user: statusRecord.updatedBy,
      time: formatTimestamp(statusRecord.updatedAt),
    };
  }

  return null;
}

export default function TaskTable({
  tasks,
  currentUser,
  allUsers,
  statusMap,
  ownerMap,
  ownerReviewMap,
  registeredStudents,
  canUpdateStatus,
  canUpdateOwner,
  canUpdateOwnerReview,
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
              ? 'Student mode: update task statuses only for tasks assigned to you. Other tasks, owners, and Owner Review statuses are read-only.'
              : canUpdateOwner
              ? 'Owner mode: reassign task owners to registered Students, and update Owner Review Status on Owner-assigned tasks only.'
              : 'Mentor mode (Read-Only): view all tasks, statuses, Owner Review statuses, assigned students, and update history. Editing is disabled.'}
          </p>
        </div>
      </div>

      {tasks.length === 0 ? (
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
                <th scope="col">Last Updated</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => {
                const statusRecord = statusMap[task.id];
                const ownerRecord = ownerMap[task.id];
                const reviewRecord = ownerReviewMap[task.id];
                const currentStatus = statusRecord?.status || DEFAULT_STATUS;
                const currentOwner = ownerRecord?.owner || task.owner;
                const ownerAssigned = isOwnerAssignedTask(
                  task,
                  ownerMap,
                  allUsers
                );
                const assignedToCurrentStudent =
                  canUpdateStatus &&
                  isTaskAssignedToStudent(task, ownerMap, currentUser);
                const currentReviewStatus =
                  reviewRecord?.reviewStatus || DEFAULT_OWNER_REVIEW_STATUS;
                const overdue = isTaskOverdue(task, currentStatus);
                const completedAtLabel = formatTimestamp(
                  statusRecord?.completedAt
                );
                const reviewedAtLabel = formatTimestamp(
                  reviewRecord?.reviewedAt
                );
                const reassignedAtLabel = formatTimestamp(
                  ownerRecord?.updatedAt
                );
                const latestMeta = getLatestUpdateMeta(
                  statusRecord,
                  reviewRecord,
                  ownerAssigned
                );
                const ownerInStudents = studentNames.includes(currentOwner);

                const rowClasses = [
                  task.milestone ? 'row-milestone' : '',
                  overdue ? 'row-overdue' : '',
                  currentStatus === 'Completed' ? 'row-completed' : '',
                ]
                  .filter(Boolean)
                  .join(' ');

                return (
                  <tr key={task.id} className={rowClasses}>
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

                      {ownerRecord?.updatedBy && (
                        <div className="owner-meta">
                          Assigned by {ownerRecord.updatedBy}
                          {reassignedAtLabel ? ` · ${reassignedAtLabel}` : ''}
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

                    <td className="cell-duration">{task.durationLabel}</td>

                    <td className="cell-stage">
                      <span className="stage-pill">{task.stage}</span>
                    </td>

                    <td className="cell-deps">{task.dependencies}</td>

                    <td className="cell-status">
                      {assignedToCurrentStudent ? (
                        <div className="status-editor">
                          <select
                            aria-label={`Status for ${task.id}`}
                            value={currentStatus}
                            onChange={(event) =>
                              onStatusChange(task.id, event.target.value)
                            }
                            className={`status-select ${
                              STATUS_CLASS_MAP[currentStatus] || ''
                            }`}
                          >
                            {TASK_STATUSES.map((statusOption) => (
                              <option key={statusOption} value={statusOption}>
                                {statusOption}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <span
                          className={`status-badge ${
                            STATUS_CLASS_MAP[currentStatus] || ''
                          }`}
                        >
                          {currentStatus}
                        </span>
                      )}

                      {currentStatus === 'Completed' &&
                        statusRecord?.completedBy && (
                          <div className="completion-meta">
                            Completed by {statusRecord.completedBy}
                            {completedAtLabel ? ` · ${completedAtLabel}` : ''}
                          </div>
                        )}

                      {ownerAssigned && (
                        <div className="owner-review-block">
                          <span className="owner-review-label">
                            Owner Review
                          </span>
                          {canUpdateOwnerReview ? (
                            <select
                              aria-label={`Owner review status for ${task.id}`}
                              value={currentReviewStatus}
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
                            reviewRecord?.reviewedBy && (
                              <div className="review-meta">
                                Reviewed by {reviewRecord.reviewedBy}
                                {reviewedAtLabel ? ` · ${reviewedAtLabel}` : ''}
                              </div>
                            )}
                        </div>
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
