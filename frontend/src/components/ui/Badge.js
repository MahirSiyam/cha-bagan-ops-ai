import { severityClass, statusClass } from '../../lib/status.js';

/**
 * @param {{ children: import('react').ReactNode, className?: string }} props
 */
export function Badge({ children, className = '' }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${className}`}
    >
      {children}
    </span>
  );
}

/**
 * @param {{ severity?: string|null }} props
 */
export function SeverityBadge({ severity }) {
  return <Badge className={severityClass(severity)}>{severity ?? 'UNATTRIBUTED'}</Badge>;
}

/**
 * @param {{ status?: string|null }} props
 */
export function StatusBadge({ status }) {
  return <Badge className={statusClass(status)}>{status ?? '—'}</Badge>;
}
