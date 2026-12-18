import { useCallback, useEffect, useState } from 'react';
import Dashboard from './components/Dashboard';
import Login from './components/Login';
import Navbar from './components/Navbar';
import { getUserPermissions } from './data/users';
import { getMeApi } from './utils/api';
import {
  STORAGE_KEYS,
  backupLegacyLocalStorage,
  clearAuthSession,
  clearAuthToken,
  loadAuthToken,
  saveAuthToken,
} from './utils/localStorage';
import './App.css';

export default function App() {
  const [token, setToken] = useState(() => {
    backupLegacyLocalStorage();
    return loadAuthToken();
  });
  const [user, setUser] = useState(null);
  const [isRestoring, setIsRestoring] = useState(() => Boolean(loadAuthToken()));
  const [sessionError, setSessionError] = useState('');

  const restoreSession = useCallback(async (activeToken) => {
    if (!activeToken) {
      setUser(null);
      setIsRestoring(false);
      setSessionError('');
      return;
    }

    setIsRestoring(true);
    setSessionError('');

    try {
      const response = await getMeApi(activeToken);
      setUser(response.user);
    } catch (error) {
      if (error.status === 401) {
        clearAuthToken();
        setToken(null);
        setUser(null);
      } else {
        setSessionError(
          error.message || 'Unable to verify session with the backend server.'
        );
      }
    } finally {
      setIsRestoring(false);
    }
  }, []);

  useEffect(() => {
    restoreSession(token);
  }, [token, restoreSession]);

  useEffect(() => {
    const handleStorageChange = (event) => {
      if (event.key === STORAGE_KEYS.AUTH_TOKEN) {
        const nextToken = loadAuthToken();
        setToken(nextToken);
        if (!nextToken) {
          setUser(null);
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const handleLoginSuccess = ({ token: nextToken, user: authenticatedUser }) => {
    saveAuthToken(nextToken);
    setToken(nextToken);
    setUser(authenticatedUser);
    setSessionError('');
    setIsRestoring(false);
  };

  const handleLogout = useCallback(() => {
    clearAuthToken();
    clearAuthSession();
    setToken(null);
    setUser(null);
    setSessionError('');
  }, []);

  if (isRestoring) {
    return (
      <main className="login-page">
        <section className="login-card session-status-card">
          <h1 className="login-title">Restoring your session...</h1>
          <p className="login-subtitle">
            Verifying your account with the Task Tracker server.
          </p>
        </section>
      </main>
    );
  }

  if (token && !user && sessionError) {
    return (
      <main className="login-page">
        <section className="login-card session-status-card">
          <h1 className="login-title">Server Connection Issue</h1>
          <div className="alert-error" role="alert">
            <span className="alert-icon" aria-hidden="true">
              !
            </span>
            <span>{sessionError}</span>
          </div>
          <div className="session-recovery-actions">
            <button
              type="button"
              className="btn-primary"
              onClick={() => restoreSession(token)}
            >
              Retry Connection
            </button>
            <button
              type="button"
              className="btn-logout"
              onClick={handleLogout}
            >
              Sign Out
            </button>
          </div>
        </section>
      </main>
    );
  }

  if (!token || !user) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  const permissions = getUserPermissions(user);
  if (!permissions.canAccessDashboard) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div className="app-shell">
      <Navbar
        user={user}
        permissions={permissions}
        onLogout={handleLogout}
      />
      <Dashboard
        user={user}
        token={token}
        permissions={permissions}
        onAuthExpired={handleLogout}
      />
    </div>
  );
}
