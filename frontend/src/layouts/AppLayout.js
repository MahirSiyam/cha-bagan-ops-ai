import { Link, Outlet } from 'react-router-dom';

/** Lightweight public shell (unused by primary dashboard routes). */
export function AppLayout() {
  return (
    <div className="min-h-screen">
      <header className="px-4 pt-4 sm:px-6">
        <div className="mx-auto flex max-w-5xl items-center justify-between rounded-[1.5rem] bg-white/80 px-5 py-3 shadow-panel backdrop-blur">
          <Link to="/" className="text-lg font-extrabold tracking-tight text-ops-ink">
            CHA-BAGAN OPS AI
          </Link>
          <nav className="flex gap-3 text-sm font-semibold text-slate-600">
            <Link to="/" className="hover:text-ops-ink">
              Home
            </Link>
            <Link to="/login" className="ops-btn-primary px-3 py-1.5 text-xs">
              Sign in
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
