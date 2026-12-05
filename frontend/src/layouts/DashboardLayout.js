import { useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { CircleHelp, LogOut, Menu, X } from 'lucide-react';
import { mobilePrimaryItems, NAV_ITEMS, navSections } from '../lib/nav.js';
import { useOperator } from '../hooks/useOperator.js';

function greetingForHour(date = new Date()) {
  const h = date.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function DashboardLayout() {
  const [open, setOpen] = useState(false);
  const { auth, operator, email, signedIn } = useOperator();
  const sections = navSections();
  const location = useLocation();
  const primaryMobile = mobilePrimaryItems();

  const displayName = operator?.displayName ?? email?.split('@')[0] ?? 'Operator';
  const greeting = useMemo(() => greetingForHour(), []);
  const isLogin = location.pathname === '/login';

  return (
    <div className="min-h-screen lg:pl-[5.25rem]">
      {/* Desktop icon rail */}
      <aside
        className="fixed inset-y-3 left-3 z-40 hidden w-[4.25rem] flex-col items-center rounded-[1.75rem] bg-ops-sidebar py-4 shadow-rail lg:flex"
        aria-label="Primary"
      >
        <Link
          to="/"
          className="mb-4 flex h-11 w-11 items-center justify-center rounded-2xl bg-white/10 text-sm font-extrabold tracking-tight text-[#c6f13a]"
          title="CHA-BAGAN OPS AI"
        >
          CB
        </Link>

        <nav className="flex flex-1 flex-col items-center gap-1.5 overflow-y-auto px-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                title={item.label}
                className={({ isActive }) =>
                  `ops-rail-link ${isActive ? 'ops-rail-link-active' : ''}`
                }
              >
                <Icon className="h-5 w-5" aria-hidden />
                <span className="sr-only">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="mt-2 flex flex-col items-center gap-1.5 border-t border-white/10 pt-3">
          <Link to="/health" title="Platform Health" className="ops-rail-link">
            <CircleHelp className="h-5 w-5" />
          </Link>
          {signedIn ? (
            <button
              type="button"
              title="Sign out"
              className="ops-rail-link"
              onClick={() => auth.signOut()}
            >
              <LogOut className="h-5 w-5" />
            </button>
          ) : (
            <Link to="/login" title="Sign in" className="ops-rail-link">
              <LogOut className="h-5 w-5" />
            </Link>
          )}
        </div>
      </aside>

      {/* Mobile drawer overlay */}
      <div
        className={`fixed inset-0 z-40 bg-ops-ink/40 backdrop-blur-[2px] lg:hidden ${open ? '' : 'hidden'}`}
        onClick={() => setOpen(false)}
        aria-hidden="true"
      />

      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-[18rem] max-w-[88vw] flex-col bg-ops-sidebar text-slate-200 transition-transform lg:hidden ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
          <Link to="/" className="min-w-0" onClick={() => setOpen(false)}>
            <p className="truncate text-sm font-bold tracking-wide text-white">CHA-BAGAN OPS AI</p>
            <p className="text-[11px] text-white/50">Incident command</p>
          </Link>
          <button
            type="button"
            className="rounded-xl p-2 text-slate-300 hover:bg-white/10"
            onClick={() => setOpen(false)}
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-2 py-3" aria-label="Primary">
          {sections.map(({ section, items }) => (
            <div key={section} className="mb-4">
              <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/40">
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
                          `flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium ${
                            isActive
                              ? 'bg-[#c6f13a] text-ops-ink'
                              : 'text-white/75 hover:bg-white/10 hover:text-white'
                          }`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden />
                        <span>{item.label}</span>
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-white/10 px-4 py-3 text-xs text-white/60">
          {signedIn ? (
            <div className="space-y-2">
              <div>
                <p className="truncate font-semibold text-white">
                  {operator?.displayName ?? email ?? 'Operator'}
                </p>
                <p className="truncate">{operator?.role ?? '…'}</p>
              </div>
              <button
                type="button"
                className="inline-flex items-center gap-1.5 text-white/70 hover:text-white"
                onClick={() => auth.signOut()}
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign out
              </button>
            </div>
          ) : (
            <Link to="/login" className="text-[#c6f13a] hover:underline" onClick={() => setOpen(false)}>
              Sign in
            </Link>
          )}
        </div>
      </aside>

      <div className={`min-w-0 ${isLogin ? '' : 'pb-20 lg:pb-0'}`}>
        {!isLogin ? (
          <header className="sticky top-0 z-30 px-3 pt-3 sm:px-5 lg:px-6">
            <div className="flex items-center gap-3 rounded-[1.5rem] bg-white/80 px-3 py-3 shadow-panel backdrop-blur-md sm:px-5">
              <button
                type="button"
                className="rounded-2xl bg-slate-100 p-2 text-ops-ink lg:hidden"
                onClick={() => setOpen(true)}
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="min-w-0 flex-1">
                <p className="truncate text-lg font-bold tracking-tight text-ops-ink sm:text-xl">
                  {greeting}, {displayName}
                </p>
                <p className="truncate text-xs text-slate-500 sm:text-sm">
                  CHA-BAGAN OPS AI · evidence-based incident command
                </p>
              </div>

              <div className="hidden items-center gap-2 sm:flex">
                <span className="ops-btn-dark px-4 py-1.5 text-xs">Live</span>
              </div>
            </div>
          </header>
        ) : null}

        <main className={`px-3 py-4 sm:px-5 lg:px-6 ${isLogin ? 'py-10' : ''}`}>
          <Outlet />
        </main>
      </div>

      {/* Mobile bottom strip */}
      {!isLogin ? (
        <nav
          className="fixed inset-x-3 bottom-3 z-30 flex items-center justify-around rounded-[1.5rem] bg-ops-sidebar px-2 py-2 shadow-rail lg:hidden"
          aria-label="Quick navigation"
        >
          {primaryMobile.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                title={item.label}
                className={({ isActive }) =>
                  `ops-rail-link ${isActive ? 'ops-rail-link-active' : ''}`
                }
              >
                <Icon className="h-5 w-5" />
                <span className="sr-only">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
