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
    <section className={`ops-panel shadow-panel ${className}`}>
      {(title || actions) && (
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div>
            {title ? <h2 className="text-sm font-semibold text-slate-900">{title}</h2> : null}
            {description ? (
              <p className="mt-0.5 text-xs text-slate-500">{description}</p>
            ) : null}
          </div>
          {actions}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}
