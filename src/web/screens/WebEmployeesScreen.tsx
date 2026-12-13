import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ChevronRight, Search, UserPlus } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useEmployeesStore } from "@/stores/employeesStore";
import { WebButton, WebEmpty, WebPage, WebPill, WebStat, WebTable } from "@/web/ui";

type StatusFilter = "all" | "active" | "invited" | "inactive";

/**
 * The team, as a web directory.
 *
 * A roster is a table on a laptop: name, role, phone and state in columns, one row per person,
 * with the counts above so the owner can see the shape of the team before reading it. The rows
 * are the store's own users — the same rows the phone's directory reads — and a row opens the
 * one employee record both shells share.
 */
export default function WebEmployeesScreen() {
  const t = useT();
  const navigate = useNavigate();

  const employees = useEmployeesStore((s) => s.employees);
  const loading = useEmployeesStore((s) => s.loading);
  const ready = useEmployeesStore((s) => s.ready);
  const load = useEmployeesStore((s) => s.load);

  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");

  useEffect(() => {
    if (!ready) void load();
  }, [ready, load]);

  const count = useMemo(() => {
    let active = 0;
    let invited = 0;
    let inactive = 0;
    for (const person of employees) {
      const state = person.membershipStatus ?? (person.isActive ? "active" : "inactive");
      if (state === "active") active += 1;
      else if (state === "pending") invited += 1;
      else inactive += 1;
    }
    return { active, invited, inactive, total: employees.length };
  }, [employees]);

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return employees.filter((person) => {
      const state = person.membershipStatus ?? (person.isActive ? "active" : "inactive");
      if (status === "active" && state !== "active") return false;
      if (status === "invited" && state !== "pending") return false;
      if (status === "inactive" && state !== "inactive") return false;
      if (!term) return true;
      return (
        person.name.toLowerCase().includes(term) ||
        person.phone.toLowerCase().includes(term) ||
        (person.jobTitle ?? "").toLowerCase().includes(term)
      );
    });
  }, [employees, query, status]);

  const filters: { key: StatusFilter; label: string }[] = [
    { key: "all", label: t("workspace.web.all") },
    { key: "active", label: t("workspace.employees.active") },
    { key: "invited", label: t("workspace.employees.invited") },
    { key: "inactive", label: t("workspace.employees.inactive") },
  ];

  return (
    <WebPage
      title={t("workspace.item.employees")}
      subtitle={t("workspace.employees.subtitle", { count: String(rows.length) })}
      actions={
        <WebButton tone="brand" onClick={() => navigate("/admin/employees/new")}>
          <UserPlus size={15} />
          {t("workspace.item.invite")}
        </WebButton>
      }
    >
      <div className="grid grid-cols-3 gap-3">
        <WebStat label={t("workspace.employees.active")} value={String(count.active)} />
        <WebStat label={t("workspace.employees.invited")} value={String(count.invited)} />
        <WebStat label={t("workspace.employees.inactive")} value={String(count.inactive)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {filters.map((option) => (
          <button
            key={option.key}
            type="button"
            onClick={() => setStatus(option.key)}
            aria-pressed={status === option.key}
            className={`h-9 shrink-0 rounded-full px-4 text-12 font-semibold transition-colors ${
              status === option.key
                ? "bg-foreground text-background"
                : "bg-muted text-muted-foreground hover:text-foreground"
            }`}
          >
            {option.label}
          </button>
        ))}
        <label className="relative ms-auto w-72">
          <Search
            size={14}
            className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground"
          />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("workspace.employees.search")}
            aria-label={t("workspace.employees.search")}
            className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
          />
        </label>
      </div>

      <WebTable
        head={[
          t("workspace.employees.person"),
          t("workspace.employees.jobTitle"),
          t("workspace.web.phone"),
          t("workspace.employees.role"),
          t("workspace.web.status"),
          "",
        ]}
      >
        {rows.length === 0 && (
          <tr>
            <td colSpan={6}>
              <WebEmpty>
                {loading && employees.length === 0
                  ? t("common.loading")
                  : t("workspace.employees.empty")}
              </WebEmpty>
            </td>
          </tr>
        )}
        {rows.map((person) => {
          const state = person.membershipStatus ?? (person.isActive ? "active" : "inactive");
          return (
            <tr key={person.id} className="border-b border-border last:border-b-0 hover:bg-muted">
              <td className="px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => navigate(`/admin/employees/${person.id}`)}
                  className="flex items-center gap-2 text-start text-12 font-semibold"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-11">
                    {person.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="truncate">{person.name}</span>
                </button>
              </td>
              <td className="px-4 py-2.5 text-12 text-muted-foreground">
                {person.jobTitle ?? "—"}
              </td>
              <td className="px-4 py-2.5 text-12 tabular-nums text-muted-foreground">
                {person.phone}
              </td>
              <td className="px-4 py-2.5 text-12">{person.roleName ?? person.role}</td>
              <td className="px-4 py-2.5">
                <WebPill
                  tone={
                    state === "active" ? "brand" : state === "inactive" ? "error" : "warning"
                  }
                >
                  {state === "active"
                    ? t("workspace.employees.active")
                    : state === "inactive"
                      ? t("workspace.employees.inactive")
                      : t("workspace.employees.invited")}
                </WebPill>
              </td>
              <td className="px-4 py-2.5 text-end">
                <button
                  type="button"
                  onClick={() => navigate(`/admin/employees/${person.id}`)}
                  aria-label={t("workspace.web.view")}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <ChevronRight size={16} />
                </button>
              </td>
            </tr>
          );
        })}
      </WebTable>
    </WebPage>
  );
}
