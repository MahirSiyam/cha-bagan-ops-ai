/**
 * @param {{
 *   title: string,
 *   description?: string,
 *   actions?: import('react').ReactNode,
 * }} props
 */
export function PageHeader({ title, description, actions }) {
  return (
    <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 flex-1">
        <h1 className="break-words text-xl font-extrabold tracking-tight text-ops-ink sm:text-2xl lg:text-[1.75rem]">
          {title}
        </h1>
        {description ? (
          <p className="mt-1 max-w-3xl break-words text-sm text-slate-500">{description}</p>
        ) : null}
      </div>
      {actions ? (
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:justify-end">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
