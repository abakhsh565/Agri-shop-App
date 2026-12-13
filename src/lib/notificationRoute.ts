import type { AppNotification } from "@/stores/notificationStore";

/**
 * Where a notification opens.
 *
 * One map for every shell, because a notification that lands on a list is a dead end: the person
 * has to find again the sale, product, customer or visit the row was about. The order here is the
 * same rule everywhere — the exact record first, the record's screen second, the module third —
 * and `entity_id` / `context_id` decide the first step:
 *
 *   entity_id  — the person or business object the row is about (a sale, a product, a customer,
 *                a farmer).
 *   context_id — the record inside that subject (the visit request, the products request), so a
 *                farmer tap opens the ask itself and not the newest message in the thread.
 *
 * Returning `null` is honest: the row has no destination the app can name. Screens use it to mark
 * the row read without navigating, instead of pushing the person at a generic page.
 */
export type NotificationShellBase = "/admin" | "/employee" | "/co-owner";

type RoutableNotification = Pick<AppNotification, "kind" | "entity_id"> &
  Partial<Pick<AppNotification, "entity_type" | "context_id">>;

/** The farmer thread, with the exact ask when the row names one. */
function farmerRoute(n: RoutableNotification, base: NotificationShellBase): string {
  // An officer has no farmer chat: their visit is the record they can act on.
  if (base === "/employee") return "/employee/visits";
  if (base === "/co-owner") return "/co-owner/notifications";
  const thread = `${base}/messages/${n.entity_id}`;
  if (!n.context_id) return thread;
  const ask =
    n.kind === "farmer_credit"
      ? `credit:${n.context_id}`
      : n.kind === "farmer_visit" || n.kind === "visit_status" || n.kind === "visit_assigned"
        ? `visit:${n.context_id}`
        : null;
  return ask ? `${thread}?ask=${ask}` : thread;
}

export function notificationRoute(
  n: RoutableNotification,
  base: NotificationShellBase,
): string | null {
  const team = base === "/co-owner" ? `${base}/team` : `${base}/employees`;

  switch (n.kind) {
    case "sale":
    case "return":
      // Some historical sale rows carry the CUSTOMER as `entity_id`; that id is not a sale id
      // and opening it as one lands on a missing bill. Only a row that says it names a sale may
      // build a bill route.
      return n.entity_type === "sale" && n.entity_id
        ? `${base}/sales/${n.entity_id}`
        : `${base}/sales`;

    case "purchase":
      return n.entity_id ? `${base}/purchases/${n.entity_id}` : `${base}/purchases`;

    case "employee":
    case "employee_access_request":
      return n.entity_id ? `${team}/${n.entity_id}` : team;

    // A product row opens the product. A stock adjustment that landed on the catalogue list made
    // the person find the same product again to see what the row was about.
    case "low_stock":
    case "stock_adjust":
      return n.entity_id ? `${base}/products/${n.entity_id}` : `${base}/products`;

    // A payment names a customer: open that account, where the balance and the payment history
    // already live. Without a customer it is the money statement.
    case "payment":
      if (n.entity_id && n.entity_type === "customer") return `${base}/customers/${n.entity_id}`;
      return base === "/employee" ? `${base}/sales` : `${base}/payments`;

    case "credit_request":
      return base === "/co-owner" ? `${base}/notifications` : `${base}/customers/credit-requests`;

    case "payment_reminder":
      return base === "/admin" ? `${base}/alerts/reminders` : `${base}/customers`;

    case "scheduled_money":
    case "finance_entry":
      return base === "/admin"
        ? `${base}/settings/hub/finance/money`
        : base === "/co-owner"
          ? `${base}/finance`
          : `${base}/finance`;

    // The officer's own row: the Visits screen is where the status buttons are.
    case "visit_assigned":
    case "visit_status":
      return base === "/employee" ? "/employee/visits" : farmerRoute(n, base);

    case "farmer_message":
    case "farmer_credit":
    case "farmer_visit":
    case "farmer_accepted":
    case "farmer_declined":
    case "farmer_joined":
      return n.entity_id ? farmerRoute(n, base) : `${base}/notifications`;

    default:
      return n.entity_id ? null : `${base}/notifications`;
  }
}

/** True when this row has somewhere real to go; used to decide whether a tap navigates. */
export function hasNotificationRoute(n: RoutableNotification, base: NotificationShellBase): boolean {
  return notificationRoute(n, base) !== null;
}
