function safeAmount(amount: number | null | undefined): number {
  return typeof amount === "number" && !isNaN(amount) ? amount : 0;
}

/*
 * One formatter per shape, built once.
 *
 * `toLocaleDateString("en-PK", {...})` constructs the equivalent of a new Intl.DateTimeFormat on
 * every call, and a list row prints two or three dates. Measured on this codebase's own date
 * format, 20,000 formats took 10,003ms through `toLocaleDateString` and 373ms through a cached
 * `Intl.DateTimeFormat` — the output is byte-identical, the construction is not. Every screen
 * that lists records pays this per render, so the formatters live here instead of at each call.
 */
const DATE_FORMAT = new Intl.DateTimeFormat("en-PK", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const TIME_FORMAT = new Intl.DateTimeFormat("en-PK", {
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});
const NUMBER_FORMAT = new Intl.NumberFormat("en-PK");

/** The exact rupee figure, for invoices, receipts, ledgers and amount inputs. */
export function formatCurrencyExact(amount: number | null | undefined): string {
  return `Rs. ${NUMBER_FORMAT.format(safeAmount(amount))}`;
}

/**
 * The app's display money: one decimal context, never a wall of digits.
 * `1500` → `Rs. 1.5K`, `2450000` → `Rs. 2.45M`, `1200000000` → `Rs. 1.2B`.
 * Exact figures stay in `formatCurrencyExact` for documents and editable amounts.
 */
export function formatCurrency(amount: number | null | undefined): string {
  const safe = safeAmount(amount);
  const abs = Math.abs(safe);
  const trim = (value: number) => value.toFixed(2).replace(/0+$/, "").replace(/[.]$/, "");
  // The half-step thresholds stop a rounded value from printing "1000K" or "1000M".
  if (abs >= 999_500_000) return `Rs. ${trim(safe / 1_000_000_000)}B`;
  if (abs >= 999_500) return `Rs. ${trim(safe / 1_000_000)}M`;
  if (abs >= 1_000) return `Rs. ${trim(safe / 1_000)}K`;
  return `Rs. ${NUMBER_FORMAT.format(safe)}`;
}

/**
 * A large rupee amount in the shortest form a phone screen reads it in — `Rs. 2.45M`,
 * `Rs. 940K`, `Rs. 1.2B` — for a headline figure where the full number would wrap or cross the column.
 * Trailing zeros are dropped, so 20,000,000 reads `Rs. 20M`, and anything under a thousand is
 * stated in full (`Rs. 850`) because abbreviating it would save nothing and lose precision.
 */
export function formatCompactCurrency(amount: number | null | undefined): string {
  return formatCurrency(amount);
}

export function formatDate(iso: string): string {
  return DATE_FORMAT.format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  const d = new Date(iso);
  return DATE_FORMAT.format(d) + " — " + TIME_FORMAT.format(d);
}

export function formatTime(iso: string): string {
  return TIME_FORMAT.format(new Date(iso));
}

/**
 * Smart relative date + time:
 *  - Today at 1:00 AM
 *  - Yesterday at 12:00 PM
 *  - 12 Mar 2026 at 3:45 PM
 */
export function formatSmartDateTime(iso: string, now?: Date, t?: TranslateFn): string {
  const d = new Date(iso);
  const ref = now ?? new Date();
  const time = TIME_FORMAT.format(d);
  const todayStr = pkDate(ref);
  const dateStr = pkDateFromISO(iso);
  const yesterdayStr = pkYesterday();

  const dateLabel = DATE_FORMAT.format(d);
  if (dateStr === todayStr) return t ? t("time.todayAt", { time }) : `Today at ${time}`;
  if (dateStr === yesterdayStr) return t ? t("time.yesterdayAt", { time }) : `Yesterday at ${time}`;
  return t ? t("time.dateTimeAt", { date: dateLabel, time }) : `${dateLabel} at ${time}`;
}

/**
 * Reactive time-ago: "just now", "5m ago", "3h ago", "2d ago"
 * Pass `now` to keep it fresh via useCurrentTime hook.
 */
export function timeAgo(iso: string, now?: Date): string {
  const ref = now ?? new Date();
  const diff = ref.getTime() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function translateNotification(
  kind: string, title: string, body: string | null,
  t: TranslateFn,
): { title: string; body: string | null } {
  const amt = (s: string) => s.replace(/Rs\.?\s*/gi, '').trim();
  // Stored notification text is English. The reader may have changed language after the row was
  // written, so every kind the app writes has to be rebuilt in the language on screen now — a row
  // that falls through to `default` is the bug that made Urdu still read English.
  const statusLabel = (raw: string) =>
    /credit|unpaid|due/i.test(raw) ? t('notif.statusCredit') : t('notif.statusPaid');
  const actorName = (raw: string) => (/^you$/i.test(raw.trim()) ? t('notif.you') : raw.trim());
  const saleLine = (raw: string | null | undefined) => {
    const line = raw?.match(/^(.*?)\s*·\s*Rs\.?\s*([\d,.]+)\s*·\s*(Paid|Credit|Unpaid)\s*$/i);
    if (!line) return null;
    return t('notif.saleLine', {
      customer: line[1].trim(),
      amount: line[2],
      status: statusLabel(line[3]),
    });
  };
  switch (kind) {
    case 'sale': {
      if (/voided/i.test(title)) {
        const num = title.replace(/^Sale voided\s*/i, '').trim();
        const a = amt(body?.split('voided')?.[1] ?? '');
        const actor = body?.split('voided')?.[0]?.trim() ?? '';
        return { title: t('notif.saleVoided', { number: num }), body: t('notif.voidedBody', { actor, amount: a }) };
      }
      // The app writes "New sale: Rs. 500 (Paid)" + "<customer> — sold by <actor>". The SQL
      // fan-out writes "<actor> made a sale" + "<customer> · Rs 500 · Paid". Both are handled
      // here so the newest rows localize too, not just the older "<actor> sold to ..." shape.
      const newSale = title.match(/^New sale:\s*Rs\.?\s*([\d,.]+)\s*\((Paid|Credit|Unpaid)\)\s*$/i);
      if (newSale) {
        const soldBy = body?.match(/^(.*?)\s+—\s+sold by\s+(.*)$/i);
        return {
          title: t('notif.saleAmount', {
            amount: newSale[1],
            status: statusLabel(newSale[2]),
          }),
          body: saleLine(body) ?? (soldBy
            ? t('notif.saleBodyNew', {
                customer: soldBy[1].trim(),
                actor: actorName(soldBy[2]),
              })
            : body),
        };
      }
      const made = title.match(/^(.*?)\s+made a sale\s*$/i);
      if (made) {
        const reference = body?.match(/^Sale\s+(\S+)\s*·\s*Rs\.?\s*([\d,.]+)\s*$/i);
        return {
          title: t('notif.saleMadeBy', { actor: actorName(made[1]) }),
          body: saleLine(body) ?? (reference
            ? t('notif.saleLineNoStatus', { number: reference[1], amount: reference[2] })
            : body),
        };
      }
      const branchSale = title.match(/^(.*?)\s+—\s+sale recorded\s*$/i);
      if (branchSale) {
        // Before 0368 the customer's receipt was also written to the staff feed. Those rows are
        // history and are still on the screen, so the sentence has to be rebuilt here rather than
        // left as the one English paragraph in an otherwise Urdu list.
        const receipt = body?.match(
          /^Assalam-o-Alaikum\s+(.*?)\.\s+You bought\s+(.*?)\s+at\s+(.*?)\.\s+Total\s+Rs\.?\s*([\d,.]+);\s*(.*?)\.(?:\s+Balance with\s+(.*?):\s*Rs\.?\s*([\d,.]+)\.)?\s*Thank you\.?$/i,
        );
        if (!receipt) {
          return {
            title: t('notif.branchSaleRecorded', { branch: branchSale[1].trim() }),
            body,
          };
        }
        const [, name, items, branch, amount, money, , balanceAmount] = receipt;
        const partly = money.match(/^paid\s+Rs\.?\s*([\d,.]+);\s*Rs\.?\s*([\d,.]+)\s+on the account$/i);
        const status = /^paid in full$/i.test(money.trim())
          ? t('notif.paidInFull')
          : partly
            ? t('notif.partlyOnAccount', { paid: partly[1], due: partly[2] })
            : money.trim();
        return {
          title: t('notif.branchSaleRecorded', { branch: branchSale[1].trim() }),
          body: t(
            balanceAmount ? 'notif.branchSaleBody' : 'notif.branchSaleBodyNoBalance',
            {
              name: name.trim(),
              items: items.trim(),
              branch: branch.trim(),
              amount,
              status,
              ...(balanceAmount ? { balance: balanceAmount } : {}),
            },
          ),
        };
      }
      const num = title.replace(/^New sale\s*:?\s*/i, '').trim();
      // Two older writers exist: one wrote "<actor> sold to <customer> Rs. <amount>" and needs the
      // word order changed; the other wrote a complete sentence already and is passed through.
      if (!body || !/sold to/i.test(body)) {
        return { title: t('notif.newSale', { number: num }), body };
      }
      const parts = body.split('sold to');
      const actor = parts[0]?.trim() ?? '';
      const rest = parts[1]?.trim() ?? '';
      const customer = rest.split('Rs.')[0]?.trim() ?? rest;
      const a = amt(rest.split('Rs.')[1] ?? '');
      return { title: t('notif.newSale', { number: num }), body: t('notif.saleBody', { actor, customer, amount: a }) };
    }
    case 'purchase': {
      const num = title.replace(/^Stock received\s*/i, '').trim();
      const company = body?.split('Rs.')?.[0]?.trim() ?? '';
      const a = amt(body?.split('Rs.')?.[1] ?? '');
      return { title: t('notif.stockReceived', { number: num }), body: t('notif.purchaseBody', { company, amount: a }) };
    }
    case 'stock_adjust': {
      const product = title.replace(/^Stock adjusted:\s*/i, '').trim();
      const numbers = body?.match(/^(.+?)\s+([\d,.]+)\s*(?:→|to)\s*([\d,.]+)/i);
      // The stored body names the pack before the two numbers ("add: 60 to 65" or
      // "QA Product B add 60 → 65"). Keep that pack name; dropping it turns two variants of the
      // same product into identical-looking rows.
      const pack = numbers && product
        ? numbers[1].replace(product, '').replace(/^[\s:·-]+/, '').trim()
        : '';
      return {
        title: t('notif.stockAdjusted', { product }),
        body: numbers
          ? t('notif.stockAdjBody', {
              product,
              variant: pack ? ` · ${pack}` : '',
              change: numbers[2],
              after: numbers[3],
            })
          : body,
      };
    }
    case 'payment': {
      const a = amt(title.replace(/^Payment received:\s*/i, ''));
      const recordedBy = body?.match(/\s*—\s*recorded by\s+(.+)$/i);
      const paid = body?.replace(/\s*—\s*recorded by.*$/i, '') ?? '';
      const customer = paid.split('paid')?.[0]?.trim() ?? '';
      return {
        title: t('notif.paymentReceived', { amount: a }),
        body: body
          ? t('notif.paymentBody', { customer, amount: a }) +
            (recordedBy ? ` · ${t('notif.recordedBy', { actor: actorName(recordedBy[1]) })}` : '')
          : body,
      };
    }
    case 'return': {
      const customer = title.replace(/^Return from\s*/i, '').trim();
      const a = amt((body ?? '').split(/\brefund\b/i)[0] ?? '');
      return { title: t('notif.returnFrom', { customer }), body: t('notif.returnBody', { amount: a }) };
    }
    case 'low_stock': {
      const product = title.replace(/^(Low stock|Out of stock):\s*/i, '').trim();
      if (/out of stock/i.test(title)) {
        return { title: t('notif.outOfStock', { product }), body: t('notif.outOfStockBody', { product }) };
      }
      // The current writer says "<product> has 3 left (warns at 5)"; older rows said "3 units" and
      // "threshold: 5". Both shapes have to fill the Urdu sentence.
      const count = body?.match(/(\d+)\s*(?:units|left)/i)?.[1] ?? '';
      const threshold = body?.match(/(?:threshold:|warns at)\s*(\d+)/i)?.[1] ?? '';
      return { title: t('notif.lowStock', { product }), body: t('notif.lowStockBody', { product, count, threshold }) };
    }
    case 'employee_access_request':
      return { title: t('notif.accessRequest'), body: t('notif.accessRequestBody') };
    case 'visit_assigned': {
      const name = title.replace(/^Visit scheduled:\s*/i, '').trim();
      return { title: t('notif.visitScheduledFor', { name }), body };
    }
    case 'visit_status': {
      const visit = title.match(/^(.*?)\s+—\s+visit\s+(started|completed|cancelled|updated)\s*$/i);
      if (!visit) return { title, body };
      const statusKey: Record<string, string> = {
        started: 'notif.visitStarted',
        completed: 'notif.visitCompleted',
        cancelled: 'notif.visitCancelled',
        updated: 'notif.visitUpdated',
      };
      const status = t(statusKey[visit[2].toLowerCase()]);
      return {
        title: t('notif.visitStatusTitle', { name: visit[1].trim(), status }),
        body: body?.replace(/visit\s+(started|completed|cancelled|updated)/i, status) ?? body,
      };
    }
    case 'farmer_credit': {
      const name = title.replace(/^Credit request from\s*/i, '').trim();
      return { title: t('notif.creditRequestFrom', { name }), body };
    }
    case 'farmer_accepted': {
      const name = title.replace(/\s+accepted your offer\s*$/i, '').trim();
      return { title: t('notif.acceptedOffer', { name }), body };
    }
    case 'farmer_declined': {
      const name = title.replace(/\s+declined your offer\s*$/i, '').trim();
      return { title: t('notif.declinedOffer', { name }), body };
    }
    case 'farmer_joined': {
      const name = title.replace(/\s+joined your shop\s*$/i, '').trim();
      return { title: t('notif.joinedShop', { name }), body };
    }
    case 'farmer_message': {
      const name = title.replace(/^New message from\s*/i, '').trim();
      return { title: t('notif.newMessageFrom', { name }), body };
    }
    case 'farmer_visit': {
      const name = title.replace(/\s+asked for a field visit\s*$/i, '').trim();
      return { title: t('notif.visitRequested', { name }), body };
    }
    case 'payment_reminder': {
      const reminder = title.replace(/^Payment reminder:\s*/i, '').trim();
      return { title: t('notif.paymentReminder', { title: reminder }), body };
    }
    case 'invoice': {
      const number = title.replace(/^Bill\s*/i, '').trim();
      return {
        title: t('notif.bill', { number }),
        body: body?.replace(/·\s*due\s+/i, `· ${t('notif.dueOn')} `) ?? body,
      };
    }
    case 'scheduled_money': {
      const scheduled = title.match(/^Scheduled\s+(income|expense|drawing)\s+recorded:\s*Rs\.?\s*([\d,.]+)\s*$/i);
      if (!scheduled) return { title, body };
      const kindKey: Record<string, string> = {
        income: 'notif.kindIncome',
        expense: 'notif.kindExpense',
        drawing: 'notif.kindDrawing',
      };
      return {
        title: t('notif.scheduledMoney', {
          kind: t(kindKey[scheduled[1].toLowerCase()]),
          amount: scheduled[2],
        }),
        body,
      };
    }
    default:
      return { title, body };
  }
}

export function formatPhone(phone: string): string {
  return phone.replace(/(\+92|0)(\d{3})(\d{7})/, "+92 $2 $3");
}

/**
 * A stored number, however it happens to be written, in the form the app prints.
 *
 * The database holds the canonical `92…` form (see `canonical_phone`), while `formatPhone` was
 * written for a leading `+92` or `0` — fed a canonical number it returned the digits untouched,
 * so a screen showed `923001234567`. One helper so every screen that prints a stored number
 * prints the same thing, and a number that is not a Pakistani mobile is passed through rather
 * than mangled into one.
 */
export function formatPhoneDisplay(phone: string | null | undefined): string | null {
  if (!phone || !phone.trim()) return null;
  const digits = phone.replace(/\D/g, "");
  if (/^92\d{10}$/.test(digits)) return formatPhone(`+${digits}`);
  return formatPhone(phone);
}

import type { TranslateFn } from "@/lib/i18n";
import { pkDate, pkDateFromISO, pkToday, pkYesterday } from "@/lib/pkDate";
import type { CreditHealth, CreditHealthStatus, ReminderStatus, Customer } from "@/types";

export function getCreditHealth(outstanding: number, limit: number): CreditHealth {
  if (limit === 0) return "good";
  const ratio = outstanding / limit;
  if (ratio >= 1) return "over_limit";
  if (ratio >= 0.8) return "warning";
  return "good";
}

export function getCreditHealthLabel(health: CreditHealth): string {
  if (health === "good") return "Good";
  if (health === "warning") return "Warning";
  return "Over Limit";
}

export function getCreditHealthColor(health: CreditHealth): string {
  // Theme tokens, not fixed light-theme reds and ambers: the same row must stay legible on the
  // white page and on the near-black one, and the status colour is one decision (owner, 2026-12-06).
  if (health === "good") return "var(--success)";
  if (health === "warning") return "var(--warning)";
  return "var(--error)";
}

export function getGreeting(): string {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

import type { StockStatus } from "@/types";


export function calculateCreditHealth(
  customer: Pick<Customer, "totalPaid" | "totalPurchases" | "outstandingBalance">,
  salesCount: number,
  lastPaymentAt: string | null,
  effectivePaid: number,
  hasCreditActivity: boolean,
): CreditHealthStatus {
  const totalPurchases = customer.totalPurchases;
  const outstanding = customer.outstandingBalance;

  if (!hasCreditActivity) {
    return {
      status: "cash_customer",
      headline: "Cash customer",
      explanation: "This customer pays in full at the time of sale.",
      signals: [
        salesCount + " sale" + (salesCount !== 1 ? "s" : "") + " recorded",
        "All payments made at time of sale",
      ],
      recommendation: "No credit assessment needed - customer pays in full.",
    };
  }

  if (salesCount < 3 || totalPurchases === 0) {
    return {
      status: "not_enough_history",
      headline: "Not enough history",
      explanation: "There is not enough credit activity to assess behaviour reliably.",
      signals: [
        salesCount === 0 ? "No sales recorded" : salesCount + " sale" + (salesCount !== 1 ? "s" : "") + " recorded",
      ],
      recommendation: "Continue monitoring - not enough credit activity to assess yet.",
    };
  }

  const ratio = totalPurchases > 0 ? effectivePaid / totalPurchases : 0;
  const ratioPct = Math.min(100, Math.round(ratio * 100));

  const now = Date.now();
  const lastPaymentDaysAgo = lastPaymentAt
    ? Math.floor((now - new Date(lastPaymentAt).getTime()) / 86400000)
    : null;

  const hasRecentPayment = lastPaymentDaysAgo !== null && lastPaymentDaysAgo <= 30;
  const isStale = lastPaymentDaysAgo !== null && lastPaymentDaysAgo > 90;
  const hasOutstanding = outstanding > 0;

  let status: CreditHealthStatus["status"];
  let headline: string;
  let explanation: string;
  let recommendation: string;

  if (ratio >= 0.8) {
    if (hasOutstanding && isStale) {
      status = "yellow";
      headline = "Caution";
      explanation = "Historical repayment is strong, but no recent payment activity.";
      recommendation = "Monitor closely - outstanding balance with no recent payment.";
    } else {
      status = "green";
      headline = "Reliable";
      explanation = "Customer has consistently repaid previous credit.";
      recommendation = "Strong repayment history - trustworthy for credit consideration.";
    }
  } else if (ratio < 0.5) {
    status = "red";
    headline = "Risk";
    explanation = "A significant amount of previously extended credit remains unpaid.";
    recommendation = "Review repayment behaviour carefully before extending credit.";
  } else {
    if (lastPaymentDaysAgo === null || hasRecentPayment || !hasOutstanding) {
      status = "yellow";
      headline = "Caution";
      explanation = "Moderate repayment with recent payment activity.";
      recommendation = "Monitor repayment - history shows partial but active settlement.";
    } else {
      status = "red";
      headline = "Risk";
      explanation = "Moderate repayment with no recent payment activity.";
      recommendation = "Review repayment behaviour before extending additional credit.";
    }
  }

  const signals: string[] = [];
  signals.push("Repaid " + ratioPct + "% of total purchases");
  if (lastPaymentDaysAgo !== null) {
    signals.push(lastPaymentDaysAgo === 0 ? "Last payment: today" : "Last payment: " + lastPaymentDaysAgo + " day" + (lastPaymentDaysAgo !== 1 ? "s" : "") + " ago");
  } else {
    signals.push("No payment recorded");
  }
  signals.push(salesCount + " sale" + (salesCount !== 1 ? "s" : "") + " recorded");

  return { status, headline, explanation, signals, recommendation };
}

export function getCreditHealthStatusColor(status: CreditHealthStatus["status"]): string {
  if (status === "green") return "var(--success)";
  if (status === "yellow") return "var(--warning)";
  if (status === "red") return "var(--error)";
  if (status === "cash_customer") return "var(--info-fg)";
  return "var(--text-tertiary)";
}

export function calculateReminderStatus(
  customer: Pick<Customer, "outstandingBalance">,
  lastPaymentAt: string | null,
  creditLimit: number,
): ReminderStatus {
  const hasOutstanding = customer.outstandingBalance > 0;
  
  if (!hasOutstanding || creditLimit === 0) {
    return {
      hasOutstanding,
      lastPaymentDaysAgo: null,
      reminderState: "none",
      reminderMessage: "",
      nextReminderDate: null,
    };
  }

  const now = Date.now();
  const lastPaymentDaysAgo = lastPaymentAt
    ? Math.floor((now - new Date(lastPaymentAt).getTime()) / 86400000)
    : null;

  if (lastPaymentDaysAgo === null) {
    const nextDate = new Date(now + 7 * 86400000);
    return {
      hasOutstanding,
      lastPaymentDaysAgo: null,
      reminderState: "overdue",
      reminderMessage: "No payment recorded - follow up required",
      nextReminderDate: pkDate(nextDate),
    };
  }

  let state: ReminderStatus["reminderState"];
  let message: string;
  let daysUntilNext: number;

  if (lastPaymentDaysAgo <= 15) {
    state = "none";
    message = "Recent payment activity - no reminder needed";
    daysUntilNext = 30 - lastPaymentDaysAgo;
  } else if (lastPaymentDaysAgo <= 30) {
    state = "none";
    message = "Payment within 30 days - routine monitoring";
    daysUntilNext = 45 - lastPaymentDaysAgo;
  } else if (lastPaymentDaysAgo <= 60) {
    state = "due";
    message = "Payment pending for " + lastPaymentDaysAgo + " days - reminder due";
    daysUntilNext = 0;
  } else if (lastPaymentDaysAgo <= 90) {
    state = "overdue";
    message = "Overdue by " + (lastPaymentDaysAgo - 30) + " days - follow up required";
    daysUntilNext = 0;
  } else {
    state = "urgent";
    message = "Seriously overdue (" + lastPaymentDaysAgo + " days) - immediate action required";
    daysUntilNext = 0;
  }

  const nextDate = new Date(now + daysUntilNext * 86400000);

  return {
    hasOutstanding,
    lastPaymentDaysAgo,
    reminderState: state,
    reminderMessage: message,
    nextReminderDate: daysUntilNext > 0 ? pkDate(nextDate) : null,
  };
}

/**
 * Inventory: `products.stock_qty` is the derived total of the product's variants
 * (maintained by trigger), and each variant carries its own low-stock threshold.
 * A product is measured against its most demanding variant, so every screen that
 * reports "low stock" applies the same rule instead of picking a variant or
 * comparing a product total against one arbitrary threshold.
 */
export function productLowStockThreshold(variants: { lowStockThreshold: number }[]): number {
  return variants.length > 0 ? Math.min(...variants.map((v) => v.lowStockThreshold)) : 5;
}

export function getStockStatus(qty: number, threshold: number): StockStatus {
  if (qty <= 0) return "out_of_stock";
  if (qty <= threshold) return "low_stock";
  return "in_stock";
}

export function getStockStatusLabel(status: StockStatus, t?: any): string {
  if (status === "in_stock") return t ? t("products.inStock") : "In Stock";
  if (status === "low_stock") return t ? t("products.lowStock") : "Low Stock";
  return t ? t("products.outOfStock") : "Out of Stock";
}

export function getStockStatusColor(status: StockStatus): string {
  if (status === "in_stock") return "var(--success)";
  if (status === "low_stock") return "var(--warning)";
  return "var(--error)";
}
