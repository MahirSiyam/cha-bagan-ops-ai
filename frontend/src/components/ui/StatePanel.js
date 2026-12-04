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
    loading: 'border-slate-200 bg-white text-slate-600',
    empty: 'border-slate-200 bg-white text-slate-600',
    error: 'border-red-200 bg-red-50 text-red-800',
    degraded: 'border-amber-200 bg-amber-50 text-amber-900',
    insufficient: 'border-slate-300 bg-slate-50 text-slate-700',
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
    <div className={`ops-panel px-4 py-8 text-center ${styles}`}>
      <p className="text-sm font-semibold">{title ?? defaults.title}</p>
      <p className="mx-auto mt-1 max-w-lg text-sm opacity-90">
        {message ?? defaults.message}
      </p>
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}
