import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Send, MessageSquare, Smartphone, Bell, AlertTriangle, Check, Info } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import EmptyState from "@/components/ui/EmptyState";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { useUIStore } from "@/stores/uiStore";
import { useThemeStore } from "@/stores/themeStore";
import { formatSmartDateTime } from "@/lib/formatters";
import { useCurrentTime } from "@/lib/useCurrentTime";
import { whatsappShareUrl } from "@/lib/appInvite";
import {
  DELIVERY_CHANNELS,
  DELIVERY_GROUPS,
  approveDelivery,
  fetchDeliveries,
  fetchDeliverySettings,
  markDelivery,
  saveDeliverySetting,
  type DeliveryChannel,
  type DeliveryGroup,
  type DeliveryMode,
  type DeliveryRow,
  type DeliverySetting,
} from "@/lib/customerFarmer";

const CHANNEL_ICON: Record<DeliveryChannel, typeof Bell> = {
  in_app: Bell,
  farmer_app: Smartphone,
  whatsapp: MessageSquare,
  sms: Send,
};

/** The three answers, in the order the eye reads them: never, at once, after me. */
const MODES: DeliveryMode[] = ["off", "auto", "manual"];

/**
 * Delivery — how one update reaches the person, and what happened to it.
 *
 * WHY IT IS ONE SCREEN. "How should this go out" and "did it go out" are the same question asked
 * twice. They live together because a preference nobody can see the effect of is a switch in the
 * dark, and a delivery log without the setting beside it is a list of puzzles.
 *
 * HOW IT READS. Each group of updates (a sale's message, a payment reminder, an invoice, …) is a
 * card; each channel inside it carries a three-way control — Off / Auto / Ask — rather than one
 * chip that cycles through the states on every tap. Choosing a state is a decision, and a decision
 * should be one tap, not a guess about what the next tap will do.
 *
 * WHAT IT IS HONEST ABOUT. The farmer app channel is a database write, so `sent` means the app can
 * read it. WhatsApp and SMS leave from THIS phone: the row is `queued`, the screen opens the
 * composer with the text, and the row only becomes `sent` when it is marked — which is why the
 * button says "Send now" and not "Sent".
 */
export default function NotificationDeliveryPage() {
  const t = useT();
  const base = useShellBase();
  const isUrdu = useThemeStore((s) => s.language) === "ur";
  const addToast = useUIStore((s) => s.addToast);
  const now = useCurrentTime();

  const [settings, setSettings] = useState<DeliverySetting[]>([]);
  const [deliveries, setDeliveries] = useState<DeliveryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  // `busyId` only disables the button on the next render; a second tap in the same task
  // needs a claim that is already set, so the guard reads this ref.
  const busyRef = useRef(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, d] = await Promise.all([fetchDeliverySettings(), fetchDeliveries(120)]);
      setSettings(s);
      setDeliveries(d);
    } catch {
      // Leave the last read on screen; an empty list would claim nothing was ever sent.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const modeOf = useMemo(() => {
    const map = new Map<string, DeliveryMode>();
    for (const row of settings) map.set(`${row.kind_group}:${row.channel}`, row.mode);
    return map;
  }, [settings]);

  async function choose(group: DeliveryGroup, channel: DeliveryChannel, next: DeliveryMode) {
    const current = modeOf.get(`${group}:${channel}`) ?? "off";
    if (current === next) return;
    // Optimistic: the chip answers the tap immediately, and a failure puts the old value back.
    setSettings((rows) =>
      rows.map((row) =>
        row.kind_group === group && row.channel === channel
          ? { ...row, mode: next, is_default: false }
          : row,
      ),
    );
    try {
      await saveDeliverySetting(group, channel, next);
    } catch (e) {
      addToast(e instanceof Error ? e.message : t("link.failed"), "error");
      setSettings((rows) =>
        rows.map((row) =>
          row.kind_group === group && row.channel === channel ? { ...row, mode: current } : row,
        ),
      );
    }
  }

  function openComposer(channel: DeliveryChannel, phone: string | null, title: string, body: string | null) {
    if (!phone) return;
    const text = [title, body].filter(Boolean).join("\n");
    if (channel === "whatsapp") {
      window.open(whatsappShareUrl(phone, text), "_blank", "noopener");
      return;
    }
    window.location.href = `sms:${phone.replace(/[^0-9+]/g, "")}?body=${encodeURIComponent(text)}`;
  }

  async function act(row: DeliveryRow) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyId(row.id);
    try {
      if (row.status === "pending") {
        const released = await approveDelivery(row.id);
        if (released.status === "queued") {
          openComposer(row.channel, released.phone ?? row.phone, released.title, released.body);
        }
      } else if (row.status === "queued") {
        openComposer(row.channel, row.phone, row.title, row.body);
        await markDelivery(row.id, "sent");
      }
      await load();
    } catch (e) {
      addToast(e instanceof Error ? e.message : t("link.failed"), "error");
    } finally {
      busyRef.current = false;
      setBusyId(null);
    }
  }

  const pendingCount = deliveries.filter((d) => d.status === "pending" || d.status === "queued").length;

  /** The colour of a status, in one place so the chip and the dot never disagree. */
  const statusStyle = (status: DeliveryRow["status"]) => {
    switch (status) {
      case "sent":
        return { background: "var(--brand-light)", color: "var(--brand-dark)" };
      case "failed":
        return { background: "rgba(239,68,68,0.12)", color: "#b91c1c" };
      case "pending":
      case "queued":
        return { background: "rgba(217,119,6,0.14)", color: "#b45309" };
      default:
        return { background: "var(--muted)", color: "var(--text-secondary)" };
    }
  };

  return (
    <div
      className="flex flex-col w-full min-h-full"
      style={{ background: "var(--background)", color: "var(--text-primary)", direction: isUrdu ? "rtl" : "ltr" }}
    >
      <StatusBar />
      <NavHeader title={t("delivery.title")} backTo={`${base}/notifications`} />

      <div className="px-4 pb-1">
        <p className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {t("delivery.subtitle")}
        </p>
      </div>

      {/* ── How each kind of update goes out ─────────────────────────────────────────────── */}
      <div className="px-4 pt-3 pb-2 flex items-baseline justify-between gap-3">
        <p className="text-13 font-semibold" style={{ color: "var(--text-primary)" }}>
          {t("delivery.settingsSection")}
        </p>
        <p className="text-10" style={{ color: "var(--text-tertiary)" }}>
          {t("delivery.modeLegend")}
        </p>
      </div>

      {loading && settings.length === 0 ? (
        <div className="px-4 pb-4">
          <SkeletonList rows={5} />
        </div>
      ) : (
        <div className="flex flex-col gap-3 px-4 pb-3">
          {DELIVERY_GROUPS.map((group) => (
            <ListCard key={group} section={t(`delivery.group.${group}`)}>
              {DELIVERY_CHANNELS.map((channel) => {
                const mode = modeOf.get(`${group}:${channel}`) ?? "off";
                const Icon = CHANNEL_ICON[channel];
                return (
                  <ListRow
                    key={channel}
                    icon={Icon}
                    title={t(`delivery.channel.${channel}`)}
                    description={t(`delivery.channelHint.${channel}`)}
                    testId={`delivery-setting-${group}-${channel}`}
                    trailing={
                      <div
                        className="flex items-center gap-0.5 rounded-full p-0.5 shrink-0"
                        style={{ background: "var(--surface-2)" }}
                        role="group"
                        aria-label={`${t(`delivery.channel.${channel}`)} — ${t(`delivery.group.${group}`)}`}
                      >
                        {MODES.map((m) => {
                          const active = mode === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={() => void choose(group, channel, m)}
                              aria-pressed={active}
                              data-testid={`delivery-mode-${group}-${channel}-${m}`}
                              className="h-6 px-2 rounded-full text-10 font-bold ds-pressable transition-colors"
                              style={
                                active
                                  ? { background: "var(--brand)", color: "#0a0a0a" }
                                  : { background: "transparent", color: "var(--text-secondary)" }
                              }
                            >
                              {t(`delivery.mode.short.${m}`)}
                            </button>
                          );
                        })}
                      </div>
                    }
                  />
                );
              })}
            </ListCard>
          ))}
        </div>
      )}

      {/* ── What actually went out ──────────────────────────────────────────────────────── */}
      <div className="px-4 pt-2 pb-2 flex items-center justify-between gap-3">
        <p className="text-13 font-semibold" style={{ color: "var(--text-primary)" }}>
          {t("delivery.historySection")}
        </p>
        {pendingCount > 0 && (
          <span
            className="text-10 font-bold rounded-full px-2 py-0.5"
            style={{ background: "rgba(217,119,6,0.14)", color: "#b45309" }}
          >
            {t("delivery.waitingCount", { count: pendingCount })}
          </span>
        )}
      </div>

      {loading && deliveries.length === 0 ? (
        <SkeletonList rows={4} />
      ) : deliveries.length === 0 ? (
        <EmptyState icon={Send} title={t("delivery.empty")} subtitle={t("delivery.emptyHint")} />
      ) : (
        <div className="px-4 pb-8">
          <ListCard>
            {deliveries.map((row) => {
              const Icon = CHANNEL_ICON[row.channel];
              const needsAction = row.status === "pending" || row.status === "queued";
              return (
                <ListRow
                  key={row.id}
                  testId={`delivery-row-${row.id}`}
                  icon={row.status === "failed" ? AlertTriangle : Icon}
                  title={row.title}
                  meta={[
                    row.customer_name,
                    t(`delivery.channel.${row.channel}`),
                    formatSmartDateTime(row.created_at, now, t),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  description={row.last_error ?? undefined}
                  trailing={
                    needsAction ? (
                      <button
                        type="button"
                        disabled={busyId === row.id}
                        onClick={() => void act(row)}
                        className="text-10 font-bold rounded-full px-2.5 py-1 shrink-0 ds-pressable disabled:opacity-50"
                        style={{ background: "var(--brand)", color: "#0a0a0a" }}
                        data-testid={`delivery-act-${row.id}`}
                      >
                        {row.status === "pending" ? t("delivery.approve") : t("delivery.sendNow")}
                      </button>
                    ) : (
                      <span
                        className="inline-flex items-center gap-1 text-10 font-semibold rounded-full px-2 py-1 shrink-0"
                        style={statusStyle(row.status)}
                      >
                        {row.status === "sent" && <Check size={10} strokeWidth={3} />}
                        {t(`delivery.status.${row.status}`)}
                      </span>
                    )
                  }
                />
              );
            })}
          </ListCard>
        </div>
      )}

      {/* The one thing a preference screen must not hide: where the message physically leaves. */}
      <div className="px-4 pb-6 -mt-4 flex items-start gap-2">
        <Info size={13} className="mt-0.5 shrink-0" style={{ color: "var(--text-tertiary)" }} />
        <p className="text-10 leading-relaxed" style={{ color: "var(--text-tertiary)" }}>
          {t("delivery.deviceNote")}
        </p>
      </div>
    </div>
  );
}
