import { ROLE_LABELS, ROLES } from '../data/users';

const ROLE_BADGE_CLASS = Object.freeze({
  [ROLES.STUDENT]: 'role-badge-student',
  [ROLES.OWNER]: 'role-badge-owner',
  [ROLES.MENTOR]: 'role-badge-mentor',
});

export default function Navbar({ user, permissions, onLogout }) {
  const roleLabel =
    ROLE_LABELS[permissions.role] || ROLE_LABELS[user.role] || user.role;
  const badgeClass = ROLE_BADGE_CLASS[permissions.role] || 'role-badge-student';

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <div className="navbar-brand">
          <span className="brand-mark brand-mark-sm" aria-hidden="true">
            TT
          </span>
          <div>
            <span className="navbar-title">Task Tracker</span>
            <span className="navbar-phase">10-Day Waterfall Dashboard</span>
          </div>
        </div>

        <div className="navbar-user-area">
          <div className="user-summary">
            <span className="user-name">{user.name}</span>
            <span className={`role-badge ${badgeClass}`}>
              {roleLabel}
              {permissions.isReadOnly ? ' · Read-Only' : ''}
            </span>
          </div>

          <button type="button" className="btn-logout" onClick={onLogout}>
            Logout
          </button>
        </div>
      </div>
    </header>
  );
}
