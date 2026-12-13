import { Link2, UserPlus } from "lucide-react";
import { useT } from "@/lib/i18n";
import {
  PersonConnectionSheets,
  usePersonConnection,
} from "@/components/people/PersonConnection";

/**
 * The one-line door from a conversation to the customer book.
 *
 * WHY IT EXISTS. The owner asked that when a message arrives from a farmer who is not a customer
 * yet, the conversation itself offers to make him one — the profile page is a second tap away, and
 * a farmer who has just asked for something is exactly the moment the shop wants him in the book.
 *
 * TWO DOORS, ONE LINE. The app already knows which case this is:
 *   * no customer has his number  → "Add as customer" writes the record and links it, in one tap;
 *   * a customer already has it   → "Connect" opens the same review sheet the customer screen
 *                                  uses, and only then links the two records. No second record is
 *                                  created, which is where the duplicate-key toast came from.
 * A connected farmer gets no strip at all: the conversation stays the conversation.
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
  // One controller, shared with the sheet: the strip paints its verdict, and the sheet performs
  // the write. A second copy of this state is how the button and the sheet start disagreeing.
  const conn = usePersonConnection({
    mode: "farmer",
    farmerId,
    self: { name: farmerName, phone: farmerPhone },
  });

  const matched = conn.matched && Boolean(conn.other);
  const kind = matched ? "matched" : conn.state === "none" ? "none" : "hidden";

  if (kind === "hidden") return null;

  return (
    <>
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
            {matched ? <Link2 size={15} strokeWidth={1.7} /> : <UserPlus size={15} strokeWidth={1.5} />}
          </span>
          <div className="min-w-0 flex-1">
            <p
              className="text-12 font-semibold truncate"
              style={{ color: "var(--text-primary)" }}
            >
              {matched ? t("link.bannerMatchedTitle") : t("link.bannerTitle")}
            </p>
            <p className="text-10 truncate" style={{ color: "var(--text-secondary)" }}>
              {matched
                ? t("link.bannerMatchedBody", { name: conn.other?.name ?? farmerName })
                : t("link.bannerBody")}
            </p>
          </div>
          <button
            type="button"
            onClick={() => (matched ? conn.openConnect() : void conn.addAsCustomer())}
            disabled={!matched && conn.addingCustomer}
            className="shrink-0 h-8 px-3 rounded-full text-11 font-semibold ds-pressable disabled:opacity-50"
            style={{ background: "var(--brand)", color: "#0a0a0a" }}
            data-testid={matched ? "thread-connect-customer" : "thread-add-customer"}
          >
            {!matched && conn.addingCustomer
              ? t("common.saving")
              : matched
                ? t("connect.short")
                : t("link.addAsCustomer")}
          </button>
        </div>
      </div>
      <PersonConnectionSheets conn={conn} self={{ name: farmerName, phone: farmerPhone }} />
    </>
  );
}
