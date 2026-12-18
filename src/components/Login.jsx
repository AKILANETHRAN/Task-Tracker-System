import { useState } from 'react';
import { ROLE_LABELS, ROLE_OPTIONS, ROLES } from '../data/users';
import { loginApi, registerApi } from '../utils/api';

const INITIAL_REGISTER_FORM = {
  fullName: '',
  phone: '',
  password: '',
  confirmPassword: '',
  role: ROLES.STUDENT,
};

export default function Login({ onLoginSuccess }) {
  const [activeTab, setActiveTab] = useState('login');

  // Login form state (phone number + password only; backend identifies role)
  const [loginPhone, setLoginPhone] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [loginFieldErrors, setLoginFieldErrors] = useState({});
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [registrationNotice, setRegistrationNotice] = useState('');

  // Register form state (Student, Owner, Mentor)
  const [registerForm, setRegisterForm] = useState(INITIAL_REGISTER_FORM);
  const [showRegisterPassword, setShowRegisterPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [registerError, setRegisterError] = useState('');
  const [registerFieldErrors, setRegisterFieldErrors] = useState({});
  const [isRegistering, setIsRegistering] = useState(false);

  const switchTab = (nextTab) => {
    setActiveTab(nextTab);
    setLoginError('');
    setLoginFieldErrors({});
    setRegisterError('');
    setRegisterFieldErrors({});
    if (nextTab === 'register') {
      setRegistrationNotice('');
    }
  };

  const handleLoginSubmit = async (event) => {
    event.preventDefault();
    setRegistrationNotice('');

    const normalizedPhone = loginPhone.trim();
    const normalizedPassword = loginPassword.trim();
    const fieldErrors = {};

    if (!normalizedPhone) {
      fieldErrors.phone = 'Please enter your registered 10-digit phone number.';
    } else if (!/^\d{10}$/.test(normalizedPhone)) {
      fieldErrors.phone = 'Phone number must be exactly 10 digits.';
    }

    if (!normalizedPassword) {
      fieldErrors.password = 'Please enter your password.';
    }

    if (Object.keys(fieldErrors).length > 0) {
      setLoginFieldErrors(fieldErrors);
      setLoginError('Please enter a valid phone number and password.');
      return;
    }

    setIsLoggingIn(true);
    setLoginError('');
    setLoginFieldErrors({});

    try {
      const response = await loginApi({
        phone: normalizedPhone,
        password: normalizedPassword,
      });
      onLoginSuccess({
        token: response.token,
        user: response.user,
      });
    } catch (error) {
      setLoginError(error.message || 'Sign in failed. Please try again.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleRegisterFieldChange = (field) => (event) => {
    const value = event.target.value;
    setRegisterForm((prev) => ({
      ...prev,
      [field]: value,
    }));
    if (registerError) setRegisterError('');
    if (registerFieldErrors[field]) {
      setRegisterFieldErrors((prev) => ({ ...prev, [field]: '' }));
    }
  };

  const handleRegisterSubmit = async (event) => {
    event.preventDefault();

    const fullName = registerForm.fullName.trim();
    const phone = registerForm.phone.trim();
    const password = registerForm.password.trim();
    const confirmPassword = registerForm.confirmPassword.trim();
    const role = registerForm.role;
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

    if (![ROLES.STUDENT, ROLES.OWNER, ROLES.MENTOR].includes(role)) {
      fieldErrors.role = 'Please select Student, Owner, or Mentor.';
    }

    if (!password) {
      fieldErrors.password = 'Password is required.';
    } else if (password.length < 4) {
      fieldErrors.password = 'Password must be at least 4 characters.';
    }

    if (!confirmPassword) {
      fieldErrors.confirmPassword = 'Please confirm your password.';
    } else if (password !== confirmPassword) {
      fieldErrors.confirmPassword = 'Passwords do not match.';
    }

    if (Object.keys(fieldErrors).length > 0) {
      setRegisterFieldErrors(fieldErrors);
      setRegisterError('Please correct the highlighted registration fields.');
      return;
    }

    setIsRegistering(true);
    setRegisterError('');
    setRegisterFieldErrors({});

    try {
      const response = await registerApi({
        name: fullName,
        phone,
        password,
        role,
      });

      const registeredUser = response.user;
      const roleLabel = ROLE_LABELS[registeredUser.role] || registeredUser.role;

      setRegisterForm(INITIAL_REGISTER_FORM);
      setShowRegisterPassword(false);
      setShowConfirmPassword(false);
      setLoginPhone(registeredUser.phone);
      setLoginPassword('');
      setLoginError('');
      setLoginFieldErrors({});
      setRegistrationNotice(
        `Account created for ${registeredUser.name} (${roleLabel}). Please sign in with your phone number and password.`
      );
      setActiveTab('login');
    } catch (error) {
      setRegisterError(error.message || 'Registration failed. Please try again.');
    } finally {
      setIsRegistering(false);
    }
  };

  return (
    <main className="login-page">
      <section className="login-card" aria-labelledby="auth-heading">
        <div className="login-header">
          <div className="brand-mark" aria-hidden="true">
            TT
          </div>
          <div>
            <p className="brand-eyebrow">Task Tracker</p>
            <h1 id="auth-heading" className="login-title">
              {activeTab === 'login'
                ? 'Sign in to your workspace'
                : 'Create a new account'}
            </h1>
          </div>
        </div>

        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            id="tab-login"
            aria-selected={activeTab === 'login'}
            className={`auth-tab ${activeTab === 'login' ? 'is-active' : ''}`}
            onClick={() => switchTab('login')}
          >
            Login
          </button>
          <button
            type="button"
            role="tab"
            id="tab-register"
            aria-selected={activeTab === 'register'}
            className={`auth-tab ${activeTab === 'register' ? 'is-active' : ''}`}
            onClick={() => switchTab('register')}
          >
            Register
          </button>
        </div>

        {activeTab === 'login' ? (
          <div role="tabpanel" aria-labelledby="tab-login">
            <p className="login-subtitle">
              Sign in with your registered 10-digit phone number and password.
              Your role is identified automatically.
            </p>

            {registrationNotice && (
              <div className="alert-success" role="status">
                <span>{registrationNotice}</span>
              </div>
            )}

            {loginError && (
              <div className="alert-error" role="alert">
                <span className="alert-icon" aria-hidden="true">
                  !
                </span>
                <span>{loginError}</span>
              </div>
            )}

            <form className="login-form" onSubmit={handleLoginSubmit} noValidate>
              <div className="form-group">
                <label htmlFor="login-phone" className="form-label">
                  Phone Number
                </label>
                <input
                  id="login-phone"
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="username"
                  placeholder="10-digit phone number"
                  value={loginPhone}
                  onChange={(event) => {
                    setLoginPhone(event.target.value);
                    if (loginError) setLoginError('');
                    if (loginFieldErrors.phone) {
                      setLoginFieldErrors((prev) => ({ ...prev, phone: '' }));
                    }
                  }}
                  className={`form-input ${
                    loginFieldErrors.phone ? 'has-error' : ''
                  }`}
                  aria-invalid={Boolean(loginFieldErrors.phone)}
                  aria-describedby={
                    loginFieldErrors.phone ? 'login-phone-error' : undefined
                  }
                />
                {loginFieldErrors.phone && (
                  <p id="login-phone-error" className="field-error">
                    {loginFieldErrors.phone}
                  </p>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="login-password" className="form-label">
                  Password
                </label>
                <div className="password-wrapper">
                  <input
                    id="login-password"
                    name="password"
                    type={showLoginPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={loginPassword}
                    onChange={(event) => {
                      setLoginPassword(event.target.value);
                      if (loginError) setLoginError('');
                      if (loginFieldErrors.password) {
                        setLoginFieldErrors((prev) => ({
                          ...prev,
                          password: '',
                        }));
                      }
                    }}
                    className={`form-input password-input ${
                      loginFieldErrors.password ? 'has-error' : ''
                    }`}
                    aria-invalid={Boolean(loginFieldErrors.password)}
                    aria-describedby={
                      loginFieldErrors.password
                        ? 'login-password-error'
                        : undefined
                    }
                  />
                  <button
                    type="button"
                    className="toggle-password-btn"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    aria-label={
                      showLoginPassword ? 'Hide password' : 'Show password'
                    }
                  >
                    {showLoginPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {loginFieldErrors.password && (
                  <p id="login-password-error" className="field-error">
                    {loginFieldErrors.password}
                  </p>
                )}
              </div>

              <button
                type="submit"
                className="btn-primary login-submit-btn"
                disabled={isLoggingIn}
              >
                {isLoggingIn ? 'Signing In...' : 'Sign In'}
              </button>
            </form>
          </div>
        ) : (
          <div role="tabpanel" aria-labelledby="tab-register">
            <p className="login-subtitle">
              Create your Student, Owner, or Mentor account using your 10-digit
              phone number.
            </p>

            {registerError && (
              <div className="alert-error" role="alert">
                <span className="alert-icon" aria-hidden="true">
                  !
                </span>
                <span>{registerError}</span>
              </div>
            )}

            <form
              className="login-form"
              onSubmit={handleRegisterSubmit}
              noValidate
            >
              <div className="form-group">
                <label htmlFor="register-name" className="form-label">
                  Full Name
                </label>
                <input
                  id="register-name"
                  name="fullName"
                  type="text"
                  autoComplete="name"
                  placeholder="Enter your full name"
                  value={registerForm.fullName}
                  onChange={handleRegisterFieldChange('fullName')}
                  className={`form-input ${
                    registerFieldErrors.fullName ? 'has-error' : ''
                  }`}
                  aria-invalid={Boolean(registerFieldErrors.fullName)}
                  aria-describedby={
                    registerFieldErrors.fullName
                      ? 'register-name-error'
                      : undefined
                  }
                />
                {registerFieldErrors.fullName && (
                  <p id="register-name-error" className="field-error">
                    {registerFieldErrors.fullName}
                  </p>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="register-phone" className="form-label">
                  Phone Number (10 digits)
                </label>
                <input
                  id="register-phone"
                  name="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  placeholder="e.g. 9876543210"
                  value={registerForm.phone}
                  onChange={handleRegisterFieldChange('phone')}
                  className={`form-input ${
                    registerFieldErrors.phone ? 'has-error' : ''
                  }`}
                  aria-invalid={Boolean(registerFieldErrors.phone)}
                  aria-describedby={
                    registerFieldErrors.phone
                      ? 'register-phone-error'
                      : undefined
                  }
                />
                {registerFieldErrors.phone && (
                  <p id="register-phone-error" className="field-error">
                    {registerFieldErrors.phone}
                  </p>
                )}
              </div>

              <div className="form-group">
                <span className="form-label">Select Role</span>
                <div
                  className="role-selector-grid role-selector-three"
                  role="radiogroup"
                  aria-label="Registration role"
                >
                  {ROLE_OPTIONS.map((option) => (
                    <label
                      key={option.value}
                      className={`role-option-card ${
                        registerForm.role === option.value ? 'is-selected' : ''
                      } ${registerFieldErrors.role ? 'has-error' : ''}`}
                    >
                      <input
                        type="radio"
                        name="role"
                        value={option.value}
                        checked={registerForm.role === option.value}
                        onChange={handleRegisterFieldChange('role')}
                      />
                      <div>
                        <span className="role-option-title">
                          {option.label}
                        </span>
                        <span className="role-option-desc">
                          {option.description}
                        </span>
                      </div>
                    </label>
                  ))}
                </div>
                {registerFieldErrors.role && (
                  <p className="field-error">{registerFieldErrors.role}</p>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="register-password" className="form-label">
                  Password
                </label>
                <div className="password-wrapper">
                  <input
                    id="register-password"
                    name="password"
                    type={showRegisterPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="At least 4 characters"
                    value={registerForm.password}
                    onChange={handleRegisterFieldChange('password')}
                    className={`form-input password-input ${
                      registerFieldErrors.password ? 'has-error' : ''
                    }`}
                    aria-invalid={Boolean(registerFieldErrors.password)}
                    aria-describedby={
                      registerFieldErrors.password
                        ? 'register-password-error'
                        : undefined
                    }
                  />
                  <button
                    type="button"
                    className="toggle-password-btn"
                    onClick={() => setShowRegisterPassword((prev) => !prev)}
                    aria-label={
                      showRegisterPassword ? 'Hide password' : 'Show password'
                    }
                  >
                    {showRegisterPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {registerFieldErrors.password && (
                  <p id="register-password-error" className="field-error">
                    {registerFieldErrors.password}
                  </p>
                )}
              </div>

              <div className="form-group">
                <label htmlFor="register-confirm-password" className="form-label">
                  Confirm Password
                </label>
                <div className="password-wrapper">
                  <input
                    id="register-confirm-password"
                    name="confirmPassword"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Re-enter your password"
                    value={registerForm.confirmPassword}
                    onChange={handleRegisterFieldChange('confirmPassword')}
                    className={`form-input password-input ${
                      registerFieldErrors.confirmPassword ? 'has-error' : ''
                    }`}
                    aria-invalid={Boolean(registerFieldErrors.confirmPassword)}
                    aria-describedby={
                      registerFieldErrors.confirmPassword
                        ? 'register-confirm-error'
                        : undefined
                    }
                  />
                  <button
                    type="button"
                    className="toggle-password-btn"
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                    aria-label={
                      showConfirmPassword
                        ? 'Hide confirm password'
                        : 'Show confirm password'
                    }
                  >
                    {showConfirmPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
                {registerFieldErrors.confirmPassword && (
                  <p id="register-confirm-error" className="field-error">
                    {registerFieldErrors.confirmPassword}
                  </p>
                )}
              </div>

              <button
                type="submit"
                className="btn-primary login-submit-btn"
                disabled={isRegistering}
              >
                {isRegistering ? 'Creating Account...' : 'Create Account'}
              </button>
            </form>
          </div>
        )}

        <footer className="login-footer">
          <p>
            {activeTab === 'login'
              ? 'New user? Switch to Register to create an account.'
              : 'Already registered? Switch to Login to sign in.'}
          </p>
        </footer>
      </section>
    </main>
  );
}
