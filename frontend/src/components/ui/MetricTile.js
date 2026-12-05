/**
 * @param {{
 *   label: string,
 *   value: string|number,
 *   hint?: string,
 *   tone?: 'default'|'danger'|'warn'|'ok',
 *   icon?: import('react').ReactNode,
 *   chipClassName?: string,
 * }} props
 */
export function MetricTile({
  label,
  value,
  hint,
  tone = 'default',
  icon,
  chipClassName,
}) {
  const toneClass = {
    default: 'text-ops-ink',
    danger: 'text-red-600',
    warn: 'text-amber-600',
    ok: 'text-emerald-700',
  }[tone];

  const defaultChip = {
    default: 'bg-slate-100 text-ops-ink',
    danger: 'bg-red-50 text-red-600',
    warn: 'bg-amber-50 text-amber-600',
    ok: 'bg-[#c6f13a]/40 text-ops-ink',
  }[tone];

  return (
    <div className="ops-panel flex items-start gap-3 px-4 py-4">
      {icon ? (
        <div className={`ops-stat-chip shrink-0 ${chipClassName ?? defaultChip}`}>{icon}</div>
      ) : null}
      <div className="min-w-0 flex-1">
        <p className="ops-label">{label}</p>
        <p className={`mt-1.5 text-2xl font-extrabold tabular-nums tracking-tight ${toneClass}`}>
          {value}
        </p>
        {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
      </div>
    </div>
  );
}
