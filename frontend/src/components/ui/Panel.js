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
    <section className={`ops-panel min-w-0 overflow-hidden ${className}`}>
      {(title || actions) && (
        <div className="flex flex-col gap-2 px-4 pt-4 sm:flex-row sm:items-start sm:justify-between sm:gap-3 sm:px-5 sm:pt-5">
          <div className="min-w-0">
            {title ? (
              <h2 className="break-words text-base font-bold tracking-tight text-ops-ink">{title}</h2>
            ) : null}
            {description ? (
              <p className="mt-0.5 break-words text-xs text-slate-500">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap gap-2 sm:shrink-0">{actions}</div> : null}
        </div>
      )}
      <div className="min-w-0 p-4 sm:p-5">{children}</div>
    </section>
  );
}
