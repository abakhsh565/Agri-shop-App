/**
 * Reminder groups and credit limit requests — read and written in the database.
 *
 * WHY THEY MOVED. Both features once lived in localStorage because the tables they needed were
 * believed missing. They are not: `reminder_configs` carries `group_id`/`group_name` (0060, checked
 * by 0228) and `credit_limit_requests` exists with its review columns (0060). A second copy on the
 * device meant a group or a request was visible to one browser only, was lost when that browser
 * cleared its storage, and could be approved against a customer limit with no request row left
 * behind. Every write below is a database write; a failed write throws instead of inventing a row.
 *
 * The device cache is a mirror of the last confirmed read. It is never written before the database
 * accepts the row, and it is never the answer when the database could not be asked.
 */

import { supabase } from "@/lib/supabase";
import { useAuthStore } from "@/stores/authStore";
import type { ReminderConfig } from "@/types";
import { tNow } from "@/lib/i18n";
import { resolveImageUrl } from "@/lib/storage";

/**
 * Both of the registries below hold rows that belong to exactly one shop — a reminder group is
 * a set of THIS shop's customers, a credit request is THIS shop's customer's limit — and both
 * used to live under a single key for the whole device. An account that works in more than one
 * shop then saw one shop's groups and requests while the app was reading the other's customers,
 * which is the same wrong-tenant render the zustand resets exist to prevent. The tenant is part
 * of the key for the same reason it is part of the cache owner in `localCache`: a row must not
 * be reachable from a shop it does not belong to.
 */
function shopScopedKey(base: string): string {
  return `${base}:${useAuthStore.getState().user?.tenantId ?? "none"}`;
}

// ── Types ──

export interface LocalGroupEntry {
  id: string;
  name: string;
  config: {
    enabled: boolean;
    startDays: number;
    anchor: string;
    repeatType: string;
    intervalN: number;
    intervalUnit: string;
    escalation: any[];
    ends: string;
    endsDate: string | null;
    endsCount: number;
  };
  customerIds: string[];
  createdAt: string;
}

export interface LocalCreditRequest {
  id: string;
  customerId: string;
  customerName: string;
  requestedBy: string;
  currentLimit: number;
  requestedLimit: number;
  /** What the owner actually granted — can differ from `requestedLimit` (0251). */
  approvedLimit: number | null;
  status: "pending" | "approved" | "rejected";
  reviewedBy: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  reason: string;
  createdAt: string;
}

// ── Reminder groups — the database is the registry ──
//
// A group IS its rows. `reminder_configs.group_id` and `.group_name` name the customers a group
// holds (0060, verified present by 0228), so the list reads back on any device, in any browser.
// It used to have a second copy in localStorage because those columns were believed missing: a
// group then lived on one browser only, and a cleared cache or another device showed a different
// set of groups for the same shop. Nothing below writes a group outside the database.
//
// The name and settings are copied onto every row of a group, which is what the columns are for:
// a row read on its own still knows which group it belongs to and how it behaves.

const GROUP_COLUMNS =
  "group_id, group_name, customer_id, enabled, start_days, anchor, repeat_type, interval_n, " +
  "interval_unit, escalation, ends, ends_date, ends_count, created_at";

function groupConfigFromRow(row: {
  enabled: boolean | null;
  start_days: number | null;
  anchor: string | null;
  repeat_type: string | null;
  interval_n: number | null;
  interval_unit: string | null;
  escalation: unknown;
  ends: string | null;
  ends_date: string | null;
  ends_count: number | null;
}) {
  return {
    enabled: row.enabled ?? false,
    startDays: Number(row.start_days ?? 0),
    anchor: row.anchor ?? "purchase",
    repeatType: row.repeat_type ?? "once",
    intervalN: Number(row.interval_n ?? 1),
    intervalUnit: row.interval_unit ?? "day",
    escalation: row.escalation ?? [],
    ends: row.ends ?? "never",
    endsDate: row.ends_date ?? null,
    endsCount: Number(row.ends_count ?? 0),
  };
}

/** The group's own id. `randomUUID` is in every browser this app runs in; the fallback is a name. */
function newGroupId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `grp-${Date.now()}`;
}

function configPayloadOf(config: ReminderConfig) {
  return {
    enabled: config.enabled,
    start_days: config.startDays,
    anchor: config.anchor,
    repeat_type: config.repeat,
    interval_n: config.intervalN,
    interval_unit: config.intervalUnit,
    escalation: config.escalation,
    ends: config.ends,
    ends_date: config.endsDate || null,
    ends_count: config.endsCount,
  };
}

/** Save a group: one insert, and each row carries the group's id and name. */
export async function saveLocalGroup(
  config: ReminderConfig,
  customerIds: string[],
  groupName: string,
): Promise<void> {
  if (customerIds.length === 0) return;
  const groupId = newGroupId();
  const { error } = await supabase.from("reminder_configs").insert(
    customerIds.map((customerId) => ({
      customer_id: customerId,
      group_id: groupId,
      group_name: groupName,
      ...configPayloadOf(config),
      updated_at: new Date().toISOString(),
    })),
  );
  if (error) throw error;
}

/** Every group in this shop, rebuilt from its rows. */
export async function loadLocalGroups(): Promise<
  Array<{
    id: string;
    name: string;
    createdAt: string;
    customerCount: number;
    customers: Array<{
      id: string;
      name: string;
      outstandingBalance: number;
      dueDate: string | null;
      imageUrl?: string;
    }>;
    config: ReturnType<typeof groupConfigFromRow>;
  }>
> {
  const { data, error } = await supabase
    .from("reminder_configs")
    .select(GROUP_COLUMNS)
    .not("group_id", "is", null)
    .order("created_at", { ascending: true });
  if (error || !data) return [];

  const byGroup = new Map<
    string,
    { id: string; name: string; createdAt: string; customerIds: Set<string>; row: Record<string, any> }
  >();
  for (const row of data as Record<string, any>[]) {
    const id = String(row.group_id);
    const existing = byGroup.get(id);
    if (!existing) {
      byGroup.set(id, {
        id,
        name: row.group_name ?? "",
        createdAt: row.created_at,
        customerIds: new Set(row.customer_id ? [row.customer_id] : []),
        row,
      });
    } else if (row.customer_id) {
      existing.customerIds.add(row.customer_id);
    }
  }
  if (byGroup.size === 0) return [];

  const allCustomerIds = [
    ...new Set([...byGroup.values()].flatMap((group) => [...group.customerIds])),
  ];
  const custMap = new Map<string, Record<string, any>>();
  if (allCustomerIds.length > 0) {
    const { data: custRows } = await supabase
      .from("customers")
      .select("id, name, outstanding_balance, due_date, image_url")
      .in("id", allCustomerIds);
    (custRows ?? []).forEach((c: Record<string, any>) => custMap.set(c.id, c));
  }

  return [...byGroup.values()].map((group) => ({
    id: group.id,
    name: group.name,
    createdAt: group.createdAt,
    customerCount: group.customerIds.size,
    customers: [...group.customerIds].map((customerId) => {
      const c = custMap.get(customerId);
      return {
        id: customerId,
        name: c?.name || tNow("common.unknown"),
        outstandingBalance: c?.outstanding_balance || 0,
        dueDate: c?.due_date || null,
        imageUrl: resolveImageUrl(c?.image_url ?? null),
      };
    }),
    config: groupConfigFromRow(group.row as Parameters<typeof groupConfigFromRow>[0]),
  }));
}

/** Delete a group: its rows go, so the group goes with them. */
export async function deleteLocalGroup(groupId: string): Promise<void> {
  const { error } = await supabase.from("reminder_configs").delete().eq("group_id", groupId);
  if (error) throw error;
}

/** Update a group: replace its rows, under the same group id. */
export async function updateLocalGroup(
  groupId: string,
  config: ReminderConfig,
  customerIds: string[],
  name: string,
): Promise<void> {
  const { error: removeError } = await supabase
    .from("reminder_configs")
    .delete()
    .eq("group_id", groupId);
  if (removeError) throw removeError;
  if (customerIds.length === 0) return;

  const { error } = await supabase.from("reminder_configs").insert(
    customerIds.map((customerId) => ({
      customer_id: customerId,
      group_id: groupId,
      group_name: name,
      ...configPayloadOf(config),
      updated_at: new Date().toISOString(),
    })),
  );
  if (error) throw error;
}

/** Get a single group by ID */
export async function getLocalGroup(groupId: string) {
  const groups = await loadLocalGroups();
  return groups.find((g) => g.id === groupId) || null;
}

// ── Credit Limit Requests ──
// DB is the authoritative source. localStorage serves only as a
// fallback cache so the UI works when Supabase is unreachable.

const CREDIT_KEY = 'agri_credit_requests';

function readLocalCache(): LocalCreditRequest[] {
  try {
    const raw = localStorage.getItem(shopScopedKey(CREDIT_KEY));
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLocalCache(reqs: LocalCreditRequest[]): void {
  try { localStorage.setItem(shopScopedKey(CREDIT_KEY), JSON.stringify(reqs)); } catch {}
}

/** Map a DB row to LocalCreditRequest */
function rowToRequest(r: any): LocalCreditRequest {
  return {
    id: r.id,
    customerId: r.customer_id,
    customerName: r.customer_name,
    requestedBy: r.requested_by,
    currentLimit: Number(r.current_limit),
    requestedLimit: Number(r.requested_limit),
    approvedLimit: r.approved_limit == null ? null : Number(r.approved_limit),
    status: r.status,
    reviewedBy: r.reviewed_by ?? null,
    reviewedAt: r.reviewed_at ?? null,
    rejectionReason: r.rejection_reason ?? null,
    reason: (r as any).reason ?? '',
    createdAt: r.created_at,
  };
}

/**
 * Create a credit limit increase request.
 *
 * A database write, or an error. This used to fall back to writing the request into localStorage
 * when the call failed, so an action that was refused (a missing permission, a duplicate, a
 * dropped connection) still appeared as a pending request — on that one device, with no row any
 * other person or device could see, and no request for the owner to approve.
 */
export async function createCreditRequest(params: {
  customerId: string;
  customerName: string;
  requestedBy: string;
  currentLimit: number;
  requestedLimit: number;
  reason: string;
}): Promise<LocalCreditRequest> {
  const { data, error } = await supabase.rpc('create_credit_limit_request', {
    payload: {
      customer_id: params.customerId,
      customer_name: params.customerName,
      requested_by: params.requestedBy,
      current_limit: params.currentLimit,
      requested_limit: params.requestedLimit,
      reason: params.reason,
      actorId: useAuthStore.getState().user?.id ?? null,
    },
  });
  if (error) throw error;
  if (!data) throw new Error('CREDIT_REQUEST_FAILED');

  const request: LocalCreditRequest = {
    id: data.id,
    ...params,
    approvedLimit: null,
    status: 'pending',
    reviewedBy: null,
    reviewedAt: null,
    rejectionReason: null,
    createdAt: new Date().toISOString(),
  };
  // A mirror of the row the database just accepted — never a row of its own.
  const cache = readLocalCache();
  cache.push(request);
  writeLocalCache(cache);
  return request;
}

/**
 * Get all credit requests — the database's list.
 *
 * An answer with NO rows is an answer, and it replaces the mirror. A read that FAILED is not an
 * answer: this returns nothing rather than the last list the device saw, because a request that
 * was approved or rejected on another device would otherwise sit here as pending, and a person
 * would decide it twice. The screens show "nothing waiting" for a moment instead of a ghost row.
 */
export async function getCreditRequestsDB(): Promise<LocalCreditRequest[]> {
  const { data, error } = await supabase
    .from('credit_limit_requests')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) return [];
  const requests = (data ?? []).map(rowToRequest);
  writeLocalCache(requests); // mirror of the confirmed read
  return requests;
}

/** Approve a credit limit request — DB authoritative, updates cache.
 *
 *  `approvedLimit` is the owner's own figure (0251): the owner may grant less — or more — than
 *  the employee asked for. Omitting it approves exactly what was requested, which is what the
 *  one-tap paths do.
 */
export async function approveCreditRequest(
  requestId: string,
  reviewedBy: string,
  approvedLimit?: number | null,
): Promise<void> {
  const requested = approvedLimit == null ? null : Number(approvedLimit);
  // One reviewed decision, in the database. The old fallback wrote the customer's limit directly
  // and marked the request approved only on this device: the limit moved, but the request row it
  // answered stayed pending, and nobody else could see which decision had been made.
  const { data, error } = await supabase.rpc('approve_credit_limit_request_v3', {
    p_request_id: requestId,
    p_reviewed_by: reviewedBy,
    p_approved_limit: requested,
  });
  if (error) throw error;
  const applied = data && typeof data === 'object' && (data as any).approvedLimit != null
    ? Number((data as any).approvedLimit)
    : null;
  const cache = readLocalCache();
  const req = cache.find((r) => r.id === requestId);
  if (req) {
    req.status = 'approved';
    req.approvedLimit = applied ?? req.requestedLimit;
    req.reviewedBy = reviewedBy;
    req.reviewedAt = new Date().toISOString();
    writeLocalCache(cache);
  }
}

/** Reject a credit limit request — DB authoritative, updates cache */
export async function rejectCreditRequest(
  requestId: string,
  reviewedBy: string,
  reason?: string
): Promise<void> {
  const { error } = await supabase.rpc('reject_credit_limit_request_v2', {
    p_request_id: requestId,
    p_reviewed_by: reviewedBy,
    p_reason: reason ?? null,
    p_actor_id: useAuthStore.getState().user?.id ?? null,
  });
  if (error) throw error;
  const cache = readLocalCache();
  const req = cache.find((r) => r.id === requestId);
  if (req) {
    req.status = 'rejected';
    req.reviewedBy = reviewedBy;
    req.reviewedAt = new Date().toISOString();
    req.rejectionReason = reason || null;
    writeLocalCache(cache);
  }
}
