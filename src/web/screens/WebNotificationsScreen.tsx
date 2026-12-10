import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useNotificationStore } from "@/stores/notificationStore";
import { notificationRoute } from "@/lib/notificationRoute";
import { notificationIcon } from "@/lib/notificationIcon";
import { formatSmartDateTime, translateNotification } from "@/lib/formatters";
import { WebButton, WebEmpty, WebPage, WebTable } from "@/web/ui";

/**
 * Notifications as a web list.
 *
 * Read and unread in one table, with the unread ones marked, a filter for them, and a row that
 * opens the record it is about. Same store and same routes as the phone, so the two views cannot
 * drift: reading one here marks it read there.
 */
export default function WebNotificationsScreen() {
  const t = useT();
  const navigate = useNavigate();

  const items = useNotificationStore((s) => s.items);
  const markAllRead = useNotificationStore((s) => s.markAllRead);
  const markOneRead = useNotificationStore((s) => s.markOneRead);

  const [unreadOnly, setUnreadOnly] = useState(false);
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const term = query.trim().toLowerCase();
    return items
      .filter((item) => (unreadOnly ? !item.read : true))
      .filter((item) => {
        if (!term) return true;
        const words = translateNotification(item.kind, item.title, item.body, t);
        return `${words.title} ${words.body ?? ""}`.toLowerCase().includes(term);
      });
  }, [items, unreadOnly, query, t]);

  const unread = items.filter((item) => !item.read).length;

  return (
    <WebPage
      title={t("workspace.item.notifications")}
      subtitle={t("workspace.notifications.subtitle", {
        unread: String(unread),
        total: String(items.length),
      })}
      actions={
        <>
          <WebButton onClick={() => setUnreadOnly((value) => !value)}>
            {unreadOnly ? t("workspace.notifications.showAll") : t("workspace.notifications.showUnread")}
          </WebButton>
          <WebButton onClick={() => void markAllRead()} disabled={unread === 0}>
            {t("workspace.notifications.markAll")}
          </WebButton>
        </>
      }
    >
      <label className="relative w-80">
        <Search size={14} className="pointer-events-none absolute inset-y-0 start-3 my-auto text-muted-foreground" />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("workspace.notifications.search")}
          aria-label={t("workspace.notifications.search")}
          className="h-9 w-full rounded-lg border border-border bg-card ps-9 pe-3 text-12 outline-none focus:border-[var(--brand)]"
        />
      </label>

      <WebTable head={["", t("workspace.web.when"), t("workspace.notifications.message")]}>
        {rows.length === 0 && (
          <tr>
            <td colSpan={3}>
              <WebEmpty>{t("workspace.web.empty")}</WebEmpty>
            </td>
          </tr>
        )}
        {rows.map((item) => {
          const words = translateNotification(item.kind, item.title, item.body, t);
          const Icon = notificationIcon(item.kind);
          const to = notificationRoute(item, "/admin");
          return (
            <tr
              key={item.id}
              className={`border-b border-border last:border-b-0 ${
                item.read ? "text-muted-foreground" : "bg-card"
              } hover:bg-muted`}
            >
              <td className="px-4 py-2.5">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-muted">
                  <Icon size={15} className={item.read ? "" : "text-[var(--brand)]"} />
                </span>
              </td>
              <td className="whitespace-nowrap px-4 py-2.5 align-top text-11 tabular-nums text-muted-foreground">
                {formatSmartDateTime(item.created_at)}
              </td>
              <td className="px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => {
                    if (!item.read) void markOneRead(item.id);
                    if (to) navigate(to);
                  }}
                  className="block w-full text-start"
                >
                  <span className="flex items-center gap-2">
                    {!item.read && <span className="size-1.5 shrink-0 rounded-full bg-[var(--brand)]" />}
                    <span className={`text-12 ${item.read ? "" : "font-semibold text-foreground"}`}>
                      {words.title}
                    </span>
                  </span>
                  {words.body && (
                    <span className="mt-0.5 block truncate text-11 text-muted-foreground">
                      {words.body}
                    </span>
                  )}
                </button>
              </td>
            </tr>
          );
        })}
      </WebTable>
    </WebPage>
  );
}
