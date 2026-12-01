import { useEffect, useRef, useState } from "react";
import { UserPlus } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useUIStore } from "@/stores/uiStore";
import { useFarmerMessagesStore } from "@/stores/farmerMessagesStore";
import { createCustomerFromFarmer, fetchFarmerCustomerLink } from "@/lib/customerFarmer";

/**
 * The one-line door from a conversation to the customer book.
 *
 * WHY IT EXISTS. The owner asked that when a message arrives from a farmer who is not a customer
 * yet, the conversation itself offers to make him one — the profile page is a second tap away, and
 * a farmer who has just asked for something is exactly the moment the shop wants him in the book.
 *
 * WHY IT HIDES ITSELF. A connected farmer, an unreadable link and a farmer already in the book all
 * get no strip: the conversation stays the conversation. The strip appears only for a real gap, and
 * it says what it will do (nothing is copied; the balance starts at zero) before the tap.
 */
export default function FarmerCustomerBanner({
  farmerId,
  farmerName,
  farmerPhone,
}: {
  farmerId: string;
  farmerName: string;
  farmerPhone: string;
}) {
  const t = useT();
  const addToast = useUIStore((s) => s.addToast);
  const loadThreads = useFarmerMessagesStore((s) => s.loadThreads);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  // The state only paints the button; the claim that survives a second tap in the same task is the ref.
  const busyRef = useRef(false);

  useEffect(() => {
    let active = true;
    fetchFarmerCustomerLink(farmerId)
      .then((link) => {
        if (active) setShow(link.state === "none");
      })
      .catch(() => {
        // Unreadable: no strip. A banner that might be wrong is worse than no banner.
        if (active) setShow(false);
      });
    return () => {
      active = false;
    };
  }, [farmerId]);

  async function add() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await createCustomerFromFarmer(farmerId);
      addToast(result.created ? t("link.customerAdded") : t("link.connectedToast"), "success");
      setShow(false);
      // The Messages list shows which farmers are customers; it has to re-read now, not later.
      void loadThreads("").catch(() => undefined);
    } catch (e) {
      addToast(e instanceof Error ? e.message : t("link.failed"), "error");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!show) return null;

  return (
    <div className="px-3 pb-2">
      <div
        className="ds-card flex items-center gap-2.5 py-2.5"
        data-testid="thread-customer-banner"
        aria-label={`${farmerName} ${farmerPhone}`}
      >
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-full"
          style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
        >
          <UserPlus size={15} strokeWidth={1.5} />
        </span>
        <div className="min-w-0 flex-1">
          <p
            className="text-12 font-semibold truncate"
            style={{ color: "var(--text-primary)" }}
          >
            {t("link.bannerTitle")}
          </p>
          <p className="text-10 truncate" style={{ color: "var(--text-secondary)" }}>
            {t("link.bannerBody")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void add()}
          disabled={busy}
          className="shrink-0 h-8 px-3 rounded-full text-11 font-semibold ds-pressable disabled:opacity-50"
          style={{ background: "var(--brand)", color: "#0a0a0a" }}
          data-testid="thread-add-customer"
        >
          {busy ? t("common.saving") : t("link.addAsCustomer")}
        </button>
      </div>
    </div>
  );
}
