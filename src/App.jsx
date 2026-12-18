import { useEffect, useState } from 'react';
import Dashboard from './components/Dashboard';
import Login from './components/Login';
import Navbar from './components/Navbar';
import { getUserPermissions } from './data/users';
import {
  clearAuthSession,
  loadAuthSession,
  loadUsers,
  saveAuthSession,
} from './utils/localStorage';
import './App.css';

export default function App() {
  const [session, setSession] = useState(() => {
    loadUsers();
    return loadAuthSession();
  });

  useEffect(() => {
    const handleStorageChange = () => {
      loadUsers();
      setSession(loadAuthSession());
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const handleLoginSuccess = (user) => {
    saveAuthSession(user);
    setSession({
      user,
      loggedInAt: new Date().toISOString(),
    });
  };

  const handleLogout = () => {
    clearAuthSession();
    setSession(null);
  };

  if (!session?.user) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  const permissions = getUserPermissions(session.user);
  if (!permissions.canAccessDashboard) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  return (
    <div className="app-shell">
      <Navbar
        user={session.user}
        permissions={permissions}
        onLogout={handleLogout}
      />
      <Dashboard user={session.user} permissions={permissions} />
    </div>
  );
}
