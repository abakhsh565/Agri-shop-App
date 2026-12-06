import { create } from "zustand";
import { supabase } from "@/lib/supabase";
import { openLiveChannel, type LiveChannelHandle } from "@/lib/liveSync";
import { prepareChatImage, uploadChatMedia, type ChatMediaMeta } from "@/lib/chatMedia";

/**
 * The branch's live channel. The database broadcasts a message, a credit move and a visit move to
 * `shop:<shop_id>` in the same transaction that writes it (0339), and an active member of that
 * shop is the only subscriber the channel's policy admits. One channel per open screen: a second
 * subscriber replaces the first rather than stacking listeners.
 */
let shopChannel: { shopId: string; handle: LiveChannelHandle } | null = null;

/**
 * Farmer conversations: the store behind the Messages tab.
 *
 * WHY A STORE AND NOT `useEffect` IN THE SCREEN. The list, the thread and the four actions all
 * read the same server shapes, and a second screen (the thread) opens from the first. Keeping the
 * shapes here means the RPC contract is written down once, and the screens stay presentation.
 *
 * WHAT IT DOES NOT DO. It does not decide who may act: every call goes to a SECURITY DEFINER RPC
 * that re-reads the caller's membership from the session. It does not invent a delivery either —
 * `send` returns what the server actually recorded, and the screen says that.
 */

export interface FarmerThreadRow {
  farmer_id: string;
  name: string;
  phone: string;
  village: string | null;
  app_ready: boolean;
  last_message: string | null;
  last_message_at: string | null;
  unread_count: number;
  open_requests: number;
  open_visits: number;
}

export interface FarmerMessage {
  id: string;
  direction: "owner" | "farmer";
  channel: "app" | "whatsapp";
  body: string;
  delivered_to_app_at: string | null;
  created_at: string;
}

export interface FarmerRequestLine {
  name?: string;
  qty?: number;
  unit?: string;
  price?: number;
  /** Present when the farmer app sends the catalogue id; the precise match on a product page. */
  product_id?: string;
}

export interface CreditRequest {
  id: string;
  status: "submitted" | "offer_sent" | "accepted" | "declined" | "cancelled";
  requested_amount: number | null;
  requested_note: string | null;
  /** The products the farmer picked in the app; one or more, same shape as offer_lines. */
  request_lines: FarmerRequestLine[] | null;
  /** How he said he will pay. Null on a request made before 0373. */
  payment_type: "full" | "credit" | null;
  /** What he pays at the counter now; the rest is the credit part. */
  pay_now: number | null;
  /** The delivery he picked in the app (e.g. Standard). */
  delivery_option: string | null;
  offer_lines: FarmerRequestLine[] | null;
  offer_total: number | null;
  offer_due_on: string | null;
  offer_note: string | null;
  revision: number;
  created_at: string;
  decided_at: string | null;
}

/**
 * One open Farmer App order for a product, with the farmer already resolved by the server.
 *
 * The product page shows these before the owner answers: the request carries a total and may
 * contain other products, so the same order can appear on more than one product page. The
 * answer is still the conversation's one-tap decision, never a second approval path.
 */
export interface ProductFarmerRequest extends CreditRequest {
  farmer_id: string;
  farmer_name: string;
  farmer_phone: string;
  farmer_village: string | null;
}

export interface VisitRequest {
  id: string;
  status: "requested" | "scheduled" | "in_progress" | "completed" | "cancelled";
  purpose: string;
  preferred_window: string | null;
  assigned_to: string | null;
  assigned_name: string | null;
  scheduled_for: string | null;
  owner_note: string | null;
  created_at: string;
  timeline: Array<{ status: string; actor: string; note: string | null; created_at: string }>;
}

export interface FarmerThread {
  /**
   * The branch this conversation belongs to. Two branches of one business have two separate
   * threads with the same farmer, and this is what tells them apart on screen (0338).
   */
  shop?: {
    id: string;
    name: string;
    city: string | null;
    address: string | null;
    latitude: number | null;
    longitude: number | null;
  };
  farmer: {
    id: string;
    name: string;
    phone: string;
    village: string | null;
    latitude: number | null;
    longitude: number | null;
    app_ready: boolean;
    whatsapp_opted_in: boolean;
    since: string;
  };
  messages: FarmerMessage[];
  requests: CreditRequest[];
  visits: VisitRequest[];
}

export interface AssignableOfficer {
  user_id: string;
  name: string;
  role: string;
}

/**
 * One thing genuinely waiting on the owner: an ask with no offer, a visit with no officer.
 * The Messages screen's queue and the dashboard count read the same RPC, so they cannot disagree.
 */
export interface FarmerAction {
  farmer_id: string;
  farmer_name: string;
  farmer_phone: string;
  farmer_village: string | null;
  kind: "credit" | "visit";
  ref_id: string;
  status: string;
  amount: number | null;
  purpose: string | null;
  scheduled_for: string | null;
  created_at: string;
}

/** A visit assigned to the signed-in employee, with only what a field visit needs. */
export interface MyVisit {
  id: string;
  farmer_id: string;
  farmer_name: string;
  farmer_phone: string;
  farmer_village: string | null;
  status: "scheduled" | "in_progress";
  purpose: string;
  preferred_window: string | null;
  scheduled_for: string | null;
  owner_note: string | null;
  created_at: string;
}

interface FarmerMessagesState {
  threads: FarmerThreadRow[];
  threadsLoading: boolean;
  thread: FarmerThread | null;
  threadLoading: boolean;
  actions: FarmerAction[];
  actionsLoading: boolean;
  myVisits: MyVisit[];
  myVisitsLoading: boolean;
  /** Files in the open conversation, by message id. Empty for a text-only thread. */
  media: Record<string, ChatMediaMeta>;

  loadThreads: (search?: string) => Promise<void>;
  /** `markRead: false` opens the record without consuming the conversation's unread count. */
  loadThread: (farmerId: string, options?: { markRead?: boolean }) => Promise<void>;
  /** Open Farmer App orders that name one product, for the product's own detail screen. */
  loadProductRequests: (productId: string) => Promise<ProductFarmerRequest[]>;
  loadActions: () => Promise<void>;
  loadMyVisits: () => Promise<void>;
  registerFarmer: (input: { phone: string; name: string; village?: string }) => Promise<string>;
  /** Issue (or rotate) this farmer's app credential. The plaintext is returned once. */
  issueFarmerToken: (farmerId: string) => Promise<string>;
  /** The shop's printed farmer code, made on first look and stable afterwards. */
  shopJoinCode: () => Promise<{ code: string; shop_name: string }>;
  send: (farmerId: string, body: string, via: "app" | "whatsapp") => Promise<{ delivered_to_app: boolean }>;
  /** Close one conversation and remove the person from the Messages list. Customer rows stay. */
  deleteChat: (farmerId: string) => Promise<void>;
  removeMessage: (farmerId: string, messageId: string) => Promise<void>;
  /** Correct a request only while the shop has not answered it yet (enforced by the RPC). */
  updateRequest: (
    kind: "credit" | "visit",
    id: string,
    input: { amount?: number | null; note?: string | null; purpose?: string | null },
  ) => Promise<void>;
  /** Withdraw a request only while it is still untouched (enforced by the RPC). */
  deleteRequest: (kind: "credit" | "visit", id: string) => Promise<void>;
  /** Record a voice note: upload the bytes, then let the server write the message. */
  sendVoice: (farmerId: string, blob: Blob, mimeType: string, durationMs: number) => Promise<void>;
  /** Send a photo, with an optional caption. */
  sendImage: (farmerId: string, file: File | Blob, caption?: string) => Promise<void>;
  /** The conversation's files, keyed by message id. Called with the thread. */
  loadMedia: (farmerId: string) => Promise<void>;
  markRead: (farmerId: string) => Promise<void>;
  /**
   * The shop's answer, in one tap: accept or reject the order the farmer sent.
   *
   * There is no offer to compose any more — the farmer already stated the products, the payment
   * and the delivery, so the dealer's decision is one word. The server writes the answer into the
   * conversation, which is what tells the farmer and rings his phone (0329/0373).
   */
  decideRequest: (requestId: string, accept: boolean) => Promise<void>;
  scheduleVisit: (input: {
    visitId: string;
    employeeId: string;
    scheduledFor: string;
    note?: string | null;
  }) => Promise<void>;
  advanceVisit: (visitId: string, status: string, note?: string | null) => Promise<void>;
  listOfficers: () => Promise<AssignableOfficer[]>;
  /**
   * Listen to the branch's own conversation. Resolves to the screen's own stop function, so a
   * screen that closes can only ever tear down the channel it opened — never the one the screen
   * replacing it just subscribed.
   */
  subscribeShop: (
    shopId: string,
    onChange: (event: "message" | "request" | "visit" | "resync") => void,
  ) => Promise<() => Promise<void>>;
}

function fail(error: { message: string } | null): never {
  throw new Error(error?.message ?? "UNKNOWN");
}

/**
 * The idempotency key for one composed message, held briefly so a retry is the same send.
 *
 * A new tap on send after the minute is a new message on purpose: the shop can legitimately say
 * "ok" twice, and a key that never expired would swallow the second one.
 */
const recentSends = new Map<string, { id: string; at: number }>();
const SEND_KEY_TTL_MS = 60_000;

function newClientId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // A WebView old enough to lack randomUUID still needs a unique-enough key, not cryptography.
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function clientKeyFor(farmerId: string, body: string, via: string): string {
  const key = `${farmerId}|${via}|${body}`;
  const now = Date.now();
  for (const [k, v] of recentSends) if (now - v.at > SEND_KEY_TTL_MS) recentSends.delete(k);
  const kept = recentSends.get(key);
  if (kept) {
    kept.at = now;
    return kept.id;
  }
  const id = newClientId();
  recentSends.set(key, { id, at: now });
  return id;
}

export const useFarmerMessagesStore = create<FarmerMessagesState>((set, get) => ({
  threads: [],
  threadsLoading: false,
  thread: null,
  threadLoading: false,
  actions: [],
  actionsLoading: false,
  myVisits: [],
  media: {},
  myVisitsLoading: false,

  async loadProductRequests(productId) {
    const { data, error } = await supabase.rpc("get_product_farmer_requests", {
      p_product_id: productId,
    });
    if (error) fail(error);
    return (data ?? []) as ProductFarmerRequest[];
  },

  async loadThreads(search) {
    set({ threadsLoading: true });
    try {
      const { data, error } = await supabase.rpc("list_farmer_threads", {
        p_search: search?.trim() ? search.trim() : null,
      });
      if (error) fail(error);
      set({ threads: (data as FarmerThreadRow[]) ?? [] });
    } finally {
      set({ threadsLoading: false });
    }
  },

  async loadThread(farmerId, options) {
    set({ threadLoading: true });
    try {
      const { data, error } = await supabase.rpc("get_farmer_thread", { p_farmer_id: farmerId });
      if (error) fail(error);
      set({ thread: (data as FarmerThread) ?? null, media: {} });
      if (options?.markRead !== false) await get().markRead(farmerId);
      // Files are read once per open thread, not once per message.
      await get().loadMedia(farmerId);
    } finally {
      set({ threadLoading: false });
    }
  },

  async loadActions() {
    set({ actionsLoading: true });
    try {
      const { data, error } = await supabase.rpc("list_farmer_actions");
      if (error) fail(error);
      set({ actions: (data as FarmerAction[]) ?? [] });
    } finally {
      set({ actionsLoading: false });
    }
  },

  async loadMyVisits() {
    set({ myVisitsLoading: true });
    try {
      const { data, error } = await supabase.rpc("list_my_farmer_visits");
      if (error) fail(error);
      set({ myVisits: (data as MyVisit[]) ?? [] });
    } finally {
      set({ myVisitsLoading: false });
    }
  },

  async registerFarmer(input) {
    const { data, error } = await supabase.rpc("register_farmer", {
      p_phone: input.phone,
      p_name: input.name,
      p_village: input.village?.trim() ? input.village.trim() : null,
    });
    if (error) fail(error);
    return String((data as { id: string }).id);
  },

  async issueFarmerToken(farmerId) {
    const { data, error } = await supabase.rpc("issue_farmer_app_token", { p_farmer_id: farmerId });
    if (error) fail(error);
    return String(data);
  },

  async shopJoinCode() {
    const { data, error } = await supabase.rpc("shop_farmer_join_code");
    if (error) fail(error);
    return data as { code: string; shop_name: string };
  },

  async send(farmerId, body, via) {
    /*
     * ONE KEY PER MESSAGE, REUSED ON A RETRY.
     *
     * A drop mid-send is indistinguishable from a drop mid-answer: the row may be on the server
     * and the reply lost on the way back. Retrying with a fresh key would then write the message
     * twice and ring the farmer's phone twice — so the key is generated once per composed text and
     * kept for a minute. A second tap on "send" for the same sentence is the same message; a
     * genuinely new "ok" a minute later is a new one.
     */
    const key = clientKeyFor(farmerId, body, via);
    let lastError: { message: string } | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { data, error } = await supabase.rpc("send_farmer_message", {
        p_farmer_id: farmerId,
        p_body: body,
        p_via: via,
        p_client_id: key,
      });
      if (!error) return data as { delivered_to_app: boolean };
      lastError = error;
      // A refusal is an answer, not a network failure: retrying it only delays the message to the
      // owner that the number is not on the app.
      if (/^(VALIDATION|NOT_FOUND|NOT_AUTHORIZED|FORBIDDEN)/.test(error.message)) fail(error);
      if (attempt < 2) await new Promise((resolve) => window.setTimeout(resolve, 500 * 2 ** attempt));
    }
    fail(lastError);
  },

  async deleteChat(farmerId) {
    const { error } = await supabase.rpc("delete_farmer_chat", { p_farmer_id: farmerId });
    if (error) fail(error);
    set({
      threads: get().threads.filter((row) => row.farmer_id !== farmerId),
      thread: get().thread?.farmer.id === farmerId ? null : get().thread,
    });
  },

  async removeMessage(farmerId, messageId) {
    const { error } = await supabase.rpc("delete_farmer_message", { p_message_id: messageId });
    if (error) fail(error);
    // The transcript is the server's answer, not a local splice: reload it so a delete the server
    // refused cannot look like a delete on this phone.
    await get().loadThread(farmerId, { markRead: false });
  },

  async updateRequest(kind, id, input) {
    const { error } = await supabase.rpc("update_pending_farmer_request", {
      p_kind: kind,
      p_id: id,
      p_amount: input.amount ?? null,
      p_note: input.note ?? null,
      p_purpose: input.purpose ?? null,
    });
    if (error) fail(error);
  },

  async deleteRequest(kind, id) {
    const { error } = await supabase.rpc("delete_pending_farmer_request", {
      p_kind: kind,
      p_id: id,
    });
    if (error) fail(error);
  },

  async sendVoice(farmerId, blob, mimeType, durationMs) {
    const uploaded = await uploadChatMedia({
      farmerId,
      kind: "voice",
      bytes: blob,
      mimeType,
      durationMs,
    });
    const { error } = await supabase.rpc("send_farmer_attachment", {
      p_farmer_id: farmerId,
      p_kind: "voice",
      p_storage_path: uploaded.storage_path,
      p_mime_type: mimeType,
      p_size_bytes: uploaded.size_bytes,
      p_duration_ms: Math.round(durationMs),
      p_body: null,
    });
    if (error) fail(error);
    await get().loadThread(farmerId, { markRead: false });
  },

  async sendImage(farmerId, file, caption) {
    // The upload is the compressed file, never the camera original: the receiver is the farmer app
    // on a rural connection, and 400 KB is the agreed ceiling.
    const prepared = await prepareChatImage(
      file instanceof File
        ? file
        : new File([file as Blob], "photo.jpg", { type: file.type || "image/jpeg" }),
    );
    const mimeType = prepared.file.type || "image/jpeg";
    const uploaded = await uploadChatMedia({
      farmerId,
      kind: "image",
      bytes: prepared.file,
      mimeType,
    });
    const { error } = await supabase.rpc("send_farmer_attachment", {
      p_farmer_id: farmerId,
      p_kind: "image",
      p_storage_path: uploaded.storage_path,
      p_mime_type: mimeType,
      p_size_bytes: uploaded.size_bytes,
      p_duration_ms: null,
      p_body: caption?.trim() ? caption.trim() : null,
    });
    if (error) fail(error);
    await get().loadThread(farmerId, { markRead: false });
  },

  async loadMedia(farmerId) {
    const { data, error } = await supabase.rpc("get_farmer_media", { p_farmer_id: farmerId });
    // A thread without files is the normal case, not an error to show: 0325-era conversations
    // simply have none until 0336 is applied.
    if (error) {
      set({ media: {} });
      return;
    }
    const list = (data as ChatMediaMeta[] | null) ?? [];
    set({ media: Object.fromEntries(list.map((item) => [item.message_id, item])) });
  },

  async markRead(farmerId) {
    await supabase.rpc("mark_farmer_thread_read", { p_farmer_id: farmerId });
  },

  async decideRequest(requestId, accept) {
    const { error } = await supabase.rpc("decide_farmer_credit_request", {
      p_request_id: requestId,
      p_accept: accept,
      p_note: null,
    });
    if (error) fail(error);
  },

  async scheduleVisit(input) {
    const { error } = await supabase.rpc("schedule_farmer_visit", {
      p_visit_id: input.visitId,
      p_employee_id: input.employeeId,
      p_scheduled: input.scheduledFor,
      p_note: input.note ?? null,
    });
    if (error) fail(error);
  },

  async advanceVisit(visitId, status, note) {
    const { error } = await supabase.rpc("advance_farmer_visit", {
      p_visit_id: visitId,
      p_status: status,
      p_note: note ?? null,
    });
    if (error) fail(error);
  },

  async listOfficers() {
    const { data, error } = await supabase.rpc("list_assignable_officers");
    if (error) fail(error);
    return (data as AssignableOfficer[]) ?? [];
  },

  async subscribeShop(shopId, onChange) {
    // One channel at a time: the previous screen's is closed before this one opens.
    if (shopChannel) {
      const previous = shopChannel;
      shopChannel = null;
      await previous.handle.close();
    }
    if (!shopId) return async () => undefined;

    /*
     * The socket is now expected to die — backgrounded, out of signal, or with an expired token —
     * and to come back on its own. Every reconnect reads the conversation once ("resync"), so the
     * gap is filled from the server rather than left to the poll. The poll stays: two paths that
     * agree are what makes "a message is never lost" a property instead of a hope.
     */
    const handle = openLiveChannel({
      createClient: () => supabase,
      topic: `shop:${shopId}`,
      config: { private: true, broadcast: { self: false } },
      events: ["message", "request", "visit"],
      onEvent: (event) => onChange(event as "message" | "request" | "visit" | "resync"),
    });
    shopChannel = { shopId, handle };

    return async () => {
      if (shopChannel?.handle === handle) shopChannel = null;
      await handle.close();
    };
  },
}));
