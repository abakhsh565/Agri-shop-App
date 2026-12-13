import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { MessageSquare, Phone, Search, Trash2, UserRound, UserRoundPlus, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { digitsOnlyPhone } from "@/lib/phoneInput";
import { useFarmerMessagesStore, type FarmerThreadRow } from "@/stores/farmerMessagesStore";
import { useUIStore } from "@/stores/uiStore";
import { formatSmartDateTime } from "@/lib/formatters";
import LogoTile from "@/components/ui/LogoTile";
import Sheet from "@/components/ui/Sheet";
import Input from "@/components/ui/Input";
import Button from "@/components/ui/Button";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import OverflowMenu from "@/components/ui/OverflowMenu";
import FarmerThreadPage from "@/pages/admin/messages/FarmerThreadPage";
import { WebEmpty } from "@/web/ui";

/**
 * Messages, as a messenger on a laptop.
 *
 * TWO PANES, NOT THREE. The conversations stay on the left and the chosen conversation fills
 * the rest, exactly the two things a messenger needs. The person's card is not a permanent third
 * column: it cost the conversation a third of its width for facts that are read once. What the
 * card held is now in the three dots on each conversation — call, farmer profile and delete —
 * the same actions the phone keeps behind a long press.
 *
 * It reads the same store and the same live subscription the phone reads, so a last message or
 * an unread count is the same fact in both places. Choosing a conversation writes its address,
 * so a reload or a shared link reopens the same thread. The middle of the screen is the phone's
 * own thread screen (`embedded`), so voice, photos, product requests and visits keep one
 * implementation, and adding a farmer or deleting a chat is not lost on the way to a laptop.
 */
export default function WebMessagesScreen() {
  const t = useT();
  const navigate = useNavigate();
  const { farmerId } = useParams();
  const base = "/admin";

  const threads = useFarmerMessagesStore((s) => s.threads);
  const loading = useFarmerMessagesStore((s) => s.threadsLoading);
  const loadThreads = useFarmerMessagesStore((s) => s.loadThreads);
  const registerFarmer = useFarmerMessagesStore((s) => s.registerFarmer);
  const deleteChat = useFarmerMessagesStore((s) => s.deleteChat);
  const addToast = useUIStore((s) => s.addToast);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "unread">("all");

  // Compose: a farmer the shop reaches but who is not in the list yet.
  const [composeOpen, setComposeOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [village, setVillage] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<FarmerThreadRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    void loadThreads("").catch(() => undefined);
  }, [loadThreads]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadThreads(query).catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(id);
  }, [query, loadThreads]);

  // A conversation that was just read must show it in the list without a reload.
  useEffect(() => {
    if (!farmerId) return;
    const id = window.setTimeout(() => {
      void loadThreads(query).catch(() => undefined);
    }, 700);
    return () => window.clearTimeout(id);
  }, [farmerId, query, loadThreads]);

  // The inbox stays live while it is on screen, so a farmer who writes rises without a refresh.
  useEffect(() => {
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadThreads(query).catch(() => undefined);
    }, 20000);
    return () => window.clearInterval(id);
  }, [query, loadThreads]);

  const rows = useMemo(
    () =>
      [...threads].sort(
        (a, b) => Date.parse(b.last_message_at ?? "") - Date.parse(a.last_message_at ?? ""),
      ),
    [threads],
  );

  const unread = rows.reduce((sum, row) => sum + (row.unread_count ?? 0), 0);
  const shown = filter === "unread" ? rows.filter((row) => row.unread_count > 0) : rows;
  const selected = farmerId ? rows.some((row) => row.farmer_id === farmerId) : false;

  function openCompose() {
    setName("");
    setPhone("");
    setVillage("");
    setError("");
    setComposeOpen(true);
  }

  async function saveFarmer() {
    if (!name.trim() || !phone.trim()) {
      setError(t("messages.nameAndPhoneRequired"));
      return;
    }
    setSaving(true);
    setError("");
    try {
      const id = await registerFarmer({ name, phone, village });
      setComposeOpen(false);
      await loadThreads(query);
      navigate(`${base}/messages/${id}`);
    } catch {
      setError(t("messages.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteChat(deleteTarget.farmer_id);
      addToast(t("messages.deleteChatDone"), "success");
      setDeleteTarget(null);
      if (deleteTarget.farmer_id === farmerId) navigate(`${base}/messages`, { replace: true });
      await loadThreads(query);
    } catch {
      addToast(t("messages.deleteChatFailed"), "error");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="flex h-[calc(100dvh-7rem)] min-h-[460px] w-full min-w-0 overflow-hidden rounded-2xl border border-border bg-card">
      {/* ── The conversations ─────────────────────────────────────────────────── */}
      <aside className="flex w-[320px] shrink-0 flex-col border-e border-border">
        <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border px-4">
          <h1 className="min-w-0 flex-1 truncate text-15 font-semibold">
            {t("workspace.item.farmerMessages")}
          </h1>
          <button
            type="button"
            onClick={openCompose}
            aria-label={t("messages.addFarmer")}
            title={t("messages.addFarmer")}
            className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors hover:bg-muted"
            data-testid="web-messages-compose"
          >
            <UserRoundPlus size={17} />
          </button>
        </div>

        <div className="border-b border-border px-3 py-2.5">
          <label className="relative block">
            <Search
              size={14}
              className="pointer-events-none absolute inset-y-0 start-2.5 my-auto text-muted-foreground"
            />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("workspace.messages.search")}
              aria-label={t("workspace.messages.search")}
              className="h-9 w-full rounded-lg border border-border bg-muted ps-8 pe-8 text-12 outline-none focus:border-[var(--brand)]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label={t("common.clear")}
                className="absolute inset-y-0 end-1.5 my-auto flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-card"
              >
                <X size={13} />
              </button>
            )}
          </label>

          <div className="mt-2 flex items-center gap-1.5">
            {(
              [
                { id: "all" as const, label: t("workspace.messages.all") },
                { id: "unread" as const, label: t("workspace.messages.unreadFilter") },
              ] as const
            ).map((chip) => {
              const active = filter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setFilter(chip.id)}
                  aria-pressed={active}
                  className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-11 font-semibold ${
                    active
                      ? "bg-foreground text-background"
                      : "border border-border text-muted-foreground hover:bg-muted"
                  }`}
                >
                  {chip.label}
                  {chip.id === "unread" && unread > 0 && (
                    <span className="tabular-nums">{unread > 99 ? "99+" : unread}</span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {loading && rows.length === 0 && (
            <p className="px-4 py-10 text-center text-12 text-muted-foreground">
              {t("common.loading")}
            </p>
          )}
          {!loading && shown.length === 0 && (
            <WebEmpty>
              {query.trim() || filter === "unread"
                ? t("workspace.messages.emptyFilter")
                : t("workspace.messages.empty")}
            </WebEmpty>
          )}
          <ul>
            {shown.map((row) => {
              const active = row.farmer_id === farmerId;
              return (
                <li
                  key={row.farmer_id}
                  className={`flex items-center gap-1 border-b border-border pe-2 transition-colors ${
                    active ? "bg-muted" : "hover:bg-muted"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => navigate(`${base}/messages/${row.farmer_id}`)}
                    aria-current={active ? "page" : undefined}
                    data-testid={`web-thread-${row.farmer_id}`}
                    className="flex min-w-0 flex-1 items-center gap-3 px-3 py-2.5 text-start"
                  >
                    <LogoTile name={row.name} size={40} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-13 font-semibold">{row.name}</span>
                        {row.last_message_at && (
                          <span className="shrink-0 text-10 text-muted-foreground">
                            {formatSmartDateTime(row.last_message_at, new Date(), t)}
                          </span>
                        )}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5">
                        <span className="min-w-0 flex-1 truncate text-11 text-muted-foreground">
                          {row.last_message ?? row.village ?? row.phone}
                        </span>
                        {row.unread_count > 0 && (
                          <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-foreground px-1 text-10 font-bold text-background">
                            {row.unread_count > 9 ? "9+" : row.unread_count}
                          </span>
                        )}
                      </span>
                      {row.open_requests + row.open_visits > 0 && (
                        <span className="mt-0.5 flex items-center gap-1.5 text-10 font-medium text-[var(--brand-dark)]">
                          <span
                            aria-hidden="true"
                            className="size-1.5 rounded-full"
                            style={{ background: "var(--brand)" }}
                          />
                          {row.open_requests + row.open_visits === 1
                            ? t("messages.rowWaitingOne")
                            : t("messages.rowWaitingMany", {
                                count: String(row.open_requests + row.open_visits),
                              })}
                        </span>
                      )}
                    </span>
                  </button>
                  <OverflowMenu
                    label={t("common.more")}
                    testId={`web-thread-menu-${row.farmer_id}`}
                    actions={[
                      {
                        icon: UserRound,
                        label: t("messages.profile"),
                        onClick: () => navigate(`${base}/messages/${row.farmer_id}/profile`),
                      },
                      {
                        icon: Phone,
                        label: t("messages.profileCall"),
                        onClick: () => {
                          window.location.href = `tel:${row.phone}`;
                        },
                      },
                      {
                        icon: Trash2,
                        label: t("messages.deleteChat"),
                        destructive: true,
                        onClick: () => setDeleteTarget(row),
                      },
                    ]}
                  />
                </li>
              );
            })}
          </ul>
        </div>
      </aside>

      {/* ── The conversation ──────────────────────────────────────────────────── */}
      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        {farmerId && selected ? (
          <FarmerThreadPage embedded />
        ) : farmerId ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
            <p className="text-14 font-semibold">{t("messages.threadMissing")}</p>
            <button
              type="button"
              onClick={() => navigate(`${base}/messages`)}
              className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-12 font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {t("common.back")}
            </button>
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-4 px-8">
            <div
              className="flex w-full max-w-[420px] flex-col items-center gap-2 rounded-2xl px-6 py-8 text-center"
              style={{ background: "var(--tone-sunken)" }}
            >
              <span
                className="flex size-16 items-center justify-center rounded-2xl bg-muted text-muted-foreground"
              >
                <MessageSquare size={28} strokeWidth={1.5} />
              </span>
              <p className="mt-2 text-16 font-semibold">{t("workspace.messages.welcomeTitle")}</p>
              <p className="max-w-[34ch] text-12 leading-relaxed text-muted-foreground">
                {t("workspace.messages.welcomeBody")}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={openCompose}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[var(--brand)] px-3 text-12 font-semibold text-[var(--brand-fg)]"
              >
                <UserRoundPlus size={14} />
                {t("messages.addFarmer")}
              </button>
              {rows[0] && (
                <button
                  type="button"
                  onClick={() => navigate(`${base}/messages/${rows[0].farmer_id}`)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-12 font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  {t("workspace.messages.open")}
                </button>
              )}
            </div>
          </div>
        )}
      </section>

      <Sheet open={composeOpen} title={t("messages.addFarmer")} onClose={() => setComposeOpen(false)}>
        <div className="flex flex-col gap-3 px-4 pb-6">
          <p className="text-12" style={{ color: "var(--text-secondary)" }}>
            {t("messages.addFarmerHint")}
          </p>
          <Input
            label={t("messages.farmerName")}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("messages.farmerName")}
          />
          <Input
            label={t("messages.farmerPhone")}
            type="tel"
            value={phone}
            onChange={(e) => setPhone(digitsOnlyPhone(e.target.value))}
            placeholder="03001234567"
          />
          <Input
            label={t("messages.village")}
            value={village}
            onChange={(e) => setVillage(e.target.value)}
            placeholder={t("messages.village")}
          />
          {error && (
            <p className="text-12" style={{ color: "var(--error)" }}>
              {error}
            </p>
          )}
          <Button fullWidth loading={saving} onClick={() => void saveFarmer()} testId="web-messages-save-farmer">
            {t("common.save")}
          </Button>
        </div>
      </Sheet>

      <ConfirmDialog
        open={deleteTarget !== null}
        title={t("messages.deleteChatTitle")}
        message={t("messages.deleteChatBody", {
          name: deleteTarget?.name ?? "",
          phone: deleteTarget?.phone ?? "",
        })}
        confirmLabel={t("messages.deleteChat")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
        destructive
        loading={deleting}
      />
    </div>
  );
}
