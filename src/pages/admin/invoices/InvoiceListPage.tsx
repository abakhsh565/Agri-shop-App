import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { MessageCircle, MoreVertical, Pencil, Plus, Printer, ReceiptText, Settings, Share } from "lucide-react";
import StatusBar from "@/components/ui/StatusBar";
import NavHeader from "@/components/ui/NavHeader";
import SheetActionGroups from "@/components/ui/SheetActionGroups";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import Button from "@/components/ui/Button";
import Sheet from "@/components/ui/Sheet";
import { SkeletonList } from "@/components/ui/Skeleton";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import RollingNumber from "@/components/ui/RollingNumber";
import { invoiceSummary, listInvoices, type Invoice } from "@/lib/invoices";
import { whatsappShareUrl } from "@/lib/appInvite";

type Filter = "all" | "unpaid" | "paid";

/**
 * The shop's invoice book.
 *
 * Reads top-down the way a shopkeeper asks the question: how much is still owed to me, and how much
 * has this paperwork collected. The list under it is the paperwork itself, filtered by the one
 * thing anybody filters a bill book by — paid or not.
 */
export default function InvoiceListPage() {
  const navigate = useNavigate();
  const base = useShellBase();
  const t = useT();

  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [error, setError] = useState<string | null>(null);
  const [menuInvoice, setMenuInvoice] = useState<Invoice | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  /**
   * The bill as one message — the same lines the print screen shares, so a bill shared from the
   * list says exactly what the one shared from its page says.
   */
  function invoiceMessage(inv: Invoice): string {
    const due = Math.max(inv.total - inv.amount_paid, 0);
    return [
      inv.invoice_number,
      inv.customer_name,
      `${t("invoice.total")}: ${formatCurrency(inv.total)}`,
      due > 0 ? `${t("invoice.balanceDue")}: ${formatCurrency(due)}` : t("invoice.alreadyCleared"),
      inv.due_date ? `${t("invoice.dueDate")}: ${formatDate(inv.due_date)}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  }

  async function share(inv: Invoice) {
    setMenuInvoice(null);
    setNotice(null);
    const text = invoiceMessage(inv);
    try {
      if (typeof navigator !== "undefined" && navigator.share) {
        await navigator.share({ title: inv.invoice_number, text });
        return;
      }
      if (inv.customer_phone) {
        window.open(whatsappShareUrl(inv.customer_phone, text), "_blank");
        return;
      }
      await navigator.clipboard.writeText(text);
      setNotice(t("invoice.copied"));
    } catch {
      // A dismissed share sheet is not a failure; saying nothing is the honest report.
    }
  }

  function sendReminder(inv: Invoice) {
    setMenuInvoice(null);
    if (inv.customer_phone) {
      window.open(whatsappShareUrl(inv.customer_phone, invoiceMessage(inv)), "_blank");
    }
  }

  useEffect(() => {
    let alive = true;
    listInvoices()
      .then((rows) => {
        if (alive) setInvoices(rows);
      })
      .catch((e: unknown) => {
        if (alive) {
          setInvoices([]);
          setError(e instanceof Error ? e.message : String(e));
        }
      });
    return () => {
      alive = false;
    };
  }, []);

  const rows = invoices ?? [];
  const summary = invoiceSummary(rows);
  const visible =
    filter === "all" ? rows : rows.filter((inv) => (filter === "paid" ? inv.status === "paid" : inv.status !== "paid"));

  return (
    <div className="flex flex-col bg-background w-full min-h-full">
      <StatusBar />
      <NavHeader
        title={t("invoice.title")}
        right={
          <button
            type="button"
            onClick={() => navigate(`${base}/invoices/settings`)}
            aria-label={t("invoiceSettings.open")}
            data-testid="invoice-list-settings"
            className="flex items-center justify-center size-11 rounded-full active:opacity-60"
            style={{ color: "var(--text-primary)" }}
          >
            <Settings size={18} />
          </button>
        }
      />

      <div className="px-4 pt-1 pb-3">
        <Button variant="cta" size="md" fullWidth onClick={() => navigate(`${base}/invoices/new`)}>
          <span className="flex items-center justify-center gap-2">
            <Plus size={16} />
            {t("invoice.new")}
          </span>
        </Button>
      </div>

      {/* What the paperwork is worth, before the paperwork itself. */}
      <div className="px-4 pb-4">
        <div
          className="rounded-[var(--radius-card)] p-4 grid grid-cols-2 gap-3"
          style={{ background: "var(--surface-2)" }}
        >
          <div>
            <p className="text-11 font-medium flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
              <span className="size-1.5 rounded-full inline-block" style={{ background: "var(--warning)" }} />
              {t("invoice.unpaid")}
            </p>
            <p className="text-20 font-bold mt-1" style={{ color: "var(--text-primary)" }} data-testid="invoice-unpaid-total">
              <RollingNumber value={summary.unpaid} format={formatCurrency} animateOnMount />
            </p>
          </div>
          <div>
            <p className="text-11 font-medium flex items-center gap-1.5" style={{ color: "var(--text-secondary)" }}>
              <span className="size-1.5 rounded-full inline-block" style={{ background: "var(--brand)" }} />
              {t("invoice.collected")}
            </p>
            <p className="text-20 font-bold mt-1" style={{ color: "var(--text-primary)" }} data-testid="invoice-collected-total">
              <RollingNumber value={summary.collected} format={formatCurrency} animateOnMount />
            </p>
          </div>
        </div>
      </div>

      {/* The one control a bill book needs: which bills. Same segmented control as the Action Center. */}
      <div className="px-4 pb-3">
        <SegmentedTabs
          value={filter}
          onChange={setFilter}
          items={[
            { key: "all" as Filter, label: t("invoice.filterAll") },
            { key: "unpaid" as Filter, label: t("invoice.unpaid") },
            { key: "paid" as Filter, label: t("invoice.statusPaid") },
          ]}
        />
      </div>

      {error && (
        <p className="px-4 pb-3 text-12" style={{ color: "var(--error)" }}>
          {error}
        </p>
      )}

      {invoices === null && <SkeletonList rows={4} />}

      {invoices !== null && visible.length === 0 && (
        <div className="px-4 pt-6">
          <div
            className="rounded-[var(--radius-card)] p-6 flex flex-col items-center text-center gap-2"
            style={{ background: "var(--surface-2)" }}
          >
            <div className="size-11 rounded-full flex items-center justify-center" style={{ background: "var(--surface-3, var(--muted))" }}>
              <ReceiptText size={20} style={{ color: "var(--text-secondary)" }} />
            </div>
            <p className="text-14 font-semibold" style={{ color: "var(--text-primary)" }}>
              {filter === "all" ? t("invoice.emptyTitle") : t("invoice.emptyFiltered")}
            </p>
            <p className="text-12" style={{ color: "var(--text-secondary)" }}>
              {t("invoice.emptyHint")}
            </p>
          </div>
        </div>
      )}

      {visible.length > 0 && (
        <div className="pb-6">
          {/* The card keeps the page's 16px gutter. Full-bleed, its rounded edge was cut by the
              screen and its figures sat 6px from the border while the tabs above were inset — the
              one list on the page that did not line up with anything. */}
          <ListCard className="mx-4">
            {visible.map((inv) => {
              return (
                <ListRow
                  key={inv.id}
                  onClick={() => navigate(`${base}/invoices/${inv.id}`)}
                  tile={
                    <div
                      className="size-10 rounded-full flex items-center justify-center text-13 font-bold shrink-0"
                      style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
                    >
                      {inv.customer_name.charAt(0).toUpperCase()}
                    </div>
                  }
                  title={`${inv.invoice_number} · ${inv.customer_name}`}
                  meta={
                    <>
                      {formatDate(inv.issued_on)} · <RollingNumber text={formatCurrency(inv.total)} />
                    </>
                  }
                  // Two controls per invoice: the one action worth a tap of its own (share), and
                  // the rest behind the three dots. The eye that used to sit here repeated what
                  // tapping the row already does, so it went.
                  trailing={
                    <div
                      className="flex items-center gap-0.5 shrink-0"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void share(inv)}
                        aria-label={`${t("invoice.share")} ${inv.invoice_number}`}
                        data-testid={`invoice-share-${inv.id}`}
                        className="flex items-center justify-center size-9 rounded-full active:opacity-60 shrink-0"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        <Share size={17} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setMenuInvoice(inv)}
                        aria-label={t("common.more")}
                        aria-haspopup="dialog"
                        data-testid={`invoice-actions-${inv.id}`}
                        className="flex items-center justify-center size-9 rounded-full active:opacity-60 shrink-0"
                        style={{ color: "var(--text-secondary)" }}
                      >
                        <MoreVertical size={17} />
                      </button>
                    </div>
                  }
                />
              );
            })}
          </ListCard>
        </div>
      )}

      {notice && (
        <p className="px-4 pt-3 text-12" style={{ color: "var(--text-secondary)" }} data-testid="invoice-share-notice">
          {notice}
        </p>
      )}

      {/* Everything an invoice can do, in one sheet — the row keeps only its two fastest actions. */}
      {/* One action sheet for the whole app: grouped rounded cards, no heading (owner,
          2026-12-05). The bill's number and customer were a heading restating the row behind it. */}
      <Sheet
        open={menuInvoice !== null}
        title={menuInvoice ? `${menuInvoice.invoice_number} · ${menuInvoice.customer_name}` : ""}
        onClose={() => setMenuInvoice(null)}
        closeButton={false}
        hideTitle
        flush
        popover
      >
        {menuInvoice && (
          <SheetActionGroups
            groups={[
              {
                id: "invoice",
                title: "",
                actions: [
                  {
                    id: "open",
                    icon: ReceiptText,
                    title: t("invoice.openInvoice"),
                    onClick: () => {
                      const id = menuInvoice.id;
                      setMenuInvoice(null);
                      navigate(`${base}/invoices/${id}`);
                    },
                  },
                  {
                    id: "share",
                    icon: Share,
                    title: t("invoice.share"),
                    onClick: () => void share(menuInvoice),
                  },
                  {
                    id: "preview",
                    icon: Printer,
                    title: t("invoice.preview"),
                    onClick: () => {
                      const id = menuInvoice.id;
                      setMenuInvoice(null);
                      navigate(`${base}/invoices/${id}/print`);
                    },
                  },
                  {
                    id: "edit",
                    icon: Pencil,
                    title: t("invoice.edit"),
                    onClick: () => {
                      const id = menuInvoice.id;
                      setMenuInvoice(null);
                      navigate(`${base}/invoices/${id}/edit`);
                    },
                  },
                ],
              },
              {
                id: "remind",
                title: "",
                actions:
                  menuInvoice.status !== "paid" && menuInvoice.customer_phone
                    ? [
                        {
                          id: "remind",
                          icon: MessageCircle,
                          title: t("invoice.sendReminder"),
                          onClick: () => sendReminder(menuInvoice),
                        },
                      ]
                    : [],
              },
            ]}
          />
        )}
      </Sheet>
    </div>
  );
}
