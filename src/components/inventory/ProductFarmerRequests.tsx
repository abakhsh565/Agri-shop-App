import { useEffect, useRef, useState } from "react";
import { Inbox } from "lucide-react";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import Button from "@/components/ui/Button";
import { useT } from "@/lib/i18n";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { useUIStore } from "@/stores/uiStore";
import {
  useFarmerMessagesStore,
  type FarmerRequestLine,
  type ProductFarmerRequest,
} from "@/stores/farmerMessagesStore";

/**
 * The farmers waiting on THIS product.
 *
 * WHY IT LIVES ON THE PRODUCT. A products request is about a pack, but the only place it could be
 * answered was the farmer's conversation. An owner reading the pack's own page could not see that
 * one or several farmers had picked it, so the page said nothing about work that was already
 * waiting. This section closes that gap without inventing a second approval: each row calls the
 * same one-tap decision the conversation uses.
 *
 * A request may contain more than one product. The row says how many other products are in the
 * same order, so accepting here is never a blind acceptance of items this page did not show.
 */
function lineForProduct(
  request: ProductFarmerRequest,
  productId: string,
  productName: string,
): FarmerRequestLine | undefined {
  const name = productName.trim().toLowerCase();
  return (request.request_lines ?? []).find(
    (line) =>
      (line.product_id != null && line.product_id === productId) ||
      (line.name != null && line.name.trim().toLowerCase() === name),
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

export default function ProductFarmerRequests({
  productId,
  productName,
  enabled,
}: {
  productId: string;
  productName: string;
  /** Only the shop's owner side can answer these; the RPC enforces the same rule. */
  enabled: boolean;
}) {
  const t = useT();
  const addToast = useUIStore((s) => s.addToast);
  const loadProductRequests = useFarmerMessagesStore((s) => s.loadProductRequests);
  const decideRequest = useFarmerMessagesStore((s) => s.decideRequest);

  const [requests, setRequests] = useState<ProductFarmerRequest[] | null>(null);
  // A failed read is not an empty list: the section disappears rather than telling the owner
  // that nobody asked when the app could not actually ask the database.
  const [failed, setFailed] = useState(false);
  const [deciding, setDeciding] = useState<string | null>(null);
  // A second tap arrives before React has re-rendered the disabled button; only a ref closed
  // synchronously on the first tap can stop it from sending a second decision.
  const decidingRef = useRef(false);

  useEffect(() => {
    if (!enabled) {
      setRequests(null);
      return;
    }
    let alive = true;
    setRequests(null);
    setFailed(false);
    void loadProductRequests(productId)
      .then((rows) => {
        if (alive) setRequests(rows);
      })
      .catch(() => {
        // A product page must still render when the request read fails (an older database, a
        // dropped connection). The absence of the section is the honest state; an error card
        // here would make the product itself look broken.
        if (alive) {
          setRequests([]);
          setFailed(true);
        }
      });
    return () => {
      alive = false;
    };
  }, [enabled, loadProductRequests, productId]);

  async function answer(request: ProductFarmerRequest, accept: boolean) {
    if (decidingRef.current) return;
    decidingRef.current = true;
    setDeciding(request.id);
    try {
      await decideRequest(request.id, accept);
      setRequests((current) => current?.filter((row) => row.id !== request.id) ?? []);
      addToast(
        accept ? t("products.requestAccepted") : t("products.requestDeclined"),
        "success",
      );
    } catch {
      addToast(t("products.requestActionFailed"), "error");
    } finally {
      decidingRef.current = false;
      setDeciding(null);
    }
  }

  if (!enabled || failed || !requests) return null;

  return (
    <section className="flex flex-col gap-2" data-testid="product-farmer-requests">
      <div className="flex items-center justify-between gap-3 px-1">
        <p className="ds-section-label" style={{ color: "var(--text-secondary)" }}>
          {t("products.farmerRequests")}
        </p>
        {requests.length > 0 && (
          <span
            className="shrink-0 rounded-full px-2 py-0.5 text-10 font-bold tabular-nums"
            style={{ background: "var(--warning-bg)", color: "var(--warning)" }}
          >
            {requests.length}
          </span>
        )}
      </div>
      {requests.length > 0 && (
        <p className="px-1 text-12 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
          {t("products.farmerRequestsHint")}
        </p>
      )}

      {requests.length === 0 ? (
        <div
          className="flex flex-col items-center gap-1.5 rounded-[var(--radius-card)] px-5 py-5 text-center"
          style={{ background: "var(--tone-card)" }}
          data-testid="product-farmer-requests-empty"
        >
          <Inbox size={20} strokeWidth={1.8} style={{ color: "var(--text-tertiary)" }} aria-hidden />
          <p className="text-13 font-semibold" style={{ color: "var(--text-primary)" }}>
            {t("products.farmerRequestsEmpty")}
          </p>
          <p className="text-11 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {t("products.farmerRequestsEmptyHint")}
          </p>
        </div>
      ) : (
      <ListCard>
        {requests.map((request) => {
          const line = lineForProduct(request, productId, productName);
          const otherProducts = Math.max(
            0,
            (request.request_lines?.length ?? 0) - (line ? 1 : 0),
          );
          const payment =
            request.payment_type === "full"
              ? t("messages.fullPayment")
              : request.payment_type === "credit"
                ? t("messages.onCredit")
                : null;

          return (
            <ListRow
              key={request.id}
              testId={`farmer-request-${request.id}`}
              tile={
                <div
                  className="flex size-10 shrink-0 items-center justify-center rounded-full text-11 font-bold"
                  style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
                  aria-hidden
                >
                  {initials(request.farmer_name)}
                </div>
              }
            >
              <div className="flex min-w-0 flex-col gap-1">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-14 font-semibold" style={{ color: "var(--text-primary)" }}>
                      {request.farmer_name}
                    </p>
                    <p className="truncate text-11" style={{ color: "var(--text-secondary)" }}>
                      {[request.farmer_village, formatDate(request.created_at)]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <span
                    className="shrink-0 text-13 font-bold tabular-nums"
                    style={{ color: "var(--text-primary)" }}
                  >
                    {formatCurrency(request.requested_amount ?? 0)}
                  </span>
                </div>

                <p className="text-13" style={{ color: "var(--text-primary)" }}>
                  {line?.qty != null
                    ? t("products.farmerRequestQty", {
                        qty: String(line.qty),
                        unit: line.unit ?? "",
                      })
                    : t("products.farmerRequestProduct")}
                </p>

                {(payment || request.pay_now != null || request.delivery_option) && (
                  <p className="text-11 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                    {[
                      payment,
                      request.pay_now != null && request.pay_now > 0
                        ? `${formatCurrency(request.pay_now)} ${t("messages.paidNow")}`
                        : null,
                      request.delivery_option,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}

                {otherProducts > 0 && (
                  <p className="text-11" style={{ color: "var(--text-tertiary)" }}>
                    {t("products.farmerRequestMore", { count: String(otherProducts) })}
                  </p>
                )}

                <div className="grid grid-cols-2 gap-2 pt-1.5">
                  <Button
                    size="md"
                    variant="cta"
                    disabled={deciding !== null}
                    onClick={() => void answer(request, true)}
                    testId={`farmer-request-accept-${request.id}`}
                  >
                    {t("products.acceptRequest")}
                  </Button>
                  <Button
                    size="md"
                    variant="outline"
                    disabled={deciding !== null}
                    onClick={() => void answer(request, false)}
                    testId={`farmer-request-decline-${request.id}`}
                  >
                    {t("products.declineRequest")}
                  </Button>
                </div>
              </div>
            </ListRow>
          );
        })}
      </ListCard>
      )}
    </section>
  );
}
