/** Shared severity / lifecycle presentation helpers. */

/** @type {Record<string, string>} */
export const SEVERITY_CLASSES = {
  'SEV-1': 'bg-red-100 text-red-800 ring-red-200',
  'SEV-2': 'bg-orange-100 text-orange-800 ring-orange-200',
  'SEV-3': 'bg-amber-100 text-amber-900 ring-amber-200',
  UNATTRIBUTED: 'bg-slate-100 text-slate-700 ring-slate-200',
};

/** @type {Record<string, string>} */
export const STATUS_CLASSES = {
  DETECTED: 'bg-sky-50 text-sky-800',
  ATTRIBUTING: 'bg-indigo-50 text-indigo-800',
  ATTRIBUTED: 'bg-violet-50 text-violet-800',
  NEEDS_REVIEW: 'bg-fuchsia-50 text-fuchsia-800',
  PLANNING: 'bg-cyan-50 text-cyan-800',
  AWAITING_APPROVAL: 'bg-amber-50 text-amber-900',
  EXECUTING: 'bg-blue-50 text-blue-800',
  VERIFYING: 'bg-[#c6f13a]/30 text-ops-ink',
  RESOLVED: 'bg-emerald-50 text-emerald-800',
  ESCALATED: 'bg-rose-50 text-rose-800',
};

export const INCIDENT_STATUSES = [
  'DETECTED',
  'ATTRIBUTING',
  'ATTRIBUTED',
  'NEEDS_REVIEW',
  'PLANNING',
  'AWAITING_APPROVAL',
  'EXECUTING',
  'VERIFYING',
  'RESOLVED',
  'ESCALATED',
];

export const ACTIVE_STATUSES = INCIDENT_STATUSES.filter((s) => s !== 'RESOLVED');

/**
 * @param {string|null|undefined} severity
 */
export function severityClass(severity) {
  return SEVERITY_CLASSES[severity ?? ''] ?? SEVERITY_CLASSES.UNATTRIBUTED;
}

/**
 * @param {string|null|undefined} status
 */
export function statusClass(status) {
  return STATUS_CLASSES[status ?? ''] ?? 'bg-slate-100 text-slate-700';
}

/**
 * @param {string|null|undefined} iso
 */
export function formatTimestamp(iso) {
  if (!iso) return '—';
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return String(iso);
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(ms));
}

/**
 * @param {unknown} value
 */
export function formatPercent(value) {
  if (value == null || Number.isNaN(Number(value))) return '—';
  return `${(Number(value) * 100).toFixed(2)}%`;
}
