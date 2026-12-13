import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { CalendarClock, Link2, MessageSquare, Phone, Wallet } from "lucide-react";
import PersonProfileScreen from "@/components/people/PersonProfileScreen";
import {
  PersonConnectionCard,
  PersonConnectionSheets,
  usePersonConnection,
} from "@/components/people/PersonConnection";
import { useFarmerMessagesStore } from "@/stores/farmerMessagesStore";
import { useCustomersStore } from "@/stores/customersStore";
import { useShellBase } from "@/lib/useShellBase";
import { useT } from "@/lib/i18n";
import { whatsappShareUrl } from "@/lib/appInvite";
import Skeleton from "@/components/ui/Skeleton";
import CustomerProfilePage from "@/pages/employee/customers/CustomerProfilePage";
import PersonRequestsCard, { type RequestItem } from "@/components/people/PersonRequestsCard";
import type { Customer } from "@/types";

/**
 * The farmer behind a conversation, before he is a customer.
 *
 * WHY IT IS SMALL. Once the two records are connected there is one person and one screen — the
 * customer record — so this page would only be a second copy of it. It exists for the gap before
 * that: who is messaging, how the shop reaches him, and the one decision that closes the gap
 * (attach him to an existing customer, or add him to the customer list). No money card, no Khata,
 * no tabs: a farmer is not a customer of the credit book until he is one.
 */
export default function FarmerContactPage() {
  const { farmerId = "" } = useParams();
  const navigate = useNavigate();
  const base = useShellBase();
  const t = useT();
  const thread = useFarmerMessagesStore((s) => s.thread);
  const threads = useFarmerMessagesStore((s) => s.threads);
  const loadThread = useFarmerMessagesStore((s) => s.loadThread);
  const customers = useCustomersStore((s) => s.customers);
  const customersReady = useCustomersStore((s) => s.ready);
  const loadCustomers = useCustomersStore((s) => s.load);
  const loadOneCustomer = useCustomersStore((s) => s.loadOne);

  useEffect(() => {
    if (farmerId) void loadThread(farmerId, { markRead: false });
  }, [farmerId, loadThread]);

  useEffect(() => {
    if (!customersReady) void loadCustomers();
  }, [customersReady, loadCustomers]);

  const farmer = thread && thread.farmer.id === farmerId ? thread.farmer : null;
  const conn = usePersonConnection({
    mode: "farmer",
    farmerId,
    self: farmer ? { name: farmer.name, phone: farmer.phone } : undefined,
  });

  // What the farmer app is still waiting on. The counts come from the list row, which is the
  // shop's own record of the conversation; the request itself is answered in the chat.
  const row = threads.find((item) => item.farmer_id === farmerId);
  const requestItems: RequestItem[] = [];
  if ((row?.open_requests ?? 0) > 0) {
    requestItems.push({
      id: "credit",
      icon: Wallet,
      label: t("messages.creditRequest"),
      text: t("requests.count", { count: String(row?.open_requests) }),
      meta: t("requests.fromFarmerApp"),
      open: true,
    });
  }
  if ((row?.open_visits ?? 0) > 0) {
    requestItems.push({
      id: "visit",
      icon: CalendarClock,
      label: t("messages.visitRequest"),
      text: t("requests.count", { count: String(row?.open_visits) }),
      meta: t("requests.fromFarmerApp"),
      open: true,
    });
  }

  // A disconnect made on the customer record has to bring the short page back.
  useEffect(() => {
    const onChange = () => void conn.refresh();
    window.addEventListener("person-connection-changed", onChange);
    return () => window.removeEventListener("person-connection-changed", onChange);
  }, [conn]);

  // Connected, this page BECOMES the customer record — with its three-dot actions, money card
  // and tabs — whether the counterparty is in this branch or not (owner, 2026-12-06). The list
  // is branch-scoped, so a connected record from another branch is read on its own and shown
  // as a preview: it is never merged into this branch's customer list.
  const linkedId = conn.connected ? conn.other?.id ?? null : null;
  const [linkedPreview, setLinkedPreview] = useState<Customer | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // The list was loaded before the connection happened, so a customer created by "Add as
  // customer" would not be found until the next reload. Re-read it when the link appears.
  useEffect(() => {
    if (conn.connected) void loadCustomers();
  }, [conn.connected, loadCustomers]);

  useEffect(() => {
    if (!linkedId) {
      setLinkedPreview(null);
      setPreviewLoading(false);
      return;
    }
    if (customers.some((row) => row.id === linkedId)) {
      setLinkedPreview(null);
      setPreviewLoading(false);
      return;
    }
    let alive = true;
    setPreviewLoading(true);
    void loadOneCustomer(linkedId)
      .then((record) => {
        if (alive) setLinkedPreview(record);
      })
      .finally(() => {
        if (alive) setPreviewLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [linkedId, customers, loadOneCustomer]);

  const linkedCustomer =
    (linkedId ? customers.find((row) => row.id === linkedId) : null) ??
    (linkedPreview && linkedPreview.id === linkedId ? linkedPreview : null);

  if (linkedId && (!customersReady || previewLoading) && !linkedCustomer) {
    return (
      <div className="pt-4 px-4">
        <Skeleton className="h-[104px] w-full" />
      </div>
    );
  }

  if (linkedCustomer) {
    return (
      <CustomerProfilePage
        customerId={linkedCustomer.id}
        previewCustomer={linkedPreview?.id === linkedCustomer.id ? linkedPreview : undefined}
      />
    );
  }

  if (!farmer) {
    return (
      <div className="pt-4 px-4">
        <Skeleton className="h-[104px] w-full" />
      </div>
    );
  }

  return (
    <PersonProfileScreen
      backTo={`${base}/messages/${farmerId}`}
      hero={{
        name: farmer.name,
        phone: farmer.phone,
        secondary: farmer.village,
        badge: conn.connected
          ? { label: t("link.connected"), bg: "var(--brand-tint)", fg: "var(--brand-dark)", dot: "var(--brand-dark)" }
          : { label: t("link.notConnected"), bg: "var(--muted)", fg: "var(--text-secondary)" },
        accent: "var(--brand)",
        testId: "farmer-contact-hero",
      }}
      quick={[
        {
          icon: MessageSquare,
          label: t("messages.profileMessage"),
          onClick: () => navigate(`${base}/messages/${farmerId}`),
          testId: "farmer-contact-message",
        },
        {
          icon: Phone,
          label: t("messages.profileCall"),
          onClick: () => {
            window.location.href = `tel:${farmer.phone}`;
          },
          testId: "farmer-contact-call",
        },
        {
          icon: Phone,
          label: t("messages.profileWhatsapp"),
          onClick: () => window.open(whatsappShareUrl(farmer.phone, ""), "_blank", "noopener"),
          testId: "farmer-contact-whatsapp",
        },
        {
          icon: Link2,
          // None of the three doors asks a question it can answer itself: connected manages,
          // a phone match opens the one-tap confirmation, and no record adds the farmer directly.
          label: conn.connected
            ? t("link.manageConnection")
            : conn.matched
              ? t("connect.short")
              : t("link.addAsCustomer"),
          onClick: conn.connected
            ? conn.openManage
            : conn.matched
              ? conn.openConnect
              : () => void conn.addAsCustomer(),
          emphasis: true,
          testId: "farmer-contact-connect",
        },
      ]}
    >
      <div className="px-4 flex flex-col gap-3.5">
        {conn.connected && conn.other?.id && !linkedCustomer && (
          <div className="ds-card p-4 flex flex-col gap-1" data-testid="customer-other-branch">
            <p className="text-13 font-semibold" style={{ color: "var(--text-primary)" }}>
              {t("connect.otherBranchTitle")}
            </p>
            <p className="text-11 leading-relaxed" style={{ color: "var(--text-secondary)" }}>
              {t("connect.otherBranchBody")}
            </p>
          </div>
        )}
        <PersonConnectionCard conn={conn} />
      </div>
      {requestItems.length > 0 && (
        <PersonRequestsCard
          items={requestItems}
          onOpen={() => navigate(`${base}/messages/${farmerId}`)}
        />
      )}
      <PersonConnectionSheets conn={conn} self={{ name: farmer.name, phone: farmer.phone }} />
    </PersonProfileScreen>
  );
}
