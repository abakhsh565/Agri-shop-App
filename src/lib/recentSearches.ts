/**
 * Recent searches — kept on this device, per account and per shell.
 *
 * WHY THIS EXISTS. A shopkeeper searches "sale", opens the bill, goes back, and has to type
 * "sale" again. The term is a doorway, not a form field: it should survive the visit to the
 * result and be one tap away the next morning.
 *
 * It stores only the words typed, never a result, a customer or an amount. The list is capped
 * so it stays a shortcut strip rather than a second history, and removing one is a single tap.
 */
const KEY = "agri_recent_searches_v1";
const MAX = 6;

function storageKey(scope: string, userId: string): string {
  return `${KEY}:${scope}:${userId || "anon"}`;
}

function read(scope: string, userId: string): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(storageKey(scope, userId));
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return Array.isArray(parsed)
      ? parsed.filter((value): value is string => typeof value === "string" && value.trim().length > 0).slice(0, MAX)
      : [];
  } catch {
    return [];
  }
}

function write(scope: string, userId: string, terms: string[]): string[] {
  try {
    window.localStorage.setItem(storageKey(scope, userId), JSON.stringify(terms.slice(0, MAX)));
  } catch {
    // A browser that refuses storage still gets the shortcut for this visit.
  }
  return terms.slice(0, MAX);
}

export function readRecentSearches(scope: string, userId: string): string[] {
  return read(scope, userId);
}

/** Newest first, case-insensitively de-duplicated, capped. */
export function rememberSearch(scope: string, userId: string, term: string): string[] {
  const clean = term.trim().replace(/\s+/g, " ");
  const current = read(scope, userId);
  if (clean.length < 2) return current;
  return write(scope, userId, [clean, ...current.filter((value) => value.toLowerCase() !== clean.toLowerCase())]);
}

export function forgetSearch(scope: string, userId: string, term: string): string[] {
  return write(
    scope,
    userId,
    read(scope, userId).filter((value) => value.toLowerCase() !== term.toLowerCase()),
  );
}

export function clearSearches(scope: string, userId: string): string[] {
  return write(scope, userId, []);
}

/**
 * The live query on the search screen, held for the visit.
 *
 * Separate from the recent list on purpose: a half-typed word is not history, but it is exactly
 * what has to be there when the reader comes back from a result.
 */
export function readDraftQuery(scope: string): string {
  if (typeof window === "undefined") return "";
  try {
    return window.sessionStorage.getItem(`${KEY}:draft:${scope}`) ?? "";
  } catch {
    return "";
  }
}

export function writeDraftQuery(scope: string, value: string): void {
  try {
    if (value) window.sessionStorage.setItem(`${KEY}:draft:${scope}`, value);
    else window.sessionStorage.removeItem(`${KEY}:draft:${scope}`);
  } catch {
    // Same: the field still works without a draft.
  }
}
