/**
 * Pakistan timezone date utilities.
 *
 * All date comparisons in the app must use Pakistan local time (Asia/Karachi, UTC+5).
 * Using toISOString().split("T")[0] extracts the UTC date, which can differ from the
 * Pakistan date between midnight and 5 AM PKT.
 *
 * These helpers ensure consistent Pakistan-local-date behavior everywhere.
 */

const PKT = "Asia/Karachi";

/*
 * Built once. `toLocaleDateString("en-CA", { timeZone })` constructs an Intl.DateTimeFormat on
 * every call, and this runs once per row in every date filter, ledger and signal. The cached
 * formatter prints the same `YYYY-MM-DD` — see `formatters.ts` for the measured difference.
 */
const PK_DATE_FORMAT = new Intl.DateTimeFormat("en-CA", { timeZone: PKT });

/** Format a Date as YYYY-MM-DD in Pakistan local time. */
export function pkDate(date: Date): string {
  return PK_DATE_FORMAT.format(date);
}

/** Extract the Pakistan local date (YYYY-MM-DD) from any ISO timestamp string. */
export function pkDateFromISO(isoStr: string): string {
  return pkDate(new Date(isoStr));
}

/** Get today's date as YYYY-MM-DD in Pakistan time. */
export function pkToday(): string {
  return pkDate(new Date());
}

/** Get yesterday's date as YYYY-MM-DD in Pakistan time. */
export function pkYesterday(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return pkDate(d);
}

/** Get the Sunday (start of week) as YYYY-MM-DD in Pakistan time. */
export function pkWeekStart(): string {
  const nowPkt = new Date(new Date().toLocaleString("en-US", { timeZone: PKT }));
  const dayOfWeek = nowPkt.getDay(); // 0=Sun, 1=Mon, ... 6=Sat
  const sunday = new Date(nowPkt);
  sunday.setDate(nowPkt.getDate() - dayOfWeek);
  return pkDate(sunday);
}

/** Get the first day of the current month as YYYY-MM-DD in Pakistan time. */
export function pkMonthStart(): string {
  return pkToday().substring(0, 7) + "-01";
}

/**
 * The first day of the month `delta` months away from the one `iso` falls in.
 *
 * A month is the unit the ledger and every report group by, so "the last six months" is six
 * calendar months ending with this one — not 180 days, which would put a different set of bills
 * under the same tab on two consecutive days. `iso` is a plain PK day, so the arithmetic stays
 * in UTC and no local offset can move the result across a month boundary.
 */
export function pkMonthStartOf(iso: string, delta = 0): string {
  const [year, month] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + delta, 1)).toISOString().slice(0, 10);
}

/** A PK day, `delta` days away. UTC arithmetic, so no local offset can move the day. */
export function pkAddDays(iso: string, delta: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + delta)).toISOString().slice(0, 10);
}
