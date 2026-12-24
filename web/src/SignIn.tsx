import { useState, type FormEvent } from 'react';
import { SignInError, resetPassword, signIn, type EnterCode } from './auth';

interface Props {
  /** True if a sign-in on Cognito's pages didn't work. */
  failed?: boolean;
  onDone: () => void;
}

/** Email and password, then the code from the authenticator app. */
export function SignIn({ failed = false, onDone }: Props) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [trust, setTrust] = useState(false);
  const [code, setCode] = useState('');
  const [enterCode, setEnterCode] = useState<EnterCode>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(failed ? "Sign-in didn't work. Try again." : '');

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (enterCode) {
        await enterCode(code.replace(/\s/g, ''));
        onDone();
        return;
      }
      const next = await signIn(email.trim(), password, trust);
      if (!next) return; // leaving for Cognito's pages
      setPassword('');
      setEnterCode(() => next);
    } catch (e) {
      setError((e as Error).message);
      setCode('');
      if (e instanceof SignInError && e.restart) setEnterCode(undefined);
    }
    setBusy(false);
  }

  return (
    <main className="sign-in">
      <h1>coo</h1>
      <form onSubmit={submit}>
        {enterCode ? (
          <label key="code">
            Code from your authenticator app
            <input
              name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} required autoFocus
              value={code} onChange={(e) => setCode(e.target.value)}
            />
          </label>
        ) : (
          <>
            <label>
              Email
              <input
                name="email" type="email" autoComplete="username" required autoFocus
                value={email} onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label>
              Password
              <input
                name="password" type="password" autoComplete="current-password" required
                value={password} onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <button type="button" className="link" onClick={() => resetPassword(trust)}>Forgot your password?</button>
            <div>
              <label className="check">
                <input
                  type="checkbox" checked={trust} aria-describedby="trust-hint"
                  onChange={(e) => setTrust(e.target.checked)}
                />
                Trust this device
              </label>
              <p id="trust-hint" className="muted">Stay signed in for 30 days. Only on your own device, with a screen lock.</p>
            </div>
          </>
        )}
        {error && <p role="alert" className="bad">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      </form>
    </main>
  );
}
