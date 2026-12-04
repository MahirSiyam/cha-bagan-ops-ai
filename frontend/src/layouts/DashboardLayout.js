import { useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { Menu, X, LogOut } from 'lucide-react';
import { navSections } from '../lib/nav.js';
import { useOperator } from '../hooks/useOperator.js';

export function DashboardLayout() {
  const [open, setOpen] = useState(false);
  const { auth, operator, email, signedIn } = useOperator();
  const sections = navSections();

  return (
    <div className="min-h-screen bg-ops-bg lg:grid lg:grid-cols-[16.5rem_1fr]">
      <div
        className={`fixed inset-0 z-40 bg-slate-900/40 lg:hidden ${open ? '' : 'hidden'}`}
        onClick={() => setOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-66 max-w-[85vw] flex-col bg-ops-sidebar text-slate-200 transition-transform lg:static lg:max-w-none lg:translate-x-0 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        style={{ width: '16.5rem' }}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
          <Link to="/" className="min-w-0" onClick={() => setOpen(false)}>
            <p className="truncate text-sm font-semibold tracking-wide text-white">
              CHA-BAGAN OPS AI
            </p>
            <p className="text-[11px] text-slate-400">Incident command</p>
          </Link>
          <button
            type="button"
            className="rounded p-1 text-slate-300 hover:bg-white/10 lg:hidden"
            onClick={() => setOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-3" aria-label="Primary">
          {sections.map(({ section, items }) => (
            <div key={section} className="mb-4">
              <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">
                {section}
              </p>
              <ul className="space-y-0.5">
                {items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.to}>
                      <NavLink
                        to={item.to}
                        end={item.to === '/'}
                        onClick={() => setOpen(false)}
                        className={({ isActive }) =>
                          `flex items-center gap-2 rounded px-2 py-2 text-sm ${
                            isActive
                              ? 'bg-teal-900/60 text-white'
                              : 'text-slate-300 hover:bg-white/5 hover:text-white'
                          }`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0 opacity-80" aria-hidden />
                        <span>{item.label}</span>
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 px-3 py-3 text-xs text-slate-400">
          {signedIn ? (
            <div className="space-y-2">
              <div>
                <p className="truncate font-medium text-slate-200">
                  {operator?.displayName ?? email ?? 'Operator'}
                </p>
                <p className="truncate">{operator?.role ?? '…'}</p>
              </div>
              <button
                type="button"
                className="inline-flex items-center gap-1 text-slate-300 hover:text-white"
                onClick={() => auth.signOut()}
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          ) : (
            <Link to="/login" className="text-teal-300 hover:text-teal-200">
              Sign in
            </Link>
          )}
        </div>
      </aside>

      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur lg:px-6">
          <button
            type="button"
            className="rounded border border-slate-200 p-1.5 text-slate-700 lg:hidden"
            onClick={() => setOpen(true)}
            aria-label="Open navigation"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-800">
              Evidence-based agentic incident investigation
            </p>
          </div>
        </header>

        <main className="px-4 py-5 lg:px-6 lg:py-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
