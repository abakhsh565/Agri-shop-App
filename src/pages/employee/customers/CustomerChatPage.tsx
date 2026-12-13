import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { AlertCircle, ArrowLeft, Clock, Phone, Send } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import LogoTile from "@/components/ui/LogoTile";
import MissingRecord from "@/components/ui/MissingRecord";
import { SkeletonList } from "@/components/ui/Skeleton";
import { useChatViewport } from "@/hooks/useChatViewport";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { formatTime } from "@/lib/formatters";
import { checkFarmerRegistration, type FarmerRegistration } from "@/lib/customerFarmer";
import { useCustomersStore } from "@/stores/customersStore";

type LocalMessage = {
  id: string;
  body: string;
  at: string;
  status: "sending" | "failed";
  reason?: string;
};

const storageKey = (customerId: string) => `agrishop.customer-chat.${customerId}`;

/**
 * The Farmer App is a remote registry, and its answer should not be presented as instant truth.
 * A missing profile keeps the checking state for this long before the screen calls it missing, so
 * the owner sees a real check rather than an error painted on arrival.
 */
const MIN_FARMER_CHECK_MS = 5000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const waitForRemainder = (startedAt: number) =>
  sleep(Math.max(0, MIN_FARMER_CHECK_MS - (Date.now() - startedAt)));

function readMessages(customerId: string): LocalMessage[] {
  try {
    const parsed = JSON.parse(sessionStorage.getItem(storageKey(customerId)) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((row): row is LocalMessage => Boolean(row) && typeof row.body === "string")
      .map((row): LocalMessage => ({
        ...row,
        status: row.status === "failed" ? "failed" : "sending",
      }))
      .slice(-100);
  } catch {
    return [];
  }
}

/**
 * The customer's chat, whether or not the number is on the Farmer App.
 *
 * WHY THIS EXISTS. A customer record is complete on its own. Tapping Message used to fall through
 * to the add-farmer sheet when the number had no farmer identity, which turned a simple message
 * into an unrelated task. This screen always opens the conversation: if the Farmer App knows the
 * number, it hands over to that real thread (carrying the typed draft); if it does not, the message
 * is still written in the chat and its bubble says it was not delivered. Nothing is sent into a
 * void and nothing is invented as delivered.
 */
export default function CustomerChatPage() {
  const t = useT();
  const base = useShellBase();
  const navigate = useNavigate();
  const { customerId = "" } = useParams();
  const customers = useCustomersStore((s) => s.customers);
  const ready = useCustomersStore((s) => s.ready);
  const customer = customers.find((row) => row.id === customerId);
  const customerPhone = customer?.phone;

  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [registration, setRegistration] = useState<FarmerRegistration | null>(null);
  const [sendError, setSendError] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // The first render must not write the empty initial state over messages kept from this session.
  const hydrated = useRef(false);

  useChatViewport();

  // The failed messages belong to this customer's conversation, not to the screen's lifetime, so
  // going back and returning does not pretend the attempt never happened.
  useEffect(() => {
    if (!customerId) return;
    setMessages(readMessages(customerId));
    setDraft("");
    setSendError("");
    setChecking(true);
    setCheckFailed(false);
    setRegistration(null);
  }, [customerId]);

  useEffect(() => {
    if (!customerId) return;
    if (!hydrated.current) {
      hydrated.current = true;
      return;
    }
    try {
      sessionStorage.setItem(storageKey(customerId), JSON.stringify(messages));
    } catch {
      // A full or unavailable storage must not stop the chat from working.
    }
  }, [customerId, messages]);

  // Resolve the person once on open. A registered number is the real Farmer App thread; opening
  // that screen is the correct hand-over, not a second kind of chat.
  useEffect(() => {
    if (!customerPhone) return;
    let alive = true;
    const startedAt = Date.now();
    setChecking(true);
    setCheckFailed(false);
    checkFarmerRegistration(customerPhone)
      .then(async (result) => {
        if (!alive) return;
        if (result.registered && result.farmer_id) {
          setRegistration(result);
          setChecking(false);
          navigate(`${base}/messages/${result.farmer_id}`, { replace: true });
          return;
        }
        // Keep "checking" on screen for the minimum window before saying it was not found.
        await waitForRemainder(startedAt);
        if (!alive) return;
        setRegistration(result);
        setChecking(false);
      })
      .catch(async () => {
        await waitForRemainder(startedAt);
        if (!alive) return;
        setChecking(false);
        setCheckFailed(true);
      });
    return () => {
      alive = false;
    };
    // Depend on the number, not the record object: a customers-store refresh must not restart the
    // five-second check and keep the screen waiting forever.
  }, [base, customerPhone, navigate]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  if (!customer) {
    if (!ready) {
      return (
        <div className="flex w-full flex-col" style={{ height: "var(--chat-viewport-height, 100dvh)" }}>
          <StatusBar />
          <SkeletonList rows={5} tile />
        </div>
      );
    }
    return <MissingRecord title={t("customerProfile.title")} backTo={`${base}/customers`} />;
  }

  const reasonFor = (result: FarmerRegistration | null, fallback: string) => {
    if (!customer) return fallback;
    return result?.reason === "not_in_shop"
      ? t("chat.notInShopReason", { name: customer.name })
      : fallback;
  };

  async function send() {
    const body = draft.trim();
    if (!body || !customer) return;
    const startedAt = Date.now();
    const id =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
    setDraft("");
    setSendError("");
    setMessages((current) => [...current, { id, body, at: new Date().toISOString(), status: "sending" }]);

    try {
      // Ask again at send time: the registry is the authority, not what the screen saw on open.
      const result = await checkFarmerRegistration(customer.phone);
      if (result.registered && result.farmer_id) {
        setRegistration(result);
        setChecking(false);
        // The text travels into the real thread, so this provisional bubble is no longer needed.
        setMessages((current) => current.filter((message) => message.id !== id));
        goToThread(result.farmer_id, body);
        return;
      }
      // The clock stays on the bubble while the registry gets the same fair window as the open
      // check; only then does it become a not-delivered mark.
      await waitForRemainder(startedAt);
      setRegistration(result);
      setChecking(false);
      const reason = reasonFor(result, t("chat.notDeliveredReason", { name: customer.name }));
      setMessages((current) =>
        current.map((message) => (message.id === id ? { ...message, status: "failed", reason } : message)),
      );
      setSendError(reason);
    } catch {
      await waitForRemainder(startedAt);
      setChecking(false);
      const reason = t("chat.checkFailed");
      setMessages((current) =>
        current.map((message) => (message.id === id ? { ...message, status: "failed", reason } : message)),
      );
      setSendError(reason);
    }
  }

  function goToThread(farmerId: string, pendingDraft?: string) {
    navigate(`${base}/messages/${farmerId}`, {
      replace: true,
      state: pendingDraft ? { chatDraft: pendingDraft } : undefined,
    });
  }

  const emptyBody = checkFailed
    ? t("chat.checkFailed")
    : registration?.reason === "not_in_shop"
      ? t("chat.notInShopReason", { name: customer.name })
      : t("chat.emptyBody", { name: customer.name });

  return (
    <div
      className="flex w-full flex-col overflow-hidden"
      style={{ height: "var(--chat-viewport-height, 100dvh)", background: "var(--background)" }}
      data-testid="customer-chat"
    >
      <StatusBar />

      <div className="flex items-center gap-1 px-2 h-14 shrink-0">
        <button
          type="button"
          onClick={() => navigate(`${base}/customers/${customerId}`, { replace: true })}
          aria-label={t("common.back")}
          className="flex size-11 shrink-0 items-center justify-center"
          style={{ color: "var(--text-primary)" }}
          data-testid="nav-back"
        >
          <ArrowLeft size={18} />
        </button>
        <button
          type="button"
          onClick={() => navigate(`${base}/customers/${customerId}`)}
          aria-label={t("customerProfile.title")}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-start"
          data-testid="customer-chat-open-profile"
        >
          <LogoTile name={customer.name} src={customer.imageUrl} size={38} />
          <span className="min-w-0 flex flex-col">
            <span className="text-14 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
              {customer.name}
            </span>
            <span className="text-11 tabular-nums truncate" style={{ color: "var(--text-secondary)" }}>
              {customer.phone}
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => {
            window.location.href = `tel:${customer.phone}`;
          }}
          aria-label={t("messages.profileCall")}
          className="flex size-11 shrink-0 items-center justify-center"
          style={{ color: "var(--text-secondary)" }}
          data-testid="customer-chat-call"
        >
          <Phone size={18} strokeWidth={1.5} />
        </button>
      </div>

      <div
        ref={scrollRef}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain flex flex-col gap-1 px-3 py-3"
        aria-live="polite"
        style={{
          backgroundColor: "var(--tone-sunken)",
          backgroundImage: "radial-gradient(circle at 1px 1px, var(--divider) 1px, transparent 0)",
          backgroundSize: "22px 22px",
        }}
      >
        {messages.length === 0 ? (
          <div className="flex flex-col items-center text-center gap-1.5 px-6 py-12">
            {checking ? (
              <Clock size={22} strokeWidth={1.5} style={{ color: "var(--text-tertiary)" }} />
            ) : (
              <AlertCircle size={22} strokeWidth={1.5} style={{ color: "var(--text-tertiary)" }} />
            )}
            <p className="text-14 font-semibold" style={{ color: "var(--text-primary)" }}>
              {checking ? t("chat.checking") : t("chat.emptyTitle")}
            </p>
            {!checking && (
              <p className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                {emptyBody}
              </p>
            )}
          </div>
        ) : (
          messages.map((message) => <ChatBubble key={message.id} message={message} />)
        )}
      </div>

      <div
        className="shrink-0 px-3 pt-2"
        style={{
          background: "var(--background)",
          borderTop: "1px solid var(--hairline)",
          paddingBottom: "calc(12px + var(--safe-bottom))",
        }}
      >
        {sendError && (
          <p className="text-11 pb-1" style={{ color: "var(--error)" }} data-testid="customer-chat-error">
            {sendError}
          </p>
        )}
        <div className="flex items-end gap-2">
          <textarea
            autoFocus
            value={draft}
            rows={1}
            onChange={(event) => {
              setDraft(event.target.value);
              setSendError("");
              const field = event.currentTarget;
              field.style.height = "auto";
              field.style.height = Math.min(field.scrollHeight, 120) + "px";
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void send();
                event.currentTarget.style.height = "auto";
              }
            }}
            placeholder={t("chat.placeholder")}
            aria-label={t("chat.placeholder")}
            className="flex-1 resize-none px-4 py-[11px] text-14 leading-5 outline-none"
            style={{
              background: "var(--field-bg)",
              border: "1px solid var(--field-border)",
              borderRadius: "var(--radius-field)",
              color: "var(--text-primary)",
              maxHeight: 120,
            }}
            data-testid="customer-chat-input"
          />
          <button
            type="button"
            onClick={() => void send()}
            disabled={!draft.trim()}
            aria-label={t("chat.send")}
            className="flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40"
            style={{ background: "var(--brand)", color: "var(--brand-fg)" }}
            data-testid="customer-chat-send"
          >
            <Send size={18} strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** One message the shop wrote. The clock is the attempt; the red mark is the registry's answer. */
function ChatBubble({ message }: { message: LocalMessage }) {
  const t = useT();
  return (
    <div className="flex justify-end chat-bubble-in chat-bubble-in--mine" data-testid={`customer-message-${message.id}`}>
      <div
        className="relative max-w-[82%] px-3 py-2"
        style={{ background: "var(--chat-mine)", color: "var(--text-primary)", borderRadius: 16 }}
      >
        <p className="text-14 whitespace-pre-wrap break-words">{message.body}</p>
        <span className="mt-1 flex items-center justify-end gap-1 text-10" style={{ color: "var(--text-tertiary)" }}>
          <span>{formatTime(message.at)}</span>
          {message.status === "sending" ? (
            <Clock size={12} strokeWidth={1.7} />
          ) : (
            <>
              <span style={{ color: "var(--error)" }}>{t("chat.notDelivered")}</span>
              <AlertCircle size={12} style={{ color: "var(--error)" }} />
            </>
          )}
        </span>
      </div>
    </div>
  );
}
