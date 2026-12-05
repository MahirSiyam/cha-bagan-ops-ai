import { useMemo, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { LogOut, Menu, X } from 'lucide-react';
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
    <div className="min-h-dvh overflow-x-hidden lg:pl-[15.75rem]">
      {/* Desktop labeled sidebar */}
      <aside
        className="fixed bottom-3 left-3 top-3 z-40 hidden w-[14.5rem] max-h-[calc(100dvh-1.5rem)] flex-col overflow-hidden rounded-[1.75rem] bg-ops-sidebar py-3 shadow-rail lg:flex"
        aria-label="Primary"
      >
        <Link
          to="/"
          className="mx-3 mb-3 flex items-center gap-2.5 rounded-2xl bg-white/10 px-3 py-2.5"
          title="CHA-BAGAN OPS AI"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#c6f13a] text-xs font-extrabold tracking-tight text-ops-ink">
            CB
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold text-white">CHA-BAGAN</span>
            <span className="block truncate text-[10px] font-medium uppercase tracking-wide text-white/45">
              Ops AI
            </span>
          </span>
        </Link>

        <nav className="ops-scrollbar-none flex min-h-0 w-full flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain px-2">
          {sections.map(({ section, items }) => (
            <div key={section} className="mb-2">
              <p className="px-2.5 pb-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">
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
                        title={item.label}
                        className={({ isActive }) =>
                          `ops-side-link ${isActive ? 'ops-side-link-active' : ''}`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden />
                        <span className="truncate">{item.label}</span>
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="mx-2 mt-1 shrink-0 border-t border-white/10 px-1 pt-2">
          {signedIn ? (
            <button
              type="button"
              title="Sign out"
              className="ops-side-link w-full"
              onClick={() => auth.signOut()}
            >
              <LogOut className="h-4 w-4 shrink-0" />
              <span>Sign out</span>
            </button>
          ) : (
            <Link to="/login" title="Sign in" className="ops-side-link">
              <LogOut className="h-4 w-4 shrink-0" />
              <span>Sign in</span>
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
        className={`fixed inset-y-0 left-0 z-50 flex w-[min(18rem,88vw)] flex-col bg-ops-sidebar text-slate-200 transition-transform duration-200 ease-out lg:hidden ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-hidden={!open}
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

        <nav className="ops-scrollbar-none min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3" aria-label="Primary">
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
                          `ops-side-link ${isActive ? 'ops-side-link-active' : ''}`
                        }
                      >
                        <Icon className="h-4 w-4 shrink-0" aria-hidden />
                        <span className="truncate">{item.label}</span>
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div className="shrink-0 border-t border-white/10 px-4 py-3 text-xs text-white/60">
          {signedIn ? (
            <div className="space-y-2">
              <div className="min-w-0">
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

      <div className={`min-w-0 ${isLogin ? '' : 'pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:pb-0'}`}>
        {!isLogin ? (
          <header className="sticky top-0 z-30 px-3 pt-3 sm:px-4 lg:px-6">
            <div className="flex min-w-0 items-center gap-2 rounded-[1.25rem] bg-white/85 px-3 py-2.5 shadow-panel backdrop-blur-md sm:gap-3 sm:rounded-[1.5rem] sm:px-5 sm:py-3">
              <button
                type="button"
                className="shrink-0 rounded-2xl bg-slate-100 p-2 text-ops-ink lg:hidden"
                onClick={() => setOpen(true)}
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-bold tracking-tight text-ops-ink sm:text-xl">
                  {greeting}, {displayName}
                </p>
                <p className="mt-0.5 hidden truncate text-xs text-slate-500 sm:block sm:text-sm">
                  CHA-BAGAN OPS AI · evidence-based incident command
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-ops-ink px-2.5 py-1 text-[11px] font-semibold text-white sm:px-4 sm:py-1.5 sm:text-xs">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#c6f13a]" aria-hidden />
                  Live
                </span>
              </div>
            </div>
          </header>
        ) : null}

        <main
          className={`min-w-0 px-3 py-4 sm:px-4 lg:px-6 ${isLogin ? 'py-8 sm:py-10' : ''}`}
        >
          <Outlet />
        </main>
      </div>

      {/* Mobile bottom strip */}
      {!isLogin ? (
        <nav
          className="fixed inset-x-3 bottom-3 z-30 flex items-center justify-around rounded-[1.5rem] bg-ops-sidebar px-1 py-2 shadow-rail sm:px-2 lg:hidden"
          style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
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
                <Icon className="h-5 w-5 shrink-0" />
                <span className="sr-only">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>
      ) : null}
    </div>
  );
}
