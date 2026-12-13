import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  ArrowDown,
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCheck,
  ChevronRight,
  Clock,
  AlertCircle,
  ImagePlus,
  Paperclip,
  X,
  MapPin,
  Phone,
  Send,
  Star,
  Copy,
  Forward,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import FarmerCustomerBanner from "@/components/people/FarmerCustomerBanner";
import Button from "@/components/ui/Button";
import Input from "@/components/ui/Input";
import Sheet from "@/components/ui/Sheet";
import DateField from "@/components/ui/DateField";
import TimeField from "@/components/ui/TimeField";
import Skeleton from "@/components/ui/Skeleton";
import EmptyState from "@/components/ui/EmptyState";
import LogoTile from "@/components/ui/LogoTile";
import { useT, tNow, type TranslateFn } from "@/lib/i18n";
import SheetActionGroups, { type SheetActionGroup } from "@/components/ui/SheetActionGroups";
import { useUIStore } from "@/stores/uiStore";
import { pkToday } from "@/lib/pkDate";
import { useChatViewport } from "@/hooks/useChatViewport";
import { useShellBase } from "@/lib/useShellBase";
import { formatCurrency, formatDate, formatDateTime, formatTime } from "@/lib/formatters";
import { whatsappShareUrl } from "@/lib/appInvite";
import { fetchFarmerCustomerLink } from "@/lib/customerFarmer";
import { useCustomersStore } from "@/stores/customersStore";
import { playChatSendSound } from "@/lib/chatSound";
import { PhotoMessage, VoiceNote } from "@/components/chat/MessageMedia";
import { prepareChatImage } from "@/lib/chatMedia";
import { VoiceRecorder } from "@/components/chat/VoiceRecorder";
import {
  useFarmerMessagesStore,
  type AssignableOfficer,
  type CreditRequest,
  type FarmerMessage,
  type VisitRequest,
} from "@/stores/farmerMessagesStore";

/**
 * One farmer's conversation, built the way a messenger is built.
 *
 * WHY THE REQUESTS LIVE IN THE CHAT. A credit ask and a visit ask are things that happened in
 * this relationship, so they sit in the timeline where they happened — between the message that
 * said "3 bori urea chahiye" and the reply that answered it. The old screen put chats and asks on
 * two tabs, which meant the owner had to remember which tab held the thing he was thinking about.
 * There is one stream now, and an ask is simply a different kind of bubble.
 *
 * ONE TAP TO ANSWER. Tapping a request bubble opens one sheet holding the whole decision: the
 * ask, the terms, and one primary button. There is no stepper and no second screen. The sheet is
 * also where an assigned visit is moved forward, so the officer's field work never becomes a
 * form.
 *
 * ONE SEND BUTTON. Type, tap send. The app sends in the farmer app when he has it and records a
 * WhatsApp send when he does not, with one quiet line under the field saying which will happen.
 * The owner never has to choose a channel before writing.
 */
type Entry =
  | { kind: "message"; at: string; message: FarmerMessage }
  | { kind: "credit"; at: string; request: CreditRequest }
  | { kind: "visit"; at: string; visit: VisitRequest };

type AskRef = { kind: "credit" | "visit"; id: string };

export default function FarmerThreadPage({ embedded = false }: { embedded?: boolean } = {}) {
  const t = useT();
  const base = useShellBase();
  const { farmerId = "" } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const askParam = params.get("ask");
  const location = useLocation();
  /**
   * What the officer screen hands back: the person it chose, plus the answers that were typed in
   * the sheet before stepping out to choose. Read once — it belongs to the visit this thread was
   * returned to, not to every sheet opened afterwards.
   */
  const returnDraftRef = useRef(
    (
      location.state as
        | { visitDraft?: { officerId: string; day: string; clock: string; note: string } }
        | null
    )?.visitDraft ?? null,
  );

  const thread = useFarmerMessagesStore((s) => s.thread);
  const loading = useFarmerMessagesStore((s) => s.threadLoading);
  const loadThread = useFarmerMessagesStore((s) => s.loadThread);
  const send = useFarmerMessagesStore((s) => s.send);
  const media = useFarmerMessagesStore((s) => s.media);
  const sendVoice = useFarmerMessagesStore((s) => s.sendVoice);
  const sendImage = useFarmerMessagesStore((s) => s.sendImage);
  const decideRequest = useFarmerMessagesStore((s) => s.decideRequest);
  const scheduleVisit = useFarmerMessagesStore((s) => s.scheduleVisit);
  const advanceVisit = useFarmerMessagesStore((s) => s.advanceVisit);
  const listOfficers = useFarmerMessagesStore((s) => s.listOfficers);
  const customers = useCustomersStore((s) => s.customers);
  const customersReady = useCustomersStore((s) => s.ready);
  const loadCustomers = useCustomersStore((s) => s.load);
  const addToast = useUIStore((s) => s.addToast);

  // A failed attempt in the customer's direct chat can resolve to a real thread. The text the
  // owner already typed travels with that hand-over instead of being thrown away.
  const initialChatDraftRef = useRef(
    (location.state as { chatDraft?: string } | null)?.chatDraft ?? "",
  );
  const [draft, setDraft] = useState(initialChatDraftRef.current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A send waits on the farmer registry; saying so is better than looking frozen or shouting an
  // error before the answer exists.
  const [undeliveredIds, setUndeliveredIds] = useState<Set<string>>(() => new Set());
  // On screen before the server answers: a chat that waits looks broken.
  const [ghost, setGhost] = useState<{ id: string; body: string; at: string; failed: boolean } | null>(null);
  // The customer record this farmer is linked to, so the header name leads to the one person screen.
  const [linkedCustomerId, setLinkedCustomerId] = useState<string | null>(null);

  useEffect(() => {
    if (!customersReady) void loadCustomers();
  }, [customersReady, loadCustomers]);

  useEffect(() => {
    let active = true;
    const load = () =>
      fetchFarmerCustomerLink(farmerId)
        .then((link) => {
          if (active) setLinkedCustomerId(link.customer?.id ?? null);
        })
        .catch(() => {
          if (active) setLinkedCustomerId(null);
        });
    void load();
    // Connecting happens in a sheet over this conversation. When it lands, the header has to lead
    // to the customer record and the strip has to come down in the same breath.
    const onChanged = () => void load();
    window.addEventListener("person-connection-changed", onChanged);
    return () => {
      active = false;
      window.removeEventListener("person-connection-changed", onChanged);
    };
  }, [farmerId]);
  // Voice: pressing the mic mounts the recorder pill, which owns the microphone, the wave, the
  // timer and the clip preview. The screen only decides when it lives and where the clip goes.
  // The bar takes the composer over while a note is being recorded; the field steps aside.
  const [voiceActive, setVoiceActive] = useState(false);
  const [mediaBusy, setMediaBusy] = useState(false);
  // The ref is what actually stops a second send: the state is still false in the same task.
  const mediaBusyRef = useRef(false);
  const imageInput = useRef<HTMLInputElement | null>(null);
  // A picked photo waits here, already compressed, so it can be looked at and given a caption
  // before it is sent — a picture cannot be unsent any more than a voice note can.
  const [photoPreview, setPhotoPreview] = useState<{ file: File; url: string; bytes: number } | null>(null);
  const [photoCaption, setPhotoCaption] = useState("");

  const [openAsk, setOpenAsk] = useState<AskRef | null>(null);
  // The double tap a state flag cannot stop: two taps in one task both read `busy` as false, and
  // both would decide the order. The ref is claimed synchronously, before the first await.
  const decidingRef = useRef(false);
  // The day and the clock are two answers, so the sheet asks them as two fields: the app's own
  // calendar for the day, and a time beside it. A native `datetime-local` showed the raw
  // "mm/dd/yyyy --:--" of the platform, in the platform's language, inside a designed sheet.
  const [visitDay, setVisitDay] = useState("");
  const [visitClock, setVisitClock] = useState("");
  const [visitNote, setVisitNote] = useState("");
  const [officerId, setOfficerId] = useState("");
  const [officers, setOfficers] = useState<AssignableOfficer[]>([]);
  const [editingVisit, setEditingVisit] = useState(false);

  // ── Message actions (owner, 2026-12-05) ────────────────────────────────────────────────────
  // A long press on a bubble opens what a messenger owes a message: copy it, keep it, pass it on.
  // Stars are this phone's own bookmark — the conversation on the server is untouched — so they
  // survive a reload and belong to one farmer's thread, not to the screen's lifetime.
  const threads = useFarmerMessagesStore((s) => s.threads);
  const loadThreads = useFarmerMessagesStore((s) => s.loadThreads);
  const [actionMessage, setActionMessage] = useState<FarmerMessage | null>(null);
  const [starred, setStarred] = useState<StarredMessage[]>(() => readStarred(farmerId));
  const [starsOpen, setStarsOpen] = useState(false);
  const [forwardOpen, setForwardOpen] = useState(false);
  const [forwardBusy, setForwardBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<FarmerMessage | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const removeMessage = useFarmerMessagesStore((s) => s.removeMessage);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  // Mirrors the ref for the one thing the DOM cannot render: the pill that appears once the reader
  // has scrolled away from the newest message.
  const [awayFromBottom, setAwayFromBottom] = useState(false);

  // The chat owns the visible viewport: the header and the composer stay put while the transcript
  // scrolls, and the whole shell follows the keyboard instead of the document scrolling under it.
  // A thread drawn inside the laptop's three-column Messages screen inherits that screen's
  // height instead of claiming the whole viewport, and must not reset the window scroll the
  // shell owns. The phone keeps the hook exactly as before.
  useChatViewport("--chat-viewport-height", !embedded);

  const current = thread && thread.farmer.id === farmerId ? thread : null;

  useEffect(() => {
    // The thread is a different farmer after a forward lands on another conversation.
    setStarred(readStarred(farmerId));
  }, [farmerId]);

  useEffect(() => {
    if (forwardOpen && threads.length === 0) void loadThreads().catch(() => {});
  }, [forwardOpen, threads.length, loadThreads]);

  function toggleStar(message: FarmerMessage) {
    const exists = starred.some((row) => row.id === message.id);
    const next = exists
      ? starred.filter((row) => row.id !== message.id)
      : [
          { id: message.id, body: message.body, at: message.created_at, direction: message.direction },
          ...starred,
        ].slice(0, 200);
    setStarred(next);
    writeStarred(farmerId, next);
  }

  /** Remove one message for both sides, after the confirm sheet has asked. */
  async function deleteMessage() {
    if (!deleteTarget || deleteBusy) return;
    setDeleteBusy(true);
    setError("");
    try {
      await removeMessage(farmerId, deleteTarget.id);
      // A kept message that no longer exists is not kept anywhere: drop its bookmark too.
      const next = starred.filter((row) => row.id !== deleteTarget.id);
      setStarred(next);
      writeStarred(farmerId, next);
      setDeleteTarget(null);
      addToast(t("chat.deleted"), "success");
    } catch {
      setError(t("chat.actionFailed"));
    } finally {
      setDeleteBusy(false);
    }
  }

  async function copyMessage(message: FarmerMessage) {
    try {
      await navigator.clipboard.writeText(message.body);
    } catch {
      // A WebView without the async clipboard still has the old selection command.
      const area = document.createElement("textarea");
      area.value = message.body;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand("copy");
      } finally {
        document.body.removeChild(area);
      }
    }
    addToast(t("chat.copied"), "success");
  }

  async function forwardTo(targetId: string) {
    if (!actionMessage || forwardBusy) return;
    setForwardBusy(true);
    try {
      await send(targetId, actionMessage.body, "app");
      setForwardOpen(false);
      setActionMessage(null);
      addToast(t("chat.forwarded"), "success");
    } catch {
      addToast(t("chat.actionFailed"), "error");
    } finally {
      setForwardBusy(false);
    }
  }

  useEffect(() => {
    if (!farmerId) return;
    void loadThread(farmerId).catch(() => setError(tNow("messages.loadFailed")));
    // `t` is deliberately absent: useT returns a new function each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [farmerId, loadThread]);

  // A link from a profile row or an older notification lands on the chat with the ask named.
  useEffect(() => {
    if (!askParam) return;
    const [kind, id] = askParam.split(":");
    if (!id) return;
    setOpenAsk({ kind: kind === "visit" ? "visit" : "credit", id });
  }, [askParam]);

  // Fill the sheet's fields from the record it is showing. This is also what makes the deep link
  // above complete: the chat is loaded once and the sheet reads the record it names.
  useEffect(() => {
    if (!openAsk || !current) return;
    if (openAsk.kind === "credit") {
      // The order sheet is read-only now: the farmer stated the terms, the shop answers.
      return;
    } else {
      const visit = current.visits.find((v) => v.id === openAsk.id);
      if (!visit) return;
      const draft = returnDraftRef.current;
      if (draft) {
        // Coming back from the officer screen: its choice and the answers that were already typed
        // win over the saved record, so the sheet resumes exactly where the owner left it.
        setOfficerId(draft.officerId);
        setVisitDay(draft.day);
        setVisitClock(draft.clock);
        setVisitNote(draft.note);
        returnDraftRef.current = null;
      } else {
        setOfficerId(visit.assigned_to ?? "");
        setVisitDay(visit.scheduled_for ? visit.scheduled_for.slice(0, 10) : "");
        setVisitClock(visit.scheduled_for ? visit.scheduled_for.slice(11, 16) : "");
        setVisitNote(visit.owner_note ?? "");
      }
    }
    setEditingVisit(false);
    // Keyed on the farmer's id, not the thread object: a live refresh replaces that object every
    // few seconds, and re-running this would wipe whatever the owner had typed into the sheet.
  }, [openAsk, current?.farmer.id]);

  useEffect(() => {
    if (openAsk?.kind !== "visit" || officers.length > 0) return;
    void listOfficers()
      .then(setOfficers)
      .catch(() => setOfficers([]));
  }, [openAsk, officers.length, listOfficers]);

  // A conversation is live. The database broadcasts a message, a credit move and a visit move to
  // this branch's channel in the same transaction that writes it (0339), so a farmer answering
  // from his app appears in well under a second instead of on the next refresh. The poll below is
  // now only the fallback for a channel that could not be opened — a rural connection that drops
  // its socket still converges without the owner doing anything.
  const shopId = current?.shop?.id ?? "";
  useEffect(() => {
    if (!shopId) return;
    let stop: (() => Promise<void>) | null = null;
    void useFarmerMessagesStore
      .getState()
      .subscribeShop(shopId, () => {
        void loadThread(farmerId, { markRead: document.visibilityState === "visible" }).catch(
          () => undefined,
        );
      })
      .then((close) => {
        stop = close;
      });
    return () => {
      // Leave the channel with the screen; a closed conversation has nothing to listen to.
      void stop?.();
    };
  }, [shopId, farmerId, loadThread]);

  useEffect(() => {
    if (!farmerId) return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      void loadThread(farmerId).catch(() => undefined);
    }, 12000);
    return () => window.clearInterval(id);
  }, [farmerId, loadThread]);

  const entries = useMemo<Entry[]>(() => {
    if (!current) return [];
    return [
      ...current.messages.map((message) => ({ kind: "message" as const, at: message.created_at, message })),
      ...current.requests.map((request) => ({ kind: "credit" as const, at: request.created_at, request })),
      ...current.visits.map((visit) => ({ kind: "visit" as const, at: visit.created_at, visit })),
    ].sort((a, b) => a.at.localeCompare(b.at));
  }, [current]);

  const groups = useMemo(() => {
    const out: Array<{ key: string; items: Entry[] }> = [];
    for (const entry of entries) {
      const key = dayKey(entry.at);
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(entry);
      else out.push({ key, items: [entry] });
    }
    return out;
  }, [entries]);

  // Jump to the newest entry when the conversation opens. After that, follow new entries only
  // while the owner is already at the bottom — reading back must never be yanked away.
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [farmerId, current?.farmer.id]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && atBottomRef.current) el.scrollTop = el.scrollHeight;
  }, [entries.length]);

  const openCredit = openAsk?.kind === "credit" ? current?.requests.find((r) => r.id === openAsk.id) ?? null : null;
  const openVisit = openAsk?.kind === "visit" ? current?.visits.find((v) => v.id === openAsk.id) ?? null : null;

  function closeAsk() {
    setOpenAsk(null);
    setEditingVisit(false);
    // A refusal belongs to the sheet that showed it. Opened again, a fresh sheet must not greet
    // the owner with the previous attempt's error.
    setError("");
    if (askParam) setParams({}, { replace: true });
  }

  /** Resolves true when the note is on the server — the recorder keeps an unsent clip only then. */
  async function sendClip(clip: { blob: Blob; mimeType: string; durationMs: number }): Promise<boolean> {
    if (mediaBusyRef.current) return false;
    mediaBusyRef.current = true;
    setMediaBusy(true);
    setError("");
    try {
      await sendVoice(farmerId, clip.blob, clip.mimeType, clip.durationMs);
      atBottomRef.current = true;
      await loadThread(farmerId, { markRead: false });
      return true;
    } catch (cause) {
      // The reason the server gave, when it gave one: "try again" on its own is what made this
      // failure unanswerable from the screen.
      const detail = cause instanceof Error ? cause.message : "";
      setError(detail && !/^HTTP \d+$/.test(detail) ? detail : t("messages.actionFailed"));
      return false;
    } finally {
      mediaBusyRef.current = false;
      setMediaBusy(false);
    }
  }

  async function pickImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setMediaBusy(true);
    setError("");
    try {
      // Compressed before it is even shown: the farmer receives exactly what is previewed here,
      // so the 400 KB ceiling belongs to the send rather than to a step someone can skip.
      const prepared = await prepareChatImage(file);
      if (photoPreview) URL.revokeObjectURL(photoPreview.url);
      setPhotoCaption("");
      setPhotoPreview({
        file: prepared.file,
        url: URL.createObjectURL(prepared.file),
        bytes: prepared.bytes,
      });
    } catch (cause) {
      const tooLarge = cause instanceof Error && cause.message.startsWith("VALIDATION");
      setError(t(tooLarge ? "messages.photoTooLarge" : "messages.actionFailed"));
    } finally {
      setMediaBusy(false);
    }
  }

  function discardPhoto() {
    if (photoPreview) URL.revokeObjectURL(photoPreview.url);
    setPhotoPreview(null);
    setPhotoCaption("");
  }

  async function sendPhoto() {
    if (!photoPreview || mediaBusy) return;
    setMediaBusy(true);
    setError("");
    try {
      await sendImage(farmerId, photoPreview.file, photoCaption);
      discardPhoto();
      atBottomRef.current = true;
      await loadThread(farmerId, { markRead: false });
    } catch {
      setError(t("messages.actionFailed"));
    } finally {
      setMediaBusy(false);
    }
  }

  async function submitMessage() {
    const text = draft.trim();
    if (!text || busy || !current) return;
    const farmer = current.farmer;
    setBusy(true);
    setError("");
    setDraft("");
    // Shown at once, with one tick; the farmer registry answers a moment later.
    setGhost({ id: `pending-${Date.now()}`, body: text, at: new Date().toISOString(), failed: false });
    playChatSendSound();
    atBottomRef.current = true;
    try {
      /*
       * SEND FIRST, ASK WHY ONLY IF IT IS REFUSED.
       *
       * This used to call `farmer_registration_check` up to three times with 1.2 s between every
       * attempt *before* sending anything — up to 2.4 s of waiting on every message, on a screen
       * whose whole promise is "instant", and an extra round trip that could fail on its own. The
       * check cannot see anything the send does not already enforce server-side:
       * `send_farmer_message` refuses a number with no live credential itself. So the happy path is
       * one call, and the same refusal is translated for the owner only when it actually happens.
       */
      await send(farmerId, text, "app");
      await loadThread(farmerId);
      setGhost(null);
    } catch (err) {
      setGhost((g) => (g ? { ...g, failed: true } : g));
      const message = err instanceof Error ? err.message : "";
      setError(
        /not opened the farmer app|not linked to this shop/i.test(message)
          ? t("chat.notDeliveredReason", { name: farmer.name })
          : t("messages.actionFailed"),
      );
    } finally {
      setBusy(false);
    }
  }

  /**
   * The shop's whole answer. The farmer already chose the products, the payment and the delivery,
   * so there is nothing to rewrite and nothing to send back: one tap settles it, and the server
   * writes the answer into this conversation (which is what reaches him).
   */
  async function decideCredit(accept: boolean) {
    if (!openCredit) return;
    if (decidingRef.current) return;
    decidingRef.current = true;
    setBusy(true);
    setError("");
    try {
      await decideRequest(openCredit.id, accept);
      await loadThread(farmerId);
      closeAsk();
    } catch {
      setError(t("messages.actionFailed"));
    } finally {
      decidingRef.current = false;
      setBusy(false);
    }
  }

  async function submitVisit() {
    if (!openVisit) return;
    const when = visitDay && visitClock ? `${visitDay}T${visitClock}` : "";
    if (!officerId || !when) {
      setError(t("messages.officerAndTimeRequired"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await scheduleVisit({
        visitId: openVisit.id,
        employeeId: officerId,
        scheduledFor: new Date(when).toISOString(),
        note: visitNote || null,
      });
      await loadThread(farmerId);
      closeAsk();
    } catch {
      setError(t("messages.actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function moveVisit(status: "in_progress" | "completed" | "cancelled") {
    if (!openVisit) return;
    setBusy(true);
    setError("");
    try {
      await advanceVisit(openVisit.id, status, null);
      await loadThread(farmerId);
      closeAsk();
    } catch {
      setError(t("messages.actionFailed"));
    } finally {
      setBusy(false);
    }
  }

  if (loading && !current) {
    return (
      <div
        className="flex w-full flex-col overflow-hidden"
        style={{ height: embedded ? "100%" : "var(--chat-viewport-height, 100dvh)", background: "var(--background)" }}
      >
        {!embedded && <StatusBar />}
        <div className="h-14" />
        <div className="px-3 flex flex-col gap-2">
          <Skeleton className="h-10 w-2/3" />
          <Skeleton className="h-10 w-1/2 ms-auto" />
          <Skeleton className="h-24 w-3/4" />
        </div>
      </div>
    );
  }

  if (!current) {
    return (
      <div
        className="flex w-full flex-col overflow-hidden"
        style={{ height: embedded ? "100%" : "var(--chat-viewport-height, 100dvh)", background: "var(--background)" }}
      >
        {!embedded && <StatusBar />}
        <EmptyState
          icon={Wallet}
          title={t("messages.threadMissing")}
          action={{ label: t("common.back"), onClick: () => navigate(`${base}/messages`) }}
        />
      </div>
    );
  }

  const farmer = current.farmer;
  // A connected customer's own photo is the real face of this conversation; initials are only
  // the fallback while no record is linked or the record has no picture.
  const linkedCustomer = linkedCustomerId ? customers.find((row) => row.id === linkedCustomerId) ?? null : null;

  // The one ask still waiting on the shop, surfaced above the composer so answering never
  // depends on scrolling back through the conversation to find it.
  const pendingCredit = current.requests
    .filter((r) => r.status === "submitted")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  const pendingVisit = current.visits
    .filter((v) => v.status === "requested")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
  const pendingAsk =
    pendingCredit && pendingVisit
      ? pendingCredit.created_at > pendingVisit.created_at
        ? { kind: "credit" as const, credit: pendingCredit }
        : { kind: "visit" as const, visit: pendingVisit }
      : pendingCredit
        ? { kind: "credit" as const, credit: pendingCredit }
        : pendingVisit
          ? { kind: "visit" as const, visit: pendingVisit }
          : null;

  return (
    <div
      className="flex w-full flex-col overflow-hidden"
      style={{ height: embedded ? "100%" : "var(--chat-viewport-height, 100dvh)", background: "var(--background)" }}
    >
      {!embedded && <StatusBar />}

      {/* WhatsApp's header: back, the person, and the one secondary action a shop needs — call. */}
      <div
        className="flex items-center gap-1 h-14 shrink-0 px-2"
        style={embedded ? { borderBottom: "1px solid var(--hairline)" } : undefined}
      >
        {!embedded && (
          <button
            type="button"
            onClick={() => navigate(`${base}/messages`)}
            aria-label={t("common.back")}
            className="flex size-11 shrink-0 items-center justify-center"
            style={{ color: "var(--text-primary)" }}
            data-testid="nav-back"
          >
            <ArrowLeft size={18} />
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            // One person, one screen, but only when that customer is visible in this branch. A
            // shop-wide link can point at a customer whose activity is in another branch; opening
            // that id here renders "record no longer available". Until the customer list has
            // answered, use the farmer's own page, which makes the same decision with data.
            const linkedVisible =
              linkedCustomerId && customersReady
                ? customers.some((row) => row.id === linkedCustomerId)
                : false;
            navigate(
              linkedCustomerId && linkedVisible
                ? `${base}/customers/${linkedCustomerId}`
                : `${base}/messages/${farmerId}/profile`,
            );
          }}
          aria-label={t("messages.openProfileAria", { name: farmer.name })}
          className="flex items-center gap-2.5 min-w-0 flex-1 text-start"
          data-testid="farmer-open-profile"
        >
          <LogoTile name={farmer.name} src={linkedCustomer?.imageUrl} size={38} />
          <span className="min-w-0 flex flex-col">
            <span className="text-14 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
              {farmer.name}
            </span>
            <span className="text-11 truncate" style={{ color: "var(--text-secondary)" }}>
              {[farmer.village, farmer.phone].filter(Boolean).join(" · ")}
            </span>
            {current.shop?.name && (
              <span className="text-10 truncate" style={{ color: "var(--text-tertiary)" }} data-testid="thread-branch">
                {t("messages.branchLabel")} · {current.shop.name}
              </span>
            )}
          </span>
        </button>
        <button
          type="button"
          onClick={() => setStarsOpen(true)}
          aria-label={t("chat.starred")}
          className={`relative flex shrink-0 items-center justify-center ${embedded ? "size-10" : "size-11"}`}
          style={{ color: starred.length ? "var(--brand-dark)" : "var(--text-secondary)" }}
          data-testid="farmer-starred"
        >
          <Star size={18} strokeWidth={1.5} fill={starred.length ? "currentColor" : "none"} />
          {starred.length > 0 && (
            <span
              className="absolute end-1 top-1 min-w-4 rounded-full px-1 text-9 font-bold leading-4 text-center"
              style={{ background: "var(--brand)", color: "#0a0a0a" }}
            >
              {starred.length}
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => {
            window.location.href = `tel:${farmer.phone}`;
          }}
          aria-label={t("messages.profileCall")}
          className={`flex shrink-0 items-center justify-center ${embedded ? "size-10" : "size-11"}`}
          style={{ color: "var(--text-secondary)" }}
          data-testid="farmer-call"
        >
          <Phone size={18} strokeWidth={1.5} />
        </button>
      </div>

      {/* A farmer who is not in the customer book yet: the conversation itself offers to add
          him, which is where the owner meets him first. */}
      <FarmerCustomerBanner
        farmerId={farmerId}
        farmerName={farmer.name}
        farmerPhone={farmer.phone}
      />

      {/* The conversation. The quiet dotted ground is the messenger convention; the bubbles are
          the app's own tones, so it belongs to this product rather than imitating another. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          atBottomRef.current = atBottom;
          setAwayFromBottom(!atBottom);

        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain flex flex-col gap-1 px-3 py-3"
        aria-live="polite"
        data-testid="farmer-chat-scroll"
        style={{
          backgroundColor: "var(--tone-sunken)",
          backgroundImage: "radial-gradient(circle at 1px 1px, var(--divider) 1px, transparent 0)",
          backgroundSize: "22px 22px",
        }}
      >
        {entries.length === 0 && (
          <p className="text-12 text-center py-10" style={{ color: "var(--text-secondary)" }}>
            {t("messages.noMessages")}
          </p>
        )}

        {groups.map((group) => (
          <div key={group.key} className="flex flex-col gap-1.5">
            <span
              className="self-center my-2 px-3 py-1 rounded-full text-10 font-medium"
              style={{ background: "var(--tone-card)", color: "var(--text-secondary)" }}
            >
              {dayLabel(group.items[0].at, t)}
            </span>
            {group.items.map((entry) => {
              if (entry.kind === "message")
                return (
                  <MessageBubble
                    key={entry.message.id}
                    message={entry.message}
                    file={media[entry.message.id]}
                    undelivered={undeliveredIds.has(entry.message.id)}
                    starred={starred.some((row) => row.id === entry.message.id)}
                    onLongPress={() => setActionMessage(entry.message)}
                  />
                );
              if (entry.kind === "credit") {
                return (
                  <CreditCard
                    key={entry.request.id}
                    request={entry.request}
                    onOpen={() => setOpenAsk({ kind: "credit", id: entry.request.id })}
                  />
                );
              }
              return (
                <VisitCard
                  key={entry.visit.id}
                  visit={entry.visit}
                  onOpen={() => setOpenAsk({ kind: "visit", id: entry.visit.id })}
                />
              );
            })}
          </div>
        ))}
        {ghost && (
          <MessageBubble
            message={{
              id: ghost.id,
              body: ghost.body,
              created_at: ghost.at,
              direction: "owner",
              channel: "app",
              delivered_to_app_at: null,
            } as unknown as FarmerMessage}
            undelivered={ghost.failed}
          />
        )}
      </div>

        {/* Reading back through the history: one tap returns to the newest message. */}
        {awayFromBottom && (
          <button
            type="button"
            onClick={() => {
              const el = scrollRef.current;
              if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
              atBottomRef.current = true;
              setAwayFromBottom(false);
            }}
            aria-label={t("messages.jumpToLatest")}
            className="absolute bottom-3 end-4 flex size-9 items-center justify-center rounded-full shadow-md active:scale-95"
            style={{
              background: "var(--tone-card)",
              color: "var(--text-secondary)",
              border: "1px solid var(--hairline)",
              transition: "transform 120ms ease, opacity 150ms ease",
            }}
            data-testid="chat-jump-latest"
          >
            <ArrowDown size={16} strokeWidth={2} />
          </button>
        )}
      </div>

      {/* Composer. One field, one send. The caption says where the message will go. */}
      <div
        /* A laptop's composer is denser than a phone's: the same controls, 44px instead of 56. */
        className={`shrink-0 px-3 pt-2 ${embedded ? "msg-compact" : ""}`}
        style={{
          background: "var(--background)",
          borderTop: "1px solid var(--hairline)",
          paddingBottom: "calc(12px + var(--safe-bottom))",
        }}
      >
        {pendingAsk && (
          <button
            type="button"
            onClick={() =>
              setOpenAsk({
                kind: pendingAsk.kind,
                id: pendingAsk.kind === "credit" ? pendingAsk.credit.id : pendingAsk.visit.id,
              })
            }
            className="w-full mb-2 flex items-center gap-2 rounded-[14px] px-3 py-2 text-start"
            style={{ background: "var(--warning-bg)", border: "1px solid var(--warning-border)" }}
            data-testid="pending-ask"
          >
            <span
              className="flex size-8 shrink-0 items-center justify-center rounded-full"
              style={{ background: "var(--tone-card)", color: "var(--brand-dark)" }}
            >
              {pendingAsk.kind === "credit" ? (
                <Wallet size={15} strokeWidth={1.5} />
              ) : (
                <CalendarClock size={15} strokeWidth={1.5} />
              )}
            </span>
            <span className="min-w-0 flex-1 text-12 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
              {pendingAsk.kind === "credit"
                ? `${t("messages.creditRequest")} · ${formatCurrency(
                    pendingAsk.credit.offer_total ?? pendingAsk.credit.requested_amount ?? 0,
                  )}`
                : `${t("messages.visitRequest")} · ${pendingAsk.visit.purpose}`}
            </span>
            <span
              className="inline-flex shrink-0 items-center gap-0.5 text-11 font-semibold"
              style={{ color: "var(--brand-dark)" }}
            >
              {t("messages.answer")}
              <ChevronRight size={13} strokeWidth={1.5} />
            </span>
          </button>
        )}
        {error ? (
          <p className="text-11 pb-1" style={{ color: "var(--error)" }}>
            {error}
          </p>
        ) : null}
        {/*
          ONE PILL, THREE STATES, THE WAY A MESSENGER DOES IT.

          Idle: attach and a voice icon, nothing else. Typing: the voice icon gives way to one
          green send, because there is a message to send and no note to record. Recording: the
          whole row becomes the note's own bar. The laptop draws those three states inside a
          single rounded field; the phone keeps its own separate buttons, untouched.
        */}
        <div
          className={
            embedded
              ? "flex items-center gap-1 rounded-full border px-1.5 py-1"
              : "flex items-end gap-2"
          }
          style={
            embedded
              ? { background: "var(--field-bg)", borderColor: "var(--field-border)" }
              : undefined
          }
        >
          {!voiceActive && (
            <>
              <input
                ref={imageInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(event) => void pickImage(event)}
                data-testid="farmer-image-input"
              />
              <button
                type="button"
                onClick={() => imageInput.current?.click()}
                disabled={mediaBusy}
                aria-label={t("messages.photoSend")}
                className={`flex shrink-0 items-center justify-center rounded-full disabled:opacity-40 ${embedded ? "size-9" : "size-11"}`}
                style={{
                  background: embedded ? "transparent" : "var(--tone-card)",
                  color: "var(--text-secondary)",
                }}
                data-testid="farmer-image"
              >
                {embedded ? (
                  <Paperclip size={18} strokeWidth={1.9} />
                ) : (
                  <ImagePlus size={18} strokeWidth={1.8} />
                )}
              </button>
            </>
          )}
          {!voiceActive && (
            <textarea
              autoFocus
              value={draft}
              rows={1}
              onChange={(e) => {
                setDraft(e.target.value);
                const field = e.currentTarget;
                field.style.height = "auto";
                field.style.height = Math.min(field.scrollHeight, 120) + "px";
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submitMessage();
                  e.currentTarget.style.height = "auto";
                }
              }}
              placeholder={t("messages.chatPlaceholder")}
              aria-label={t("messages.chatPlaceholder")}
              className={`flex-1 resize-none bg-transparent leading-5 outline-none ${embedded ? "msg-input px-1.5 py-2 text-13" : "px-4 py-[11px] text-14"}`}
              style={{
                background: embedded ? "transparent" : "var(--field-bg)",
                border: embedded ? "none" : "1px solid var(--field-border)",
                borderRadius: embedded ? 0 : "var(--radius-field)",
                color: "var(--text-primary)",
                maxHeight: 120,
              }}
              data-testid="farmer-message-input"
            />
          )}
          <div
            className={
              voiceActive
                ? "flex-1 min-w-0"
                : `shrink-0 ${embedded && draft.trim() ? "hidden" : ""}`
            }
          >
            <VoiceRecorder
              busy={mediaBusy}
              onSend={sendClip}
              onError={setError}
              onRecordingChange={setVoiceActive}
            />
          </div>
          {!voiceActive && draft.trim() && (
            <button
              type="button"
              onClick={() => void submitMessage()}
              disabled={busy}
              aria-label={t("messages.send")}
              className={`flex shrink-0 items-center justify-center rounded-full disabled:opacity-40 active:scale-95 ${embedded ? "msg-send" : ""}`}
              style={{
                width: embedded ? 40 : 52,
                height: embedded ? 40 : 52,
                background: "var(--brand)",
                color: "var(--brand-fg)",
              }}
              data-testid="farmer-send"
            >
              <Send size={embedded ? 17 : 19} strokeWidth={2} />
            </button>
          )}
        </div>
        

      </div>

      <Sheet
        open={Boolean(openAsk)}
        title={openVisit ? t("messages.visitRequest") : t("messages.creditRequest")}
        onClose={closeAsk}
        /* The owner asked for the cross back on the order sheet (2026-12-04): closing a decision
           without answering it must be one visible tap, not a swipe or the back gesture. */
        closeButton
      >
        {openCredit && (
          <div className="px-4 pb-6 flex flex-col gap-3">
            <div className="rounded-[var(--radius-card)] p-4 flex flex-col gap-1" style={{ background: "var(--tone-sunken)" }}>
              <span className="text-11 font-semibold" style={{ color: "var(--text-secondary)" }}>
                {t("messages.farmerAsked")}
              </span>
              <span className="text-22 font-semibold tabular-nums">
                {formatCurrency(openCredit.requested_amount ?? 0)}
              </span>
              {openCredit.requested_note && <span className="text-12">{openCredit.requested_note}</span>}
              {openCredit.request_lines && openCredit.request_lines.length > 0 && (
                <span className="flex flex-col gap-0.5 pt-1">
                  {openCredit.request_lines.map((line, index) => (
                    <span key={index} className="flex items-center justify-between gap-3 text-12">
                      <span className="truncate">
                        {line.name ?? t("messages.creditRequest")}
                        {line.qty != null && ` × ${line.qty}${line.unit ? ` ${line.unit}` : ""}`}
                      </span>
                      {line.price != null && (
                        <span className="tabular-nums" style={{ color: "var(--text-secondary)" }}>
                          {formatCurrency(line.price)}
                        </span>
                      )}
                    </span>
                  ))}
                </span>
              )}
              <span className="text-10" style={{ color: "var(--text-tertiary)" }}>
                {formatDateTime(openCredit.created_at)}
              </span>
              {openCredit.payment_type && (
                <span className="flex items-baseline justify-between gap-3 text-12 pt-2" style={{ borderTop: "1px solid var(--divider)" }}>
                  <span style={{ color: "var(--text-secondary)" }}>
                    {openCredit.payment_type === "full" ? t("messages.fullPayment") : t("messages.creditPayment")}
                  </span>
                  <span className="tabular-nums font-semibold">
                    {openCredit.payment_type === "full"
                      ? formatCurrency(openCredit.requested_amount ?? 0)
                      : `${formatCurrency(openCredit.pay_now ?? 0)} ${t("messages.paidNow")}`}
                  </span>
                </span>
              )}
              {openCredit.payment_type === "credit" && (
                <span className="flex items-baseline justify-between gap-3 text-12">
                  <span style={{ color: "var(--text-secondary)" }}>{t("messages.onCredit")}</span>
                  <span className="tabular-nums">
                    {formatCurrency(Math.max(0, (openCredit.requested_amount ?? 0) - (openCredit.pay_now ?? 0)))}
                  </span>
                </span>
              )}
              {openCredit.delivery_option && (
                <span className="flex items-baseline justify-between gap-3 text-12">
                  <span style={{ color: "var(--text-secondary)" }}>{t("messages.deliveryOption")}</span>
                  <span>{openCredit.delivery_option}</span>
                </span>
              )}
              {openCredit.offer_total != null && (
                <span className="text-12 mt-1" style={{ color: "var(--brand-dark)" }}>
                  {t("messages.yourOffer")}: {formatCurrency(openCredit.offer_total)}
                </span>
              )}
            </div>

            {openCredit.status === "submitted" || openCredit.status === "offer_sent" ? (
              <>
                {error && (
                  <p className="text-11" style={{ color: "var(--error)" }} data-testid="order-error">
                    {error}
                  </p>
                )}
                {/* Two answers, nothing else. The negotiation this sheet used to carry is gone:
                    the farmer stated the products, the payment and the delivery, so the shop's
                    decision is accept or reject. */}
                <Button
                  variant="cta"
                  fullWidth
                  loading={busy}
                  onClick={() => void decideCredit(true)}
                  testId="order-accept"
                >
                  {t("messages.acceptOrder")}
                </Button>
                <Button
                  variant="outline"
                  fullWidth
                  disabled={busy}
                  onClick={() => void decideCredit(false)}
                  testId="order-reject"
                >
                  {t("messages.rejectOrder")}
                </Button>
              </>
            ) : (
              <p className="text-13" style={{ color: "var(--text-secondary)" }} data-testid="order-answered">
                {t("messages.orderAnswered")}
              </p>
            )}
          </div>
        )}

        {openVisit && (
          <div className="px-4 pb-6 flex flex-col gap-3">
            {/* The ask, as one card: whose visit this is, what it is for, and the window the
                farmer asked for. Everything the owner needs to decide sits above the fields. */}
            <div className="rounded-[var(--radius-card)] p-4 flex flex-col gap-3" style={{ background: "var(--tone-sunken)" }}>
              <div className="flex items-center gap-2.5">
                <LogoTile name={farmer.name} src={linkedCustomer?.imageUrl} size={34} />
                <div className="min-w-0 flex-1">
                  <p className="text-13 font-semibold truncate">{farmer.name}</p>
                  <p className="text-11 truncate" style={{ color: "var(--text-secondary)" }}>
                    {[farmer.village, farmer.phone].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <StatusPill status={openVisit.status} />
              </div>
              <p className="text-15 font-semibold">{openVisit.purpose}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-11" style={{ color: "var(--text-secondary)" }}>
                {openVisit.preferred_window && (
                  <span className="inline-flex items-center gap-1.5">
                    <Clock size={12} strokeWidth={1.5} />
                    {openVisit.preferred_window}
                  </span>
                )}
                <span style={{ color: "var(--text-tertiary)" }}>{formatDateTime(openVisit.created_at)}</span>
              </div>
            </div>

            {visitNeedsAssignment(openVisit, editingVisit) ? (
              <>
                {/* Who goes. A labelled field like the two under it, with a chevron: the old
                    unlabelled pill read as a disabled input, so nobody knew it could be tapped. */}
                <div className="flex flex-col gap-2">
                  <span className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
                    {t("messages.assignOfficer")}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`${base}/messages/${farmerId}/visit-officer/${openVisit.id}`, {
                        state: {
                          returnTo: `${base}/messages/${farmerId}?ask=visit:${openVisit.id}`,
                          draft: { officerId, day: visitDay, clock: visitClock, note: visitNote },
                        },
                      })
                    }
                    className="w-full h-12 rounded-[var(--radius-field)] border px-3 flex items-center gap-2.5 text-start active:opacity-70"
                    style={{
                      background: "var(--field-bg)",
                      borderColor: "var(--field-border)",
                      color: officerId ? "var(--text-primary)" : "var(--text-tertiary)",
                    }}
                    data-testid="request-pick-officer"
                  >
                    <span
                      className="flex size-7 shrink-0 items-center justify-center rounded-full"
                      style={{ background: "var(--tone-sunken)", color: "var(--text-secondary)" }}
                    >
                      <UserRound size={14} strokeWidth={1.5} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-13">
                      {officers.find((o) => o.user_id === officerId)?.name ?? t("messages.pickOfficer")}
                    </span>
                    <ChevronRight size={15} className="shrink-0" style={{ color: "var(--text-tertiary)" }} />
                  </button>
                  <p className="text-10 inline-flex items-center gap-1" style={{ color: "var(--text-tertiary)" }}>
                    <MapPin size={11} strokeWidth={1.5} />
                    {t("messages.officerGetsAddress")}
                  </p>
                </div>

                {/* When. Day on the app's calendar, time in the field beside it. */}
                <div className="flex items-end gap-2">
                  <div className="flex-1 min-w-0 flex flex-col gap-2">
                    <span className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
                      {t("messages.visitDay")}
                    </span>
                    <DateField
                      value={visitDay}
                      min={pkToday()}
                      onChange={(next) => {
                        setVisitDay(next);
                        setError("");
                      }}
                      title={t("messages.visitDay")}
                      ariaLabel={t("messages.visitDay")}
                      testId="request-visit-day"
                      className="w-full h-12 rounded-[var(--radius-field)] border border-[var(--field-border)] px-3 flex items-center justify-between gap-2 text-13 text-start active:opacity-70"
                    />
                  </div>
                  <div className="w-[122px] shrink-0 flex flex-col gap-2">
                    <span className="text-11 font-semibold tracking-wide" style={{ color: "var(--text-secondary)" }}>
                      {t("messages.visitClock")}
                    </span>
                    <TimeField
                      value={visitClock}
                      onChange={(next) => {
                        setVisitClock(next);
                        setError("");
                      }}
                      title={t("messages.visitClock")}
                      ariaLabel={t("messages.visitClock")}
                      testId="request-visit-time"
                      className="w-full h-12 rounded-[var(--radius-field)] border border-[var(--field-border)] px-3 flex items-center justify-between gap-2 text-13 text-start active:opacity-70"
                    />
                  </div>
                </div>

                <Input label={t("messages.note")} value={visitNote} onChange={(e) => setVisitNote(e.target.value)} />

                {error && (
                  <p className="text-11" style={{ color: "var(--error)" }} data-testid="visit-error">
                    {error}
                  </p>
                )}
                <Button fullWidth loading={busy} onClick={() => void submitVisit()} testId="request-schedule-visit">
                  {t("messages.scheduleVisit")}
                </Button>
                {openVisit.status === "scheduled" && (
                  <Button variant="ghost" fullWidth disabled={busy} onClick={() => setEditingVisit(false)}>
                    {t("common.cancel")}
                  </Button>
                )}
              </>
            ) : (
              <>
                {/* Once scheduled, the sheet states the plan as a settled card: who and when, at
                    a glance, before any action that moves it forward. */}
                <div className="rounded-[var(--radius-card)] p-4 flex flex-col gap-3" style={{ background: "var(--tone-card)" }}>
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex size-8 shrink-0 items-center justify-center rounded-full"
                      style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
                    >
                      <UserRound size={15} strokeWidth={1.5} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-10" style={{ color: "var(--text-tertiary)" }}>{t("messages.pickOfficer")}</p>
                      <p className="text-13 font-semibold truncate">{openVisit.assigned_name ?? t("messages.notAssigned")}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex size-8 shrink-0 items-center justify-center rounded-full"
                      style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
                    >
                      <CalendarClock size={15} strokeWidth={1.5} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-10" style={{ color: "var(--text-tertiary)" }}>{t("messages.visitTime")}</p>
                      <p className="text-13 font-semibold">
                        {openVisit.scheduled_for ? formatDateTime(openVisit.scheduled_for) : t("messages.notScheduled")}
                      </p>
                    </div>
                  </div>
                  {openVisit.owner_note && (
                    <p className="text-12 pt-3" style={{ borderTop: "1px solid var(--divider)" }}>
                      {openVisit.owner_note}
                    </p>
                  )}
                </div>

                {openVisit.status === "scheduled" && (
                  <>
                    <Button fullWidth loading={busy} onClick={() => void moveVisit("in_progress")} testId="request-visit-onway">
                      {t("messages.markOnWay")}
                    </Button>
                    <Button variant="outline" fullWidth disabled={busy} onClick={() => setEditingVisit(true)}>
                      {t("messages.changeAssignment")}
                    </Button>
                  </>
                )}
                {openVisit.status === "in_progress" && (
                  <Button fullWidth loading={busy} onClick={() => void moveVisit("completed")} testId="request-visit-done">
                    {t("messages.markVisited")}
                  </Button>
                )}
                {(openVisit.status === "completed" || openVisit.status === "cancelled") && (
                  <p className="text-13" style={{ color: "var(--text-secondary)" }}>
                    {t("messages.visitDone")}
                  </p>
                )}
                {openVisit.status !== "completed" && openVisit.status !== "cancelled" && (
                  <Button variant="ghost" fullWidth disabled={busy} onClick={() => void moveVisit("cancelled")}>
                    {t("messages.cancelVisit")}
                  </Button>
                )}
              </>
            )}

            {/* History as a rail: one dot per event, coloured by what happened, so the state of
                the visit is read down the line rather than from a row of identical ticks. The
                line stops at the newest event — a request is not a finished checklist. */}
            {openVisit.timeline.length > 0 && (
              <div className="flex flex-col gap-3 pt-3" style={{ borderTop: "1px solid var(--hairline)" }}>
                <span className="text-11 font-semibold" style={{ color: "var(--text-secondary)" }}>
                  {t("messages.timeline")}
                </span>
                <ol className="flex flex-col" data-testid="visit-timeline">
                  {openVisit.timeline.map((event, i) => {
                    const last = i === openVisit.timeline.length - 1;
                    return (
                      <li key={`${event.created_at}-${i}`} className="flex gap-2.5">
                        <span className="flex flex-col items-center pt-[5px]" aria-hidden="true">
                          <span className="size-2 rounded-full shrink-0" style={{ background: visitStatusDot(event.status) }} />
                          {!last && <span className="w-px flex-1 my-1" style={{ background: "var(--divider)" }} />}
                        </span>
                        <div className={`min-w-0 flex-1 ${last ? "" : "pb-3"}`}>
                          <p className="text-12">
                            <span className="font-semibold">{t(`messages.actor_${event.actor}`)}</span>
                            {" · "}
                            {t(`messages.statusKey_${event.status}`)}
                          </p>
                          {event.note && <p className="text-11 mt-0.5">{event.note}</p>}
                          <p className="text-10 mt-0.5" style={{ color: "var(--text-tertiary)" }}>
                            {formatDateTime(event.created_at)}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}
          </div>
        )}

        <Sheet
          open={Boolean(photoPreview)}
          title={t("messages.photoPreviewTitle")}
          onClose={discardPhoto}
        >
          {photoPreview && (
            <div className="px-4 pb-6 flex flex-col gap-3" data-testid="photo-preview">
              <img
                src={photoPreview.url}
                alt={t("messages.photoAlt")}
                className="w-full rounded-[var(--radius-card)] object-contain"
                style={{ maxHeight: 280, background: "var(--tone-sunken)" }}
              />
              <span className="text-10 text-center" style={{ color: "var(--text-tertiary)" }}>
                {t("messages.photoSize", { kb: Math.max(1, Math.round(photoPreview.bytes / 1024)) })}
              </span>
              <Input
                label={t("messages.photoCaption")}
                value={photoCaption}
                onChange={(event) => setPhotoCaption(event.target.value)}
                data-testid="photo-caption"
              />
              <Button fullWidth loading={mediaBusy} onClick={() => void sendPhoto()} testId="photo-preview-send">
                {t("messages.photoSendNow")}
              </Button>
              <Button variant="ghost" fullWidth disabled={mediaBusy} onClick={discardPhoto}>
                {t("common.cancel")}
              </Button>
            </div>
          )}
        </Sheet>

        {/* Long press on a bubble. The rows use the app's one action-sheet design: separate
            rounded cards, no heading, so this sheet matches every three-dot menu. */}
        <Sheet
          open={actionMessage !== null}
          title={t("chat.messageActions")}
          onClose={() => setActionMessage(null)}
          hideTitle
          flush
          popover
        >
          <SheetActionGroups
            groups={[
              {
                id: "message",
                title: "",
                actions: [
                  {
                    id: "copy",
                    icon: Copy,
                    title: t("chat.copy"),
                    onClick: () => {
                      if (actionMessage) void copyMessage(actionMessage);
                      setActionMessage(null);
                    },
                  },
                  {
                    id: "star",
                    icon: Star,
                    title: starred.some((row) => row.id === actionMessage?.id)
                      ? t("chat.unstar")
                      : t("chat.star"),
                    onClick: () => {
                      if (actionMessage) toggleStar(actionMessage);
                      setActionMessage(null);
                    },
                  },
                  {
                    id: "forward",
                    icon: Forward,
                    title: t("chat.forward"),
                    onClick: () => setForwardOpen(true),
                  },
                ],
              },
              {
                id: "delete",
                title: "",
                actions: [
                  {
                    id: "delete-message",
                    icon: Trash2,
                    title: t("chat.delete"),
                    danger: true,
                    onClick: () => {
                      if (actionMessage) setDeleteTarget(actionMessage);
                      setActionMessage(null);
                    },
                  },
                ],
              },
            ] as SheetActionGroup[]}
          />
        </Sheet>

        {/* Deleting is the one action that cannot be taken back, so it gets its own question
            instead of one tap in a list. */}
        <Sheet
          open={deleteTarget !== null}
          title={t("chat.deleteTitle")}
          onClose={() => setDeleteTarget(null)}
        >
          <div className="px-4 pb-6 flex flex-col gap-3">
            <p className="text-13" style={{ color: "var(--text-secondary)" }}>
              {t("chat.deleteBody")}
            </p>
            <Button
              variant="danger"
              fullWidth
              loading={deleteBusy}
              onClick={() => void deleteMessage()}
              testId="chat-delete-confirm"
            >
              {t("chat.delete")}
            </Button>
            <Button variant="ghost" fullWidth disabled={deleteBusy} onClick={() => setDeleteTarget(null)}>
              {t("common.cancel")}
            </Button>
          </div>
        </Sheet>

        {/* The kept messages, apart from the stream: the owner does not have to scroll back to
            find the promise they meant to come back to. */}
        <Sheet
          open={starsOpen}
          title={t("chat.starred")}
          onClose={() => setStarsOpen(false)}
          maxHeight="70vh"
        >
          <div className="px-4 pb-2 flex flex-col gap-2" data-testid="starred-list">
            {starred.length === 0 ? (
              <p className="text-13 py-6 text-center" style={{ color: "var(--text-secondary)" }}>
                {t("chat.noStarred")}
              </p>
            ) : (
              starred.map((row) => (
                <div
                  key={row.id}
                  className="ds-card p-3 flex items-start gap-3"
                  data-testid={`starred-${row.id}`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-13 whitespace-pre-wrap break-words" style={{ color: "var(--text-primary)" }}>
                      {row.body || t("messages.photoAttached")}
                    </p>
                    <p className="mt-1 text-10" style={{ color: "var(--text-tertiary)" }}>
                      {row.direction === "owner" ? t("chat.you") : farmer.name} · {formatDateTime(row.at)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      toggleStar({ id: row.id, body: row.body, created_at: row.at, direction: row.direction } as FarmerMessage)
                    }
                    aria-label={t("chat.unstar")}
                    className="flex size-8 shrink-0 items-center justify-center rounded-full"
                    style={{ background: "var(--surface-2)", color: "var(--brand-dark)" }}
                  >
                    <Star size={15} fill="currentColor" />
                  </button>
                </div>
              ))
            )}
          </div>
        </Sheet>

        {/* Forwarding is a send, not a copy: the person chosen receives the message in their own
            conversation, through the same RPC as typing it. */}
        <Sheet
          open={forwardOpen}
          title={t("chat.forwardTo")}
          onClose={() => {
            setForwardOpen(false);
            setActionMessage(null);
          }}
          maxHeight="70vh"
        >
          <div className="px-4 pb-2 flex flex-col gap-2">
            {threads.filter((row) => row.farmer_id !== farmerId).length === 0 ? (
              <p className="text-13 py-6 text-center" style={{ color: "var(--text-secondary)" }}>
                {t("chat.noOtherChats")}
              </p>
            ) : (
              threads
                .filter((row) => row.farmer_id !== farmerId)
                .map((row) => (
                  <button
                    key={row.farmer_id}
                    type="button"
                    disabled={forwardBusy}
                    onClick={() => void forwardTo(row.farmer_id)}
                    className="w-full min-h-14 flex items-center gap-3 rounded-[var(--radius-card)] px-3 py-2 text-start disabled:opacity-50"
                    style={{ background: "var(--tone-card)" }}
                    data-testid={`forward-${row.farmer_id}`}
                  >
                    <LogoTile name={row.name} size={38} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-13 font-semibold truncate" style={{ color: "var(--text-primary)" }}>
                        {row.name}
                      </span>
                      <span className="block text-11 truncate" style={{ color: "var(--text-secondary)" }}>
                        {row.phone}
                      </span>
                    </span>
                    <Forward size={16} style={{ color: "var(--text-tertiary)" }} />
                  </button>
                ))
            )}
          </div>
        </Sheet>

      </Sheet>
    </div>
  );
}

/** A message bubble. Mine on the inline-end, his on the start; ticks only where they mean something. */
function MessageBubble({
  message,
  file,
  undelivered = false,
  starred = false,
  onLongPress,
}: {
  message: FarmerMessage;
  file?: { kind: "voice" | "image"; duration_ms: number | null };
  /** The registry said this number has no Farmer App account: the tick becomes the error. */
  undelivered?: boolean;
  starred?: boolean;
  /** Opens the copy / star / forward sheet. A long press, not a tap: a tap is for reading. */
  onLongPress?: () => void;
}) {
  const t = useT();
  const mine = message.direction === "owner";
  const pressTimer = useRef<number | null>(null);
  const pressStart = useRef<{ x: number; y: number } | null>(null);

  function cancelPress() {
    if (pressTimer.current !== null) {
      window.clearTimeout(pressTimer.current);
      pressTimer.current = null;
    }
    pressStart.current = null;
  }

  function beginPress(x: number, y: number) {
    if (!onLongPress) return;
    pressStart.current = { x, y };
    pressTimer.current = window.setTimeout(() => {
      pressTimer.current = null;
      onLongPress();
    }, 450);
  }

  function movePress(x: number, y: number) {
    const start = pressStart.current;
    if (!start) return;
    // A finger that travels is scrolling the transcript, not holding a message.
    if (Math.abs(x - start.x) > 8 || Math.abs(y - start.y) > 8) cancelPress();
  }

  return (
    <div
      className={`flex chat-bubble-in ${mine ? "chat-bubble-in--mine justify-end" : "chat-bubble-in--theirs justify-start"}`}
      data-testid={`message-${message.id}`}
      onTouchStart={(event) => {
        const touch = event.touches[0];
        if (touch) beginPress(touch.clientX, touch.clientY);
      }}
      onTouchMove={(event) => {
        const touch = event.touches[0];
        if (touch) movePress(touch.clientX, touch.clientY);
      }}
      onTouchEnd={cancelPress}
      onTouchCancel={cancelPress}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse") beginPress(event.clientX, event.clientY);
      }}
      onPointerMove={(event) => {
        if (event.pointerType === "mouse") movePress(event.clientX, event.clientY);
      }}
      onPointerUp={cancelPress}
      onPointerLeave={cancelPress}
      onContextMenu={(event) => {
        if (!onLongPress) return;
        event.preventDefault();
        onLongPress();
      }}
    >
      <div
        className="relative max-w-[82%] px-3 py-2"
        style={{
          background: mine ? "var(--chat-mine)" : "var(--tone-card)",
          color: "var(--text-primary)",
          // The reference shape: one fully rounded body. The tail is drawn behind it, below the
          // corner, so the outline stays a single continuous shape instead of a patch on the side.
          borderRadius: 16,
        }}
      >
        {file?.kind === "voice" ? (
          <VoiceNote messageId={message.id} durationMs={file.duration_ms} mine={mine} />
        ) : file?.kind === "image" ? (
          <PhotoMessage messageId={message.id} mine={mine} />
        ) : null}
        {message.body.trim() ? (
          <p className="text-14 whitespace-pre-wrap break-words">{message.body}</p>
        ) : null}
        <span className="mt-1 flex items-center justify-end gap-1 text-10" style={{ color: "var(--text-tertiary)" }}>
          {starred && <Star size={10} fill="currentColor" style={{ color: "var(--brand-dark)" }} />}
          {mine && message.channel === "whatsapp" && <span>{t("messages.viaWhatsapp")}</span>}
          <span>{formatTime(message.created_at)}</span>
          {mine &&
            (undelivered ? (
              <>
                <span style={{ color: "var(--error)" }}>{t("chat.notOnApp")}</span>
                <AlertCircle size={12} style={{ color: "var(--error)" }} />
              </>
            ) : message.delivered_to_app_at ? (
              <CheckCheck size={12} className="ds-check-pop" style={{ color: "var(--brand-dark)" }} />
            ) : (
              <Check size={12} />
            ))}
        </span>
      </div>
    </div>
  );
}

/** A credit ask as a bubble: what he asked, what the shop offered, and where it stands. */
function CreditCard({ request, onOpen }: { request: CreditRequest; onOpen: () => void }) {
  const t = useT();
  const amount = request.offer_total ?? request.requested_amount ?? 0;
  const open = request.status === "submitted";
  const lines = request.request_lines ?? [];
  return (
    <div className="flex justify-center">
      <button
        type="button"
        onClick={onOpen}
        className="w-full flex flex-col text-start overflow-hidden ds-pressable"
        style={{
          background: "var(--tone-card)",
          borderRadius: 18,
          border: "1px solid var(--hairline)",
          color: "var(--text-primary)",
        }}
        data-testid={`chat-credit-${request.id}`}
      >
        {/* Header: the kind, who asked, and where it stands. */}
        <span
          className="flex items-center gap-2.5 px-3.5 pt-3 pb-2.5"
          style={{ borderBottom: "1px solid var(--hairline)" }}
        >
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-[10px]"
            style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
          >
            <Wallet size={15} strokeWidth={1.5} />
          </span>
          <span className="min-w-0 flex-1 flex flex-col">
            <span className="text-12 font-semibold truncate">{t("messages.creditRequest")}</span>
            <span className="text-10" style={{ color: "var(--text-tertiary)" }}>
              {t("messages.fromFarmer")}
            </span>
          </span>
          <StatusPill status={request.status} />
        </span>

        {/* The ask itself: the number is the headline, the goods are the evidence. */}
        <span className="flex flex-col gap-2.5 px-3.5 py-3">
          <span className="flex items-baseline justify-between gap-3">
            <span className="text-22 font-bold tabular-nums leading-none">{formatCurrency(amount)}</span>
            {request.offer_total != null && request.requested_amount != null && (
              <span className="text-10 text-end" style={{ color: "var(--text-tertiary)" }}>
                {t("messages.farmerAsked")} {formatCurrency(request.requested_amount)}
              </span>
            )}
          </span>

          {lines.length > 0 && (
            <span
              className="flex flex-col gap-1.5 rounded-[12px] px-2.5 py-2"
              style={{ background: "var(--tone-sunken)" }}
            >
              {lines.slice(0, 4).map((line, index) => (
                <span key={index} className="flex items-center justify-between gap-3 text-12">
                  <span className="truncate">
                    {line.name ?? t("messages.creditRequest")}
                    {line.qty != null && ` × ${line.qty}${line.unit ? ` ${line.unit}` : ""}`}
                  </span>
                  {line.price != null && (
                    <span className="tabular-nums shrink-0" style={{ color: "var(--text-secondary)" }}>
                      {formatCurrency(line.price)}
                    </span>
                  )}
                </span>
              ))}
              {lines.length > 4 && (
                <span className="text-11" style={{ color: "var(--text-tertiary)" }}>
                  +{lines.length - 4} {t("messages.moreProducts")}
                </span>
              )}
            </span>
          )}

          {request.payment_type && (
            <span className="flex flex-wrap items-center gap-1.5">
              <span
                className="rounded-full px-2 py-0.5 text-10 font-medium"
                style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
              >
                {request.payment_type === "full" ? t("messages.fullPayment") : t("messages.creditPayment")}
              </span>
              {request.payment_type !== "full" && (
                <span className="text-10" style={{ color: "var(--text-secondary)" }}>
                  {t("messages.paidNow")} {formatCurrency(request.pay_now ?? 0)} · {t("messages.onCredit")}{" "}
                  {formatCurrency(Math.max(0, amount - (request.pay_now ?? 0)))}
                </span>
              )}
            </span>
          )}

          {request.requested_note && (
            <span className="text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              “{request.requested_note}”
            </span>
          )}
        </span>

        {/* Footer: an open ask is a job; an answered one says what was decided. */}
        {open ? (
          <span
            className="flex items-center justify-between px-3.5 py-2.5 text-11 font-semibold"
            style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
          >
            {t("messages.answer")}
            <ChevronRight size={14} />
          </span>
        ) : (
          <span
            className="px-3.5 py-2.5 text-11"
            style={{ borderTop: "1px solid var(--hairline)", color: "var(--text-tertiary)" }}
          >
            {t(`messages.status_${request.status}`)}
          </span>
        )}
      </button>
    </div>
  );
}

/** A visit ask as a bubble: why he wants an officer, and who is going. */
function VisitCard({ visit, onOpen }: { visit: VisitRequest; onOpen: () => void }) {
  const t = useT();
  const open = visit.status === "requested";
  return (
    <div className="flex justify-center">
      <button
        type="button"
        onClick={onOpen}
        className="w-full flex flex-col text-start overflow-hidden ds-pressable"
        style={{
          background: "var(--tone-card)",
          borderRadius: 18,
          border: "1px solid var(--hairline)",
          color: "var(--text-primary)",
        }}
        data-testid={`chat-visit-${visit.id}`}
      >
        <span
          className="flex items-center gap-2.5 px-3.5 pt-3 pb-2.5"
          style={{ borderBottom: "1px solid var(--hairline)" }}
        >
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-[10px]"
            style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
          >
            <CalendarClock size={15} strokeWidth={1.5} />
          </span>
          <span className="min-w-0 flex-1 flex flex-col">
            <span className="text-12 font-semibold truncate">{t("messages.visitRequest")}</span>
            <span className="text-10" style={{ color: "var(--text-tertiary)" }}>
              {t("messages.fromFarmer")}
            </span>
          </span>
          <StatusPill status={visit.status} />
        </span>

        <span className="flex flex-col gap-2.5 px-3.5 py-3">
          <span className="text-15 font-semibold leading-snug">{visit.purpose}</span>
          <span className="flex flex-col gap-1.5 rounded-[12px] px-2.5 py-2" style={{ background: "var(--tone-sunken)" }}>
            {visit.preferred_window && (
              <span className="inline-flex items-center gap-1.5 text-12" style={{ color: "var(--text-secondary)" }}>
                <Clock size={12} strokeWidth={1.5} />
                {visit.preferred_window}
              </span>
            )}
            {(visit.assigned_name || visit.scheduled_for) && (
              <span className="inline-flex items-center gap-1.5 text-12" style={{ color: "var(--text-secondary)" }}>
                <UserRound size={12} strokeWidth={1.5} />
                {[visit.assigned_name, visit.scheduled_for ? formatDateTime(visit.scheduled_for) : null]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            )}
            {!visit.preferred_window && !visit.assigned_name && !visit.scheduled_for && (
              <span className="text-11" style={{ color: "var(--text-tertiary)" }}>
                {t("messages.visitNoWindow")}
              </span>
            )}
          </span>
        </span>

        {open ? (
          <span
            className="flex items-center justify-between px-3.5 py-2.5 text-11 font-semibold"
            style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
          >
            {t("messages.answer")}
            <ChevronRight size={14} />
          </span>
        ) : (
          <span
            className="px-3.5 py-2.5 text-11"
            style={{ borderTop: "1px solid var(--hairline)", color: "var(--text-tertiary)" }}
          >
            {t(`messages.status_${visit.status}`)}
          </span>
        )}
      </button>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const t = useT();
  const style: CSSProperties =
    status === "accepted" || status === "completed"
      ? { background: "var(--brand-light)", color: "var(--brand-dark)" }
      : status === "declined" || status === "cancelled"
        ? { background: "var(--muted)", color: "var(--text-secondary)" }
        : { background: "var(--warning-bg)", color: "var(--text-primary)" };
  return (
    <span className="ms-auto shrink-0 px-2 py-0.5 rounded-full text-10 font-medium whitespace-nowrap" style={style}>
      {t(`messages.status_${status}`)}
    </span>
  );
}

function visitNeedsAssignment(visit: VisitRequest, editing: boolean): boolean {
  return visit.status === "requested" || (visit.status === "scheduled" && editing);
}

/** The colour of one point on the visit's rail: what happened, not just that something did. */
function visitStatusDot(status: string): string {
  if (status === "requested") return "var(--warning-border)";
  if (status === "scheduled") return "var(--brand-dark)";
  if (status === "in_progress") return "var(--brand)";
  if (status === "completed") return "var(--success)";
  return "var(--text-tertiary)";
}

/** One message this phone has kept, with enough of it to read outside the stream. */
interface StarredMessage {
  id: string;
  body: string;
  at: string;
  direction: string;
}

const starStorageKey = (farmerId: string) => `agrishop.chat.starred.${farmerId}`;

function readStarred(farmerId: string): StarredMessage[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(starStorageKey(farmerId)) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((row): row is StarredMessage => Boolean(row) && typeof row.id === "string");
  } catch {
    return [];
  }
}

function writeStarred(farmerId: string, rows: StarredMessage[]) {
  try {
    localStorage.setItem(starStorageKey(farmerId), JSON.stringify(rows));
  } catch {
    // A full or disabled store loses the bookmark, not the message.
  }
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function dayLabel(iso: string, t: TranslateFn): string {
  const date = new Date(iso);
  const now = new Date();
  if (dayKey(iso) === dayKey(now.toISOString())) return t("messages.dateToday");
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (dayKey(iso) === dayKey(yesterday.toISOString())) return t("messages.dateYesterday");
  return formatDate(iso);
}
