import type { ReactNode } from "react";

/**
 * The pieces every web screen is built from.
 *
 * One page header, one row of figures, one table and one status pill, so the laptop screens
 * read as parts of one product instead of four screens that happen to sit together. They use
 * the same tokens as the rest of the app; nothing here invents a colour or a type size.
 */
export function WebPage({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-22 font-semibold leading-tight">{title}</h1>
          {subtitle && <p className="mt-1.5 text-12 text-muted-foreground">{subtitle}</p>}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function WebStat({
  label,
  value,
  note,
  onClick,
}: {
  label: string;
  value: string;
  note?: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="block text-10 font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      <span className="mt-1.5 block text-20 font-semibold tabular-nums">{value}</span>
      {note && <span className="mt-0.5 block truncate text-11 text-muted-foreground">{note}</span>}
    </>
  );
  if (!onClick) {
    return <div className="rounded-2xl border border-border bg-card p-5">{body}</div>;
  }
  return (
    <button
      type="button"
      onClick={onClick}
      className="rounded-2xl border border-border bg-card p-5 text-start transition-colors hover:border-[var(--brand)]"
    >
      {body}
    </button>
  );
}

export function WebButton({
  children,
  onClick,
  tone = "quiet",
  disabled,
  className = "",
}: {
  children: ReactNode;
  onClick: () => void;
  tone?: "brand" | "quiet";
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-12 font-semibold transition-opacity disabled:opacity-60 ${className} ${
        tone === "brand"
          ? "bg-[var(--brand)] text-[var(--brand-fg)]"
          : "border border-border text-muted-foreground hover:bg-muted hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

export function WebPill({
  children,
  tone,
}: {
  children: ReactNode;
  tone: "brand" | "warning" | "error" | "muted";
}) {
  const styles: Record<string, { color: string; background: string }> = {
    brand: { color: "var(--brand-dark)", background: "var(--brand-tint)" },
    warning: { color: "var(--text-primary)", background: "var(--warning-bg)" },
    error: { color: "var(--error)", background: "var(--error-soft)" },
    muted: { color: "var(--text-secondary)", background: "var(--muted)" },
  };
  return (
    <span
      className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-10 font-bold"
      style={styles[tone]}
    >
      {children}
    </span>
  );
}

/** The table's frame: a card that scrolls sideways instead of squeezing its columns. */
export function WebTable({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    /*
      `min-w-0` on the frame, not only on the scroller. In a grid column the default
      `min-width: auto` lets this card grow to the table's minimum width, so the table ran past
      the 1240 column and its last column was cut off by the page's `overflow-x-hidden`. Shrinking
      is what makes the inner sideways scroll real.
    */
    <div className="w-full min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <div className="w-full overflow-x-auto">
        <table className="w-full min-w-full border-collapse text-start">
          <thead>
            <tr className="border-b border-border">
              {head.map((cell, index) => (
                <th
                  key={`${cell}-${index}`}
                  scope="col"
                  className={`px-4 py-2.5 text-start text-10 font-semibold uppercase tracking-wide text-muted-foreground ${
                    index === head.length - 1 ? "text-end" : ""
                  }`}
                >
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </div>
  );
}

/**
 * A desktop table with a head that behaves.
 *
 * `WebTable` draws a frame; this one also carries the three things a working list needs and a
 * picture of a table cannot: a sortable head, a selection column, and rows for loading, empty and
 * failed states that keep the column widths instead of replacing the table with a message.
 * Rows stay the caller's own `<tr>`s, so a screen keeps its cells and actions.
 */
export type WebColumn = {
  key: string;
  label: string;
  align?: "start" | "end";
  sortable?: boolean;
  /** Fixed width in the header, so a checkbox or an icon cell does not stretch. */
  width?: string;
};

export function WebDataTable({
  columns,
  sort,
  onSort,
  selectable,
  allSelected,
  onSelectAll,
  state,
  children,
}: {
  columns: WebColumn[];
  sort?: { key: string; dir: "asc" | "desc" } | null;
  onSort?: (key: string) => void;
  selectable?: boolean;
  allSelected?: boolean;
  onSelectAll?: (next: boolean) => void;
  state?: { loading?: boolean; error?: string | null };
  children: ReactNode;
}) {
  return (
    <div className="w-full min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      <div className="w-full overflow-x-auto">
        <table className="w-full min-w-full border-collapse text-start">
          <thead className="sticky top-0 z-10 bg-card">
            <tr className="border-b border-border">
              {selectable && (
                <th scope="col" className="w-10 px-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={!!allSelected}
                    onChange={(event) => onSelectAll?.(event.target.checked)}
                    aria-label="select all"
                    className="size-3.5 accent-[var(--brand)]"
                  />
                </th>
              )}
              {columns.map((column) => {
                const active = sort?.key === column.key;
                return (
                  <th
                    key={column.key}
                    scope="col"
                    aria-sort={active ? (sort?.dir === "asc" ? "ascending" : "descending") : undefined}
                    style={column.width ? { width: column.width } : undefined}
                    className={`px-4 py-2.5 text-10 font-semibold uppercase tracking-wide text-muted-foreground ${
                      column.align === "end" ? "text-end" : "text-start"
                    }`}
                  >
                    {column.sortable && onSort ? (
                      <button
                        type="button"
                        onClick={() => onSort(column.key)}
                        className="inline-flex items-center gap-1 uppercase tracking-wide transition-colors hover:text-foreground"
                      >
                        {column.label}
                        <span aria-hidden className="text-10 opacity-60">
                          {active ? (sort?.dir === "asc" ? "▲" : "▼") : "↕"}
                        </span>
                      </button>
                    ) : (
                      column.label
                    )}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {state?.loading ? (
              Array.from({ length: 5 }).map((_, index) => (
                <tr key={`skeleton-${index}`} className="border-b border-border last:border-b-0">
                  {selectable && <td className="px-3 py-3" />}
                  {columns.map((column) => (
                    <td key={column.key} className="px-4 py-3">
                      <span className="block h-3 w-full max-w-[160px] animate-pulse rounded bg-muted" />
                    </td>
                  ))}
                </tr>
              ))
            ) : state?.error ? (
              <tr>
                <td colSpan={columns.length + (selectable ? 1 : 0)} className="px-4 py-10 text-center text-12 text-[var(--error)]">
                  {state.error}
                </td>
              </tr>
            ) : (
              children
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function WebEmpty({ children }: { children: ReactNode }) {
  return <p className="px-4 py-10 text-center text-12 text-muted-foreground">{children}</p>;
}
