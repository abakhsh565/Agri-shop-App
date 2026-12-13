/**
 * The phone's contact picker, in the installed app only.
 *
 * THE ADDRESS BOOK BELONGS TO THE PHONE. The installed app reaches it through
 * `@capacitor-community/contacts`, which asks for READ_CONTACTS at the moment of use and opens
 * Android's own picker or lists the book inside our screen. iOS uses the same plugin and its
 * system picker.
 *
 * THE BROWSER PATH IS GONE (owner, 2026-12-13). The web app no longer draws a contact control at
 * all (`isMobileApp`), so the browser's Contact Picker API (`navigator.contacts`) could never be
 * reached from the product. Keeping a second, untested code path only made it look as if the
 * browser could read an address book; it cannot, and it never did on Android's WebView.
 *
 * GRANTED IS REMEMBERED BY THE OS, NOT BY THIS FILE. Every call checks the OS first and only asks
 * when it has never been answered, so a returning user never sees a dialog twice. When the answer
 * was "don't ask again", the OS stops showing its dialog: the call then answers `blocked` and the
 * screen tells the person where Settings is instead of opening a picker that cannot work.
 */

import { Capacitor } from "@capacitor/core";

export interface PickedContact {
  name: string;
  phone: string;
}

/** What the OS currently says about this app reading the address book. */
export type ContactAccess = "granted" | "denied" | "prompt" | "blocked" | "unsupported";

/** A refusal the screen can explain, rather than a silent nothing. */
export type ContactPickFailure = "denied" | "blocked" | "unsupported" | "failed";

export class ContactPickError extends Error {
  code: ContactPickFailure;
  constructor(code: ContactPickFailure) {
    super(code);
    this.code = code;
  }
}

/** One selectable phone number from the address book. */
export interface ContactEntry extends PickedContact {
  id: string;
}


/** The key that remembers the OS dialog was already shown, so a denial can be called permanent. */
const ASKED_KEY = "hisabpay.permissions.asked.contacts";

function wasAsked(): boolean {
  try {
    return localStorage.getItem(ASKED_KEY) === "true";
  } catch {
    return false;
  }
}

function markAsked() {
  try {
    localStorage.setItem(ASKED_KEY, "true");
  } catch {
    // Private mode: the OS dialog is still the source of truth.
  }
}

/**
 * Does this shell actually carry the plugin?
 *
 * `isNativePlatform()` answers "is this an app", not "does this build have contacts". A bundle
 * delivered over the air can land on a shell built before the plugin was added, and the
 * platform check alone would then draw a picker whose every tap throws. The bridge knows which
 * plugins were registered natively, so that is what the control keys off.
 */
function nativeContactsAvailable(): boolean {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    return Capacitor.isPluginAvailable("Contacts");
  } catch {
    return false;
  }
}

/** The plugin exists only in the installed app; importing it on the web would fail the build's chunk. */
async function nativeContacts() {
  if (!nativeContactsAvailable()) return null;
  try {
    const mod = await import("@capacitor-community/contacts");
    return mod.Contacts ?? null;
  } catch {
    return null;
  }
}

/**
 * Is this the installed app (Android/iOS), as opposed to a browser or the desktop web app?
 *
 * The address book belongs to the phone. The web app shows no contact control at all (owner,
 * 2026-12-13): a desktop has no address book to read, and a button that only ever opens a manual
 * form is noise beside a number field.
 */
export function isMobileApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/**
 * Can this device show a contact picker at all?
 *
 * Deliberately synchronous and capability-based: the caller decides whether to draw the control,
 * and a control that can only fail is worse than none. The permission is asked later, on click.
 */
export function canPickContact(): boolean {
  // The shell must actually contain the plugin, not merely be native: an OTA bundle can run on
  // an APK built before contacts existed, and a button that can only fail is worse than none.
  return nativeContactsAvailable();
}

/** The OS's answer right now, without showing a dialog. */
export async function contactAccess(): Promise<ContactAccess> {
  const contacts = await nativeContacts();
  if (contacts) {
    try {
      const status = await contacts.checkPermissions();
      if (status.contacts === "granted" || status.contacts === "limited") return "granted";
      if (status.contacts === "denied") return wasAsked() ? "blocked" : "denied";
      return "prompt";
    } catch {
      return "prompt";
    }
  }
  // No plugin in this shell (an old APK): the app cannot read the book however it is asked.
  return "unsupported";
}

/** Ask the OS, unless it has already answered. Returns the answer after the request. */
export async function requestContactAccess(): Promise<ContactAccess> {
  const state = await contactAccess();
  if (state === "granted" || state === "blocked" || state === "unsupported") return state;
  const contacts = await nativeContacts();
  if (!contacts) return state;
  markAsked();
  try {
    const status = await contacts.requestPermissions();
    if (status.contacts === "granted" || status.contacts === "limited") return "granted";
    return status.contacts === "denied" ? "blocked" : "denied";
  } catch {
    return "denied";
  }
}

/**
 * Can this shell list the address book inside our own screen?
 *
 * Only the installed app can. There is no web fallback: outside the app the control is not drawn.
 */
export function canListContacts(): boolean {
  return nativeContactsAvailable();
}

/**
 * The whole address book, one row per phone number.
 *
 * A person with a mobile and an office number is two choices, because the number is what the form
 * stores. Asking for the permission here is deliberate: the picker screen is opened by a tap, and
 * this is the moment the app can explain why it needs the address book.
 */
export async function listContacts(): Promise<ContactEntry[]> {
  const contacts = await nativeContacts();
  if (!contacts) throw new ContactPickError("unsupported");

  const access = await requestContactAccess();
  if (access === "blocked" || access === "denied") throw new ContactPickError("blocked");
  if (access === "unsupported") throw new ContactPickError("unsupported");

  try {
    const result = await contacts.getContacts({ projection: { name: true, phones: true } });
    const rows: ContactEntry[] = [];
    const seen = new Set<string>();
    for (const contact of result.contacts ?? []) {
      const name = String(contact.name?.display ?? "").trim();
      (contact.phones ?? []).forEach((phone, index) => {
        const number = String(phone.number ?? "").trim();
        if (!number) return;
        const key = number.replace(/\D/g, "");
        if (!key || seen.has(`${name}|${key}`)) return;
        seen.add(`${name}|${key}`);
        rows.push({
          id: `${contact.contactId}:${index}`,
          name: name || number,
          phone: number,
        });
      });
    }
    return rows.sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    const message = String((error as { message?: string })?.message ?? "").toLowerCase();
    if (message.includes("denied") || message.includes("permission")) {
      throw new ContactPickError("blocked");
    }
    throw new ContactPickError("failed");
  }
}

/**
 * Opens the device picker. `null` means the reader backed out — not a failure.
 *
 * A refused or unavailable permission throws a `ContactPickError` instead, because "nothing
 * happened" is exactly the experience this was built to remove: the screen says why, and where to
 * change it when only Settings can. There is no browser fallback: outside the installed app the
 * call answers `unsupported` and the caller's screen is never drawn.
 */
export async function pickContact(): Promise<PickedContact | null> {
  const contacts = await nativeContacts();
  if (contacts) {
    const access = await requestContactAccess();
    if (access === "blocked" || access === "denied") throw new ContactPickError("blocked");
    if (access === "unsupported") throw new ContactPickError("unsupported");
    try {
      const result = await contacts.pickContact({
        projection: { name: true, phones: true },
      });
      const picked = result?.contact;
      if (!picked) return null;
      const name = String(picked.name?.display ?? "").trim();
      const phone = String((picked.phones ?? []).find((row: { number?: string | null }) => row.number)?.number ?? "").trim();
      if (!name && !phone) return null;
      return { name, phone };
    } catch (error) {
      // The plugin reports a cancelled picker and a refused permission the same way; the access
      // check above already ruled out a refusal, so a throw here is the reader backing out.
      const message = String((error as { message?: string })?.message ?? "").toLowerCase();
      if (message.includes("cancel")) return null;
      if (message.includes("denied") || message.includes("permission")) {
        throw new ContactPickError("blocked");
      }
      return null;
    }
  }

  // Not the installed app, or an APK built before the plugin: nothing can open a picker.
  throw new ContactPickError("unsupported");
}
