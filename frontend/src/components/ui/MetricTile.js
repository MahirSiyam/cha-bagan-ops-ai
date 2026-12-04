/**
 * @param {{
 *   label: string,
 *   value: string|number,
 *   hint?: string,
 *   tone?: 'default'|'danger'|'warn'|'ok',
 * }} props
 */
export function MetricTile({ label, value, hint, tone = 'default' }) {
  const toneClass = {
    default: 'text-slate-900',
    danger: 'text-red-700',
    warn: 'text-amber-700',
    ok: 'text-teal-800',
  }[tone];

  return (
    <div className="ops-panel px-4 py-3 shadow-panel">
      <p className="ops-label">{label}</p>
      <p className={`mt-2 text-2xl font-semibold tabular-nums ${toneClass}`}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}
