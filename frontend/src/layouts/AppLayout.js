import { Link, Outlet } from 'react-router-dom';

export function AppLayout() {
  return (
    <div className="min-h-screen">
      <header className="border-b border-canopy-100/80 bg-white/50 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <Link to="/" className="font-display text-xl font-semibold tracking-tight text-canopy-900">
            CHA-BAGAN OPS AI
          </Link>
          <nav className="flex gap-4 text-sm font-medium text-canopy-700">
            <Link to="/" className="hover:underline">
              Home
            </Link>
            <Link to="/directory" className="hover:underline">
              Directory
            </Link>
            <Link to="/health" className="hover:underline">
              Health
            </Link>
            <Link to="/login" className="hover:underline">
              Sign in
            </Link>
          </nav>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-10">
        <Outlet />
      </main>
    </div>
  );
}
