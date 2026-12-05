/**
 * @param {{
 *   title?: string,
 *   description?: string,
 *   actions?: import('react').ReactNode,
 *   children: import('react').ReactNode,
 *   className?: string,
 * }} props
 */
export function Panel({ title, description, actions, children, className = '' }) {
  return (
    <section className={`ops-panel ${className}`}>
      {(title || actions) && (
        <div className="flex items-start justify-between gap-3 px-5 pt-5">
          <div className="min-w-0">
            {title ? (
              <h2 className="text-base font-bold tracking-tight text-ops-ink">{title}</h2>
            ) : null}
            {description ? (
              <p className="mt-0.5 text-xs text-slate-500">{description}</p>
            ) : null}
          </div>
          {actions}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}
