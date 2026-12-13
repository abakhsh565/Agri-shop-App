import { useState } from "react";
import { ContactRound } from "lucide-react";
import {
  canListContacts,
  isMobileApp,
  requestContactAccess,
  type PickedContact,
} from "@/lib/contacts";
import ContactPickerScreen from "@/components/ui/ContactPickerScreen";
import { useT } from "@/lib/i18n";
import { useUIStore } from "@/stores/uiStore";

/**
 * The phone's own address book, as one control.
 *
 * WHY ONE COMPONENT. Every screen that enters a phone number used to either draw a button that
 * could only fail, or quietly not offer the phone's contacts at all. This checks the capability
 * first and renders NOTHING where no picker exists — a control that can only fail is worse than no
 * control.
 *
 * A refused permission is the reader's choice, not an error, but silence is not an answer: the
 * button says what happened, and when Android has stopped asking it says where the permission can
 * be changed. A cancelled picker stays quiet.
 *
 * MOBILE ONLY (owner, 2026-12-13). The address book belongs to the phone, so the installed app is
 * the only place this control appears. On the web app it renders nothing: the desktop has nothing
 * to read, and a button that can only open a manual form is noise beside a number field.
 */
export default function ContactPickButton({
  onPick,
  onPickMany,
  multiple = false,
  testId,
  variant = "pill",
  disabled = false,
}: {
  onPick: (contact: PickedContact) => void;
  /** A field that stores several numbers receives all chosen rows at once. */
  onPickMany?: (contacts: PickedContact[]) => void;
  multiple?: boolean;
  testId?: string;
  /** `pill` is the labelled control beside a field label; `icon` is the round one beside an input. */
  variant?: "pill" | "icon";
  disabled?: boolean;
}) {
  const t = useT();
  const addToast = useUIStore((s) => s.addToast);
  const [screenOpen, setScreenOpen] = useState(false);

  // Every hook runs before this line, so the web build hides the control without a hook-order bug.
  if (!isMobileApp()) return null;

  async function choose() {
    // A shell built before the contacts plugin was added (an over-the-air bundle on an old APK)
    // cannot read the address book however it is asked. Say so once instead of opening a screen
    // whose only honest content would be this same sentence.
    if (!canListContacts()) {
      addToast(t("contacts.updateApp"), "error");
      return;
    }
    // ASK FIRST, THEN OPEN (owner, 2026-12-05). The full screen used to open and only then ask,
    // so the OS dialog appeared over a list that had already painted its empty state. Asking on
    // the tap makes the permission the first thing the reader sees, and the screen only opens
    // once the answer is known.
    const access = await requestContactAccess();
    if (access === "blocked" || access === "denied") {
      addToast(`${t("contacts.blocked")} ${t("appPerm.blockedBody")}`, "error");
    }
    setScreenOpen(true);
  }

  const screen = (
    <ContactPickerScreen
      open={screenOpen}
      multiple={multiple}
      onClose={() => setScreenOpen(false)}
      onPick={(contacts) => {
        if (multiple && onPickMany) onPickMany(contacts);
        else if (contacts[0]) onPick(contacts[0]);
      }}
    />
  );

  if (variant === "icon") {
    return (
      <>
      <button
        type="button"
        onClick={() => void choose()}
        disabled={disabled}
        aria-label={t("contact.pick")}
        title={t("contact.pick")}
        data-testid={testId ?? "contact-pick"}
        className="size-12 rounded-full flex items-center justify-center shrink-0 active:opacity-70 disabled:opacity-45"
        style={{
          background: "var(--surface-2)",
          color: "var(--text-secondary)",
          border: "1px solid var(--divider)",
        }}
      >
        <ContactRound size={17} />
      </button>
      {screen}
      </>
    );
  }

  return (
    <>
    <button
      type="button"
      onClick={() => void choose()}
      disabled={disabled}
      data-testid={testId ?? "contact-pick"}
      className="flex items-center gap-1.5 h-7 px-2.5 rounded-full text-10 font-semibold active:opacity-70 disabled:opacity-45"
      style={{
        background: "var(--surface-2)",
        color: "var(--text-secondary)",
        border: "1px solid var(--divider)",
      }}
    >
      <ContactRound size={12} /> {t("contact.pick")}
    </button>
    {screen}
    </>
  );
}
