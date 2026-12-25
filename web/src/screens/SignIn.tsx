import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthContext';

export function SignIn() {
  const { state, signIn, completeNewPassword, verifyMfaSetup, verifyMfaCode } =
    useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const fail = (e: unknown) =>
    setError(e instanceof Error ? e.message : 'Something went wrong');

  const onCredentials = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const onNewPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (state.status !== 'newPassword') return;
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await completeNewPassword(state.user, newPassword);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  const onMfaCode = async (e: FormEvent) => {
    e.preventDefault();
    if (state.status !== 'mfaCode' && state.status !== 'mfaSetup') return;
    setBusy(true);
    setError('');
    try {
      if (state.status === 'mfaSetup') {
        await verifyMfaSetup(state.user, code);
      } else {
        await verifyMfaCode(state.user, code);
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  };

  if (state.status === 'newPassword') {
    return (
      <div className="signin">
        <form className="card" onSubmit={onNewPassword}>
          <h1>Choose a password</h1>
          <p className="muted">
            This is a new account — set the password you'll use from now on.
          </p>
          <div className="field">
            <label htmlFor="new-password">New password</label>
            <input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
            />
          </div>
          <div className="field">
            <label htmlFor="confirm-password">Confirm password</label>
            <input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={8}
            />
          </div>
          {error && <p className="error">{error}</p>}
          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Continue'}
          </button>
        </form>
      </div>
    );
  }

  if (state.status === 'mfaSetup') {
    return (
      <div className="signin">
        <form className="card" onSubmit={onMfaCode}>
          <h1>Set up two-factor</h1>
          <p className="muted">
            Add this key to your authenticator app, then enter the 6-digit code
            it shows.
          </p>
          <div className="secret-box">{state.secret}</div>
          <div className="field">
            <label htmlFor="mfa-code">Authentication code</label>
            <input
              id="mfa-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
          </div>
          {error && <p className="error">{error}</p>}
          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Verifying…' : 'Verify'}
          </button>
        </form>
      </div>
    );
  }

  if (state.status === 'mfaCode') {
    return (
      <div className="signin">
        <form className="card" onSubmit={onMfaCode}>
          <h1>Two-factor code</h1>
          <p className="muted">Enter the 6-digit code from your app.</p>
          <div className="field">
            <label htmlFor="mfa-code">Authentication code</label>
            <input
              id="mfa-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
            />
          </div>
          {error && <p className="error">{error}</p>}
          <button className="btn" type="submit" disabled={busy}>
            {busy ? 'Verifying…' : 'Sign in'}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="signin">
      <form className="card" onSubmit={onCredentials}>
        <h1>Grounded Money</h1>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && <p className="error">{error}</p>}
        <button className="btn" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
    </div>
  );
}
