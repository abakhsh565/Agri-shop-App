import { ContactRound } from "lucide-react";
import { canPickContact, pickContact, type PickedContact } from "@/lib/contacts";
import { useT } from "@/lib/i18n";

/**
 * The phone's own address book, as one control.
 *
 * WHY ONE COMPONENT. The Contact Picker API is not on every device: Android Chrome and the app's
 * WebView have it, desktop browsers and iOS do not. Every screen that entered a phone number used to
 * either draw a button that could only fail, or quietly not offer the phone's contacts at all. This
 * checks the capability first and renders NOTHING where the picker does not exist — a control that
 * can only fail is worse than no control.
 *
 * A refused permission is the reader's choice, not an error: `pickContact` answers null and this
 * control stays quiet. The caller decides what a picked contact fills (name, phone, or both).
 */
export default function ContactPickButton({
  onPick,
  testId,
  variant = "pill",
  disabled = false,
}: {
  onPick: (contact: PickedContact) => void;
  testId?: string;
  /** `pill` is the labelled control beside a field label; `icon` is the round one beside an input. */
  variant?: "pill" | "icon";
  disabled?: boolean;
}) {
  const t = useT();
  if (!canPickContact()) return null;

  async function choose() {
    try {
      const contact = await pickContact();
      if (contact) onPick(contact);
    } catch {
      // Permission refused or the picker was cancelled: nothing to report.
    }
  }

  if (variant === "icon") {
    return (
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
    );
  }

  return (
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
      <ContactRound size={12} /> {t("contacts.pick")}
    </button>
  );
}
