import { supabase } from "@/lib/supabase";

/**
 * The customer ↔ farmer relationship, and the delivery of updates across it.
 *
 * WHY THIS MODULE EXISTS. `customers` (the shop's credit book) and `marketplace_farmers` (the
 * farmer app identity) are two records of one person. Migration 0354 connects them and adds one
 * generator for "tell this customer something". Both profile screens read the same link here, so a
 * customer page and a farmer page can never disagree about whether the two are connected.
 *
 * WHAT IT DOES NOT DO. It does not decide whether a delivery is allowed — the database reads the
 * shop's settings inside `dispatch_customer_update` — and it does not claim a send. WhatsApp and
 * SMS leave from the shop's own device, and a row becomes `sent` only when `markDelivery` says the
 * device actually sent it.
 */

export type LinkState = "linked" | "matched" | "none";

export interface FarmerSummary {
  id: string;
  name: string;
  phone: string;
  village: string | null;
  app_ready: boolean;
  linked_at?: string;
  /** Present when connected (0356): the shop's link date and what is open with him. */
  since?: string;
  whatsapp_opted_in?: boolean;
  open_asks?: number;
  open_visits?: number;
  last_message_at?: string | null;
}

export interface CustomerSummary {
  id: string;
  name: string;
  phone: string;
  outstanding_balance?: number;
  linked_at?: string;
  /** Present when connected (0356): the money side of the same person. */
  address?: string | null;
  credit_limit?: number;
  total_purchases?: number;
  total_paid?: number;
  due_date?: string | null;
}

export interface CustomerFarmerLink {
  state: LinkState;
  farmer: FarmerSummary | null;
  /** A farmer in this shop with the same phone number, offered for one-tap Connect. */
  match: FarmerSummary | null;
}

export interface FarmerCustomerLink {
  state: LinkState;
  customer: CustomerSummary | null;
  match: CustomerSummary | null;
}

function fail(error: { message: string } | null): never {
  throw new Error(error?.message ?? "UNKNOWN");
}

export async function fetchCustomerFarmerLink(customerId: string): Promise<CustomerFarmerLink> {
  const { data, error } = await supabase.rpc("customer_farmer_link", { p_customer_id: customerId });
  if (error) fail(error);
  const row = data as CustomerFarmerLink | null;
  return row ?? { state: "none", farmer: null, match: null };
}

export async function fetchFarmerCustomerLink(farmerId: string): Promise<FarmerCustomerLink> {
  const { data, error } = await supabase.rpc("farmer_customer_link", { p_farmer_id: farmerId });
  if (error) fail(error);
  const row = data as FarmerCustomerLink | null;
  return row ?? { state: "none", customer: null, match: null };
}

export async function linkCustomerFarmer(customerId: string, farmerId: string): Promise<void> {
  const { error } = await supabase.rpc("link_customer_farmer", {
    p_customer_id: customerId,
    p_farmer_id: farmerId,
  });
  if (error) fail(error);
}

export async function unlinkCustomerFarmer(customerId: string): Promise<void> {
  const { error } = await supabase.rpc("unlink_customer_farmer", { p_customer_id: customerId });
  if (error) fail(error);
}

/** Creates the customer record, or connects the one that already has the farmer's number. */
export async function createCustomerFromFarmer(
  farmerId: string,
): Promise<{ customer_id: string; created: boolean }> {
  const { data, error } = await supabase.rpc("create_customer_from_farmer", { p_farmer_id: farmerId });
  if (error) fail(error);
  return data as { customer_id: string; created: boolean };
}

/**
 * Book a field visit for a customer who is already connected to a farmer profile.
 *
 * The customer is the subject; the server resolves the linked farmer, writes the visit into his
 * conversation and queues his app notification in the same transaction. That is why this takes a
 * customer id rather than a farmer id: the screen selects a customer, and the connection decides
 * who receives the visit.
 */
export interface ScheduledCustomerVisit {
  id: string;
  status: string;
  assigned_to: string | null;
  scheduled_for: string;
}

export async function scheduleCustomerVisit(input: {
  customerId: string;
  employeeId: string;
  scheduledFor: string;
  purpose?: string | null;
  note?: string | null;
}): Promise<ScheduledCustomerVisit> {
  const { data, error } = await supabase.rpc("schedule_customer_visit", {
    p_customer_id: input.customerId,
    p_employee_id: input.employeeId,
    p_scheduled: input.scheduledFor,
    p_purpose: input.purpose ?? null,
    p_note: input.note ?? null,
  });
  if (error) fail(error);
  return data as ScheduledCustomerVisit;
}

// ── Delivery preferences ─────────────────────────────────────────────────────────────────────

export type DeliveryChannel = "in_app" | "farmer_app" | "whatsapp" | "sms";
export type DeliveryMode = "off" | "auto" | "manual";
export type DeliveryGroup =
  | "customer_update"
  | "payment_reminder"
  | "invoice"
  | "farmer_message"
  | "visit_update";

export const DELIVERY_GROUPS: DeliveryGroup[] = [
  "customer_update",
  "payment_reminder",
  "invoice",
  "farmer_message",
  "visit_update",
];

export const DELIVERY_CHANNELS: DeliveryChannel[] = ["in_app", "farmer_app", "whatsapp", "sms"];

/** The order the modes cycle through on a tap: off → automatic → needs approval → off. */
export const DELIVERY_MODE_CYCLE: DeliveryMode[] = ["off", "auto", "manual"];

export interface DeliverySetting {
  kind_group: DeliveryGroup;
  channel: DeliveryChannel;
  mode: DeliveryMode;
  /** True when the shop never chose — the row is the built-in default, not a decision. */
  is_default: boolean;
}

export async function fetchDeliverySettings(): Promise<DeliverySetting[]> {
  const { data, error } = await supabase.rpc("get_notification_delivery_settings");
  if (error) fail(error);
  return (data as DeliverySetting[]) ?? [];
}

export async function saveDeliverySetting(
  group: DeliveryGroup,
  channel: DeliveryChannel,
  mode: DeliveryMode,
): Promise<void> {
  const { error } = await supabase.rpc("save_notification_delivery_setting", {
    p_kind_group: group,
    p_channel: channel,
    p_mode: mode,
  });
  if (error) fail(error);
}

// ── Deliveries ───────────────────────────────────────────────────────────────────────────────

export type DeliveryStatus = "pending" | "queued" | "sent" | "failed" | "skipped" | "cancelled";

export interface DeliveryRow {
  id: string;
  channel: DeliveryChannel;
  status: DeliveryStatus;
  kind: string;
  kind_group: DeliveryGroup;
  title: string;
  body: string | null;
  customer_id: string | null;
  customer_name: string | null;
  farmer_id: string | null;
  phone: string | null;
  attempts: number;
  last_error: string | null;
  created_at: string;
  sent_at: string | null;
}

export async function fetchDeliveries(limit = 100): Promise<DeliveryRow[]> {
  const { data, error } = await supabase.rpc("list_notification_deliveries", { p_limit: limit });
  if (error) fail(error);
  return (data as DeliveryRow[]) ?? [];
}

/**
 * Release one held delivery. Returns the row's text and number so the caller can open the
 * WhatsApp composer (or the SMS app) when the channel leaves from this phone.
 */
export async function approveDelivery(
  id: string,
): Promise<{ status: DeliveryStatus; phone: string | null; title: string; body: string | null }> {
  const { data, error } = await supabase.rpc("approve_notification_delivery", { p_id: id });
  if (error) fail(error);
  return data as { status: DeliveryStatus; phone: string | null; title: string; body: string | null };
}

export async function markDelivery(
  id: string,
  status: "sent" | "failed" | "cancelled",
  errorText?: string,
): Promise<void> {
  const { error } = await supabase.rpc("mark_notification_delivery", {
    p_id: id,
    p_status: status,
    p_error: errorText ?? null,
  });
  if (error) fail(error);
}

/**
 * Generate one customer update and let the shop's settings deliver it.
 *
 * `dedupeKey` is the caller's statement that "this is the same update" — pass the id of the thing
 * that caused it (a reminder id, an invoice id). Generating twice with the same key writes one
 * notification and one row per channel, never two.
 */
export async function dispatchCustomerUpdate(input: {
  customerId: string;
  kind: string;
  title: string;
  body?: string | null;
  dedupeKey?: string | null;
}): Promise<{ duplicate: boolean; channels?: number; farmer_connected?: boolean }> {
  const { data, error } = await supabase.rpc("dispatch_customer_update", {
    p_customer_id: input.customerId,
    p_kind: input.kind,
    p_title: input.title,
    p_body: input.body ?? null,
    p_dedupe_key: input.dedupeKey ?? null,
  });
  if (error) fail(error);
  return data as { duplicate: boolean; channels?: number; farmer_connected?: boolean };
}

// ── Can this number actually receive a message? ──────────────────────────────────────────────

/**
 * The send-time answer, straight from the farmer registry (0357).
 *
 * `registered` means a farmer app identity for this number is linked to THIS shop, which is what a
 * conversation needs. `reason` says which of the two other cases it is, because the owner can act
 * on them differently: the person is on the app but under another shop, or not on it at all.
 */
export interface FarmerRegistration {
  registered: boolean;
  farmer_id: string | null;
  name: string | null;
  phone: string | null;
  app_ready: boolean;
  reason: "not_in_shop" | "not_on_farmer_app" | null;
}

export async function checkFarmerRegistration(phone: string): Promise<FarmerRegistration> {
  const { data, error } = await supabase.rpc("farmer_registration_check", { p_phone: phone });
  if (error) fail(error);
  return data as FarmerRegistration;
}

// ── Who can be connected ─────────────────────────────────────────────────────────────────────

/**
 * A farmer this shop can connect to a customer, whether or not the numbers match.
 *
 * `samePhone` is evidence, not a requirement: the picker shows the farmer whose number is the
 * customer's first, and a farmer with a different number is still offered — connecting the two is
 * the owner's decision, and the screen asks for a confirmation first.
 */
export interface LinkableFarmer {
  farmer_id: string;
  name: string;
  phone: string;
  village: string | null;
  app_ready: boolean;
  same_phone: boolean;
  /** Set when this farmer is already somebody else's farmer app profile. */
  linked_customer_id: string | null;
  linked_customer_name: string | null;
}

export interface LinkableCustomer {
  customer_id: string;
  name: string;
  phone: string;
  outstanding_balance: number;
  same_phone: boolean;
  /** Set when this customer is already connected to another farmer profile. */
  linked_farmer_id: string | null;
  linked_farmer_name: string | null;
}

export async function listLinkableFarmers(
  customerId?: string,
  search?: string,
): Promise<LinkableFarmer[]> {
  const { data, error } = await supabase.rpc("list_linkable_farmers", {
    p_customer_id: customerId ?? null,
    p_search: search ?? null,
  });
  if (error) fail(error);
  return (data as LinkableFarmer[]) ?? [];
}

export async function listLinkableCustomers(
  farmerId?: string,
  search?: string,
): Promise<LinkableCustomer[]> {
  const { data, error } = await supabase.rpc("list_linkable_customers", {
    p_farmer_id: farmerId ?? null,
    p_search: search ?? null,
  });
  if (error) fail(error);
  return (data as LinkableCustomer[]) ?? [];
}
