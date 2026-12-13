/**
 * Expiry is a business rule before it is a date.
 *
 * The database refuses a sale line whose pack has expired (`EXPIRED_STOCK`), so the screens have
 * to answer the same question the same way or a tap on "Add" ends in an error the till cannot
 * explain. One helper, used by both tills and by the return path, keeps that single answer.
 *
 * The comparison is on the shop's own calendar day: a pack is sellable until the end of its
 * printed date, and expired from the next day.
 */
export function expiryDay(date?: string | null): Date | null {
  if (!date) return null;
  const day = new Date(`${date.slice(0, 10)}T23:59:59`);
  return Number.isNaN(day.getTime()) ? null : day;
}

export function isExpired(date?: string | null): boolean {
  const day = expiryDay(date);
  return day != null && day.getTime() < Date.now();
}

/** "12 Mar 2026", or null when the pack carries no date. */
export function expiryLabel(date?: string | null): string | null {
  const day = expiryDay(date);
  if (!day) return null;
  return day.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
