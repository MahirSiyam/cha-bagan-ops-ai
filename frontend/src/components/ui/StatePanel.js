/**
 * Loading / empty / error / degraded / insufficient-data states.
 *
 * @param {{
 *   variant?: 'loading'|'empty'|'error'|'degraded'|'insufficient',
 *   title?: string,
 *   message?: string,
 *   action?: import('react').ReactNode,
 * }} props
 */
export function StatePanel({
  variant = 'empty',
  title,
  message,
  action,
}) {
  const styles = {
    loading: 'bg-white text-slate-600',
    empty: 'bg-white text-slate-600',
    error: 'bg-red-50 text-red-800',
    degraded: 'bg-amber-50 text-amber-900',
    insufficient: 'bg-slate-50 text-slate-700',
  }[variant];

  const defaults = {
    loading: { title: 'Loading', message: 'Fetching operational data…' },
    empty: { title: 'No data', message: 'No records match the current filters.' },
    error: { title: 'Request failed', message: 'Unable to load data from the API.' },
    degraded: {
      title: 'Degraded',
      message: 'Some dependencies are unavailable. Showing what is still readable.',
    },
    insufficient: {
      title: 'Insufficient data',
      message: 'Observations are missing or stale — recovery cannot be declared.',
    },
  }[variant];

  return (
    <div className={`ops-panel px-5 py-10 text-center ${styles}`}>
      <p className="text-sm font-bold tracking-tight">{title ?? defaults.title}</p>
      <p className="mx-auto mt-1.5 max-w-lg text-sm opacity-90">
        {message ?? defaults.message}
      </p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}
