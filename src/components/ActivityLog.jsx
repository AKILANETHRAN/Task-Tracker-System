import { useMemo, useState } from 'react';
import { ROLE_LABELS } from '../data/users';

const ACTION_META = Object.freeze({
  STATUS_UPDATED: {
    label: 'Status Updated',
    className: 'activity-badge-status',
  },
  STATUS_AUTO_UPDATED: {
    label: 'Auto-Started',
    className: 'activity-badge-auto',
  },
  OWNER_REASSIGNED: {
    label: 'Owner Reassigned',
    className: 'activity-badge-owner',
  },
  REVIEW_UPDATED: {
    label: 'Owner Review',
    className: 'activity-badge-review',
  },
});

function formatLogTimestamp(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function ActivityLog({ logs, isLoading }) {
  const [selectedTaskId, setSelectedTaskId] = useState('All');

  const taskOptions = useMemo(() => {
    const unique = new Map();
    for (const log of logs) {
      if (!unique.has(log.task_id)) {
        unique.set(log.task_id, log.task_title || log.task_id);
      }
    }
    return Array.from(unique.entries());
  }, [logs]);

  const filteredLogs = useMemo(() => {
    if (selectedTaskId === 'All') return logs;
    return logs.filter((log) => log.task_id === selectedTaskId);
  }, [logs, selectedTaskId]);

  return (
    <section className="activity-card" aria-labelledby="activity-log-heading">
      <div className="activity-header">
        <div>
          <h2 id="activity-log-heading" className="card-heading">
            Activity History
          </h2>
          <p className="table-subtitle">
            Live audit trail of task status updates, owner reassignments, and
            owner reviews stored in SQLite.
          </p>
        </div>

        <div className="activity-controls">
          <label htmlFor="activity-task-filter" className="sr-only">
            Filter activity by task
          </label>
          <select
            id="activity-task-filter"
            value={selectedTaskId}
            onChange={(event) => setSelectedTaskId(event.target.value)}
            className="filter-select activity-filter-select"
          >
            <option value="All">All Tasks ({logs.length})</option>
            {taskOptions.map(([id, title]) => (
              <option key={id} value={id}>
                {id} — {title}
              </option>
            ))}
          </select>
        </div>
      </div>

      {isLoading && logs.length === 0 ? (
        <div className="empty-state">
          <p>Loading activity history...</p>
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="empty-state">
          <p>No activity recorded yet.</p>
        </div>
      ) : (
        <ul className="activity-list">
          {filteredLogs.map((log) => {
            const meta = ACTION_META[log.action] || {
              label: log.action,
              className: 'activity-badge-status',
            };
            const roleLabel =
              log.user_role === 'system'
                ? 'System'
                : ROLE_LABELS[log.user_role] || log.user_role;

            return (
              <li key={log.id} className="activity-item">
                <div className="activity-item-main">
                  <div className="activity-item-top">
                    <span className={`activity-badge ${meta.className}`}>
                      {meta.label}
                    </span>
                    <span className="task-id-code">{log.task_id}</span>
                    <span className="activity-task-title">{log.task_title}</span>
                  </div>

                  <p className="activity-change-text">
                    <strong>{log.user_name}</strong> ({roleLabel}) changed from{' '}
                    <span className="activity-value-old">
                      {log.old_value || '—'}
                    </span>{' '}
                    to{' '}
                    <span className="activity-value-new">
                      {log.new_value || '—'}
                    </span>
                  </p>
                </div>

                <time className="activity-time" dateTime={log.created_at}>
                  {formatLogTimestamp(log.created_at)}
                </time>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
