import { useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuthSession } from '../../hooks/useAuthSession.js';
import { PageHeader } from '../../components/ui/PageHeader.js';
import { Panel } from '../../components/ui/Panel.js';
import { StatePanel } from '../../components/ui/StatePanel.js';

export function LoginPage() {
  const auth = useAuthSession();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(/** @type {string | null} */ (null));
  const [info, setInfo] = useState(/** @type {string | null} */ (null));
  const [pending, setPending] = useState(/** @type {null | 'signIn' | 'signUp'} */ (null));

  const redirectTo =
    typeof location.state?.from === 'string' ? location.state.from : '/';

  if (auth.ready && auth.session) {
    return <Navigate to={redirectTo} replace />;
  }

  /**
   * @param {'signIn' | 'signUp'} mode
   */
  async function submit(mode) {
    setPending(mode);
    setError(null);
    setInfo(null);
    try {
      if (mode === 'signIn') {
        await auth.signIn(email, password);
        return;
      }
      const result = await auth.signUp(email, password);
      if (result.needsEmailConfirmation) {
        setInfo('Account created. Check your email to confirm, then sign in.');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : mode === 'signUp'
            ? 'Sign-up failed'
            : 'Sign-in failed',
      );
    } finally {
      setPending(null);
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-3xl bg-ops-sidebar text-lg font-extrabold text-[#c6f13a] shadow-rail">
          CB
        </div>
        <PageHeader
          title="Operator sign-in"
          description="Supabase Auth only. Operational data is loaded from Express APIs after authentication."
        />
      </div>

      {!auth.configured ? (
        <StatePanel
          variant="degraded"
          title="Supabase not configured"
          message="Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in frontend/.env."
        />
      ) : (
        <Panel>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit('signIn');
            }}
          >
            <label className="block text-sm">
              <span className="ops-label">Email</span>
              <input
                className="ops-input mt-1"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </label>
            <label className="block text-sm">
              <span className="ops-label">Password</span>
              <input
                className="ops-input mt-1"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
              />
            </label>
            {error ? <p className="text-sm text-red-700">{error}</p> : null}
            {info ? <p className="text-sm text-emerald-700">{info}</p> : null}
            <button
              type="submit"
              disabled={Boolean(pending)}
              className="ops-btn-primary w-full"
            >
              {pending === 'signIn' ? 'Signing in…' : 'Sign in'}
            </button>
            <button
              type="button"
              disabled={Boolean(pending) || !email || password.length < 6}
              className="ops-btn w-full"
              onClick={() => void submit('signUp')}
            >
              {pending === 'signUp' ? 'Creating account…' : 'Sign up'}
            </button>
          </form>
        </Panel>
      )}
    </div>
  );
}
