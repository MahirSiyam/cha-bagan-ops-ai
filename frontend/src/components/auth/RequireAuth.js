import { Link } from 'react-router-dom';
import { useAuthSession } from '../../hooks/useAuthSession.js';
import { StatePanel } from '../ui/StatePanel.js';

/**
 * @param {{ children: import('react').ReactNode }} props
 */
export function RequireAuth({ children }) {
  const auth = useAuthSession();

  if (!auth.ready) {
    return <StatePanel variant="loading" title="Checking session" />;
  }

  if (!auth.configured) {
    return (
      <StatePanel
        variant="degraded"
        title="Authentication not configured"
        message="Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY. Operational APIs require a signed-in operator."
      />
    );
  }

  if (!auth.session) {
    return (
      <StatePanel
        variant="empty"
        title="Sign in required"
        message="Operator authentication is required to load incident command data."
        action={
          <Link className="ops-btn-primary" to="/login">
            Sign in
          </Link>
        }
      />
    );
  }

  return children;
}
