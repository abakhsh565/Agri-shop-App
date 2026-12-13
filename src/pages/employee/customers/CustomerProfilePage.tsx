import { useState, useEffect } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import StatusBar from "@/components/ui/StatusBar";
import Photo from "@/components/ui/Photo";
import ListCard from "@/components/ui/ListCard";
import ListRow from "@/components/ui/ListRow";
import NavHeader from "@/components/ui/NavHeader";
import MissingRecord from "@/components/ui/MissingRecord";
import OverflowMenu from "@/components/ui/OverflowMenu";
import ImageUpload from "@/components/ui/ImageUpload";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useCustomersStore } from "@/stores/customersStore";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { useSalesStore } from "@/stores/salesStore";
import { fetchCustomerPayments, rpcArchiveCustomer } from "@/lib/db";
import DateField from "@/components/ui/DateField";
import type { CustomerPayment } from "@/types";
import { formatCurrency, formatDate, calculateCreditHealth, getCreditHealthStatusColor, formatDateTime } from "@/lib/formatters";
import { whatsappShareUrl } from "@/lib/appInvite";
import { useThemeStore } from "@/stores/themeStore";
import { useT } from "@/lib/i18n";
import { useShellBase } from "@/lib/useShellBase";
import { History, Wallet, Bell, Pencil, Trash2, Receipt, Plus, Package, Clock, Phone, MessageCircle, MessageSquare, MapPin, Sprout, CalendarDays, Smartphone, CalendarClock, ArrowRight, ShoppingBag } from "lucide-react";
import { getRecommendationsForCustomer, KNOWN_CROPS, type CustomerCropRecord, type RecommendationReason } from "@/lib/recommendationEngine";
import { loadReminderConfigs, saveReminderConfig as saveReminderConfigToDb, loadCustomerCrops, loadCustomerCropRows, saveCustomerCrops as saveCustomerCropsToDb, loadBusinessSettings, calculatePaymentStatus, getPaymentStatusLabel, getPaymentStatusColor, isDuplicateReminder } from "@/lib/reminderEngine";
import RecommendationReasonLine from "@/components/recommendations/RecommendationReason";
import { useProductsStore } from "@/stores/productsStore";
import { SkeletonList } from "@/components/ui/Skeleton";
import ConfirmDialog from "@/components/ui/ConfirmDialog";
import CreditLimitSheet from "@/components/customers/CreditLimitSheet";
import PersonProfileScreen from "@/components/people/PersonProfileScreen";
import Button from "@/components/ui/Button";
import PersonMoneyCard from "@/components/people/PersonMoneyCard";
import PersonKhata, { buildKhataEntries } from "@/components/people/PersonKhata";
import PersonActivity, { type ActivityItem } from "@/components/people/PersonActivity";
import PersonRequestsCard, { type RequestItem } from "@/components/people/PersonRequestsCard";
import PersonRequestWidgets from "@/components/people/PersonRequestWidgets";
import ContactPickButton from "@/components/ui/ContactPickButton";
import { digitsOnlyPhone, phoneFieldProps } from "@/lib/phoneInput";
import PersonTransactions from "@/components/people/PersonTransactions";
import { useFarmerMessagesStore } from "@/stores/farmerMessagesStore";
import {
  PersonConnectionSheets,
  usePersonConnection,
} from "@/components/people/PersonConnection";
import SegmentedTabs from "@/components/ui/SegmentedTabs";
import { Link2 } from "lucide-react";
import { hasPermission } from "@/lib/tenantContext";
import type { LocalCreditRequest } from "@/lib/localGroupRegistry";
import ReminderConfigSheet from "@/components/ui/ReminderConfigSheet";
import ScheduleVisitSheet, { type CustomerVisitDraft } from "@/components/customers/ScheduleVisitSheet";
import { usePaymentReminderBook } from "@/lib/paymentReminders";
import { useShopStore } from "@/stores/shopStore";
import Sheet from "@/components/ui/Sheet";
import type { ReminderConfig, BusinessSettings, CropConfig, Customer } from "@/types";

function initBgColor(name: string | null | undefined) {
  const colors = ["#ec1e79","#84cc16","#3b82f6","#8b5cf6","#f59e0b","#06b6d4"];
  let hash = 0;
  if (!name) return colors[0];
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) & 0xffff;
  return colors[hash % colors.length];
}

export default function CustomerProfilePage({
  customerId: explicitId,
  previewCustomer,
}: {
  customerId?: string;
  /** A connected record read from another branch: shown, never merged into the branch list. */
  previewCustomer?: Customer;
} = {}) {
  const params = useParams();
  const customerId = explicitId ?? params.customerId;
  const navigate = useNavigate();
  const location = useLocation();
  const base = useShellBase();
  const t = useT();
  const { language } = useThemeStore();
  const isUrdu = language === "ur";
  const customer =
    useCustomersStore((s) => s.customers.find((c) => c.id === customerId)) ?? previewCustomer;
  const allCustomers = useCustomersStore((s) => s.customers);
  const updateCustomerImage = useCustomersStore((s) => s.updateCustomerImage);
  // Whether this customer is also a farmer app profile. Connected, the screen shows both halves;
  // disconnected, it shows only the customer, because that is what this record is.
  const conn = usePersonConnection({ mode: "customer", customerId });

  // Disconnecting leaves this record as the customer alone — so the screen steps back to the
  // farmer's short page, the one that asks the question, instead of sitting on a record that no
  // longer shows the other half.
  useEffect(() => {
    const onChanged = (event: Event) => {
      const farmerId = (event as CustomEvent<{ farmerId: string | null }>).detail?.farmerId;
      if (farmerId) navigate(`${base}/messages/${farmerId}/profile`);
    };
    window.addEventListener("person-connection-changed", onChanged);
    return () => window.removeEventListener("person-connection-changed", onChanged);
  }, [base, navigate]);
  const farmerHalf = conn.farmer;
  const [tab, setTab] = useState<"overview" | "khata" | "activity">("overview");
  /** On a laptop the picture is the same full-width upload row Add Product uses. */
  const isLaptop = useMediaQuery("(min-width: 1024px)");

  useEffect(() => {
    async function loadBiz() {
      try {
        const s = await loadBusinessSettings();
        setBusinessSettings(s);
      } catch {}
    }
    loadBiz();
  }, []);
  const { addToast } = useUIStore();
  const { user } = useAuthStore();
  // What this person may actually do, read from the grants the owner set — not from which
  // shell they happen to be in. The database enforces the same codes either way.
  const canEditCustomers = hasPermission("customers.edit");
  const canSetCreditLimit = hasPermission("customers.credit_limit");
  const canRecordPayments = hasPermission("customers.payments");
  const canCreateSale = hasPermission("sales.create");
  const canArchiveCustomers = hasPermission("customers.delete");

  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editImageUrl, setEditImageUrl] = useState<string | null>(null);
  const [editCrops, setEditCrops] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [showDelete, setShowDelete] = useState(false);
  const [payments, setPayments] = useState<CustomerPayment[]>([]);
  const sales = useSalesStore((s) => s.sales);
  const customersReady = useCustomersStore((s) => s.ready);
  // The owner's diary holds the reminders written about this customer (0257). The same rows are
  // read on the reminder history screen and in the payment book; this count is the door's badge,
  // not a second list.
  const reminderBook = usePaymentReminderBook();
  const openCustomerReminders = (reminderBook.rows ?? []).filter(
    (r) => r.kind === "customer" && r.customerId === customerId && r.status === "upcoming",
  ).length;
  const [deleting, setDeleting] = useState(false);
  const [showReminderConfig, setShowReminderConfig] = useState(false);
  const [editingConfig, setEditingConfig] = useState<ReminderConfig | null>(null);
  const [reminderConfigs, setReminderConfigs] = useState<ReminderConfig[]>([]);
  const [showEditDueDate, setShowEditDueDate] = useState(false);
  const [editDueDate, setEditDueDate] = useState("");
  const visitDraft = (location.state as { visitDraft?: CustomerVisitDraft } | null)?.visitDraft ?? null;
  const [showScheduleVisit, setShowScheduleVisit] = useState(Boolean(visitDraft));
  const [customerCrops, setCustomerCrops] = useState<string[]>([]);
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings>({ crops: [] });
  // One sheet, two jobs: `set` writes the limit, `request` asks the owner for one (0251).
  const [limitMode, setLimitMode] = useState<null | "set" | "request">(null);
  const [savingLimit, setSavingLimit] = useState(false);
  const setCreditLimit = useCustomersStore((s) => s.setCreditLimit);
  const requestCreditLimitIncrease = useCustomersStore((s) => s.requestCreditLimitIncrease);
  // A request that is already waiting is a fact this card has to show. Without it the screen
  // looks identical before and after asking — the employee cannot tell whether the request went
  // anywhere, and the owner, opening the same card, cannot see that a decision is waiting on them.
  const [pendingLimitRequest, setPendingLimitRequest] = useState<LocalCreditRequest | null>(null);
  // The farmer's own asks live on the conversation; this screen reads them from the same thread.
  // These four hooks are declared before the early return below: a hook after `if (!customer)`
  // would change the hook order the first time the row arrives from the store.
  const thread = useFarmerMessagesStore((s) => s.thread);
  const loadThread = useFarmerMessagesStore((s) => s.loadThread);
  const subscribeShop = useFarmerMessagesStore((s) => s.subscribeShop);
  const activeShopId = useShopStore((s) => s.activeShopId);

  /**
   * Read back whether this customer has a request waiting. The row is the answer, not the local
   * state: a request that was just sent has to appear here in the same breath, or the card keeps
   * offering "Request limit" and the employee files the same request twice.
   */
  const loadPendingLimitRequest = async () => {
    if (!customerId) return;
    try {
      // Imported on demand, the way the store does it: this module is otherwise only needed by
      // the alerts screens, and the customer card should not pull it into every page's chunk.
      const { getCreditRequestsDB } = await import("@/lib/localGroupRegistry");
      const rows = await getCreditRequestsDB();
      setPendingLimitRequest(
        rows.find((r) => r.customerId === customerId && r.status === "pending") ?? null,
      );
    } catch {
      // Unreadable: leave the card as it is rather than claiming the request went nowhere.
    }
  };

  useEffect(() => {
    void loadPendingLimitRequest();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the customer, not the closure
  }, [customerId]);

  useEffect(() => {
    if (!customerId) return;
    async function loadData() {
      try {
        // Crops and reminder configs are independent reads for the same customer; they go out
        // together instead of one after the other. Same two answers, one wait.
        const [crops, configs] = await Promise.all([
          loadCustomerCrops(customerId!),
          loadReminderConfigs(customerId!),
        ]);
        setCustomerCrops(crops);
        setReminderConfigs(configs);
      } catch {}
    }
    loadData();
  }, [customerId]);

  async function saveReminderConfig(cfg: ReminderConfig) {
    try {
      // Duplicate check
      if (isDuplicateReminder(cfg, reminderConfigs)) {
        addToast(t("reminder.duplicateExists"), "error");
        return;
      }
      await saveReminderConfigToDb(customerId!, cfg);
      const configs = await loadReminderConfigs(customerId!);
      setReminderConfigs(configs);
      setShowReminderConfig(false);
      addToast(t("customerProfile.reminderSaved"), "success");
    } catch { addToast(t("customerProfile.reminderSaveFailed"), "error"); }
  }

  async function handleDeleteReminder(configId: string) {
    try {
      const { deleteReminderConfig } = await import("@/lib/reminderEngine");
      await deleteReminderConfig(configId);
      const configs = await loadReminderConfigs(customerId!);
      setReminderConfigs(configs);
      addToast(t("customerProfile.reminderDeleted"), "success");
    } catch { addToast(t("customerProfile.reminderDeleteFailed"), "error"); }
  }

  async function handleSaveCreditLimit(value: number, reason: string) {
    if (!customer || savingLimit) return;
    setSavingLimit(true);
    try {
      if (canSetCreditLimit) {
        // One write path for this column: the permission-checked, audited RPC. The customer
        // edit form used to write it straight to the table, which is how a limit could move
        // with nothing in the audit trail and no cache refresh behind it.
        const applied = await setCreditLimit(customer.id, value);
        addToast(t("sale.creditLimitSet", { amount: formatCurrency(applied) }), "success");
      } else {
        // Without the lending permission the number is a proposal: the owner approves it,
        // and may approve a different amount than the one asked for.
        await requestCreditLimitIncrease({
          customerId: customer.id,
          customerName: customer.name,
          currentLimit: customer.creditLimit,
          requestedLimit: value,
          requestedBy: user?.name || user?.id || "",
          reason,
        });
        addToast(t("creditLimit.requestSent"), "success");
        // The card must now say a decision is waiting, and stop offering to file another.
        await loadPendingLimitRequest();
      }
      setLimitMode(null);
    } catch (e) {
      addToast(
        e instanceof Error ? e.message : canSetCreditLimit ? t("sale.creditLimitFailed") : t("creditLimit.requestFailed"),
        "error",
      );
    } finally {
      setSavingLimit(false);
    }
  }

  async function handleSaveDueDate() {
    // Reject past dates on frontend
    if (editDueDate) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (new Date(editDueDate) < today) {
        addToast(t("customerProfile.dueDatePastError"), "error");
        return;
      }
    }
    try {
      const { updateDueDate } = useCustomersStore.getState();
      await updateDueDate(customerId!, editDueDate || null);
      setShowEditDueDate(false);
      addToast(editDueDate ? t("customerProfile.dueDateUpdated") : t("customerProfile.dueDateRemoved"), "success");
    } catch { addToast(t("customerProfile.dueDateUpdateFailed"), "error"); }
  }

  function startEdit() {
    if (!customer) return;
    setEditName(customer.name);
    setEditPhone(customer.phone);
    setEditAddress(customer.address ?? "");
    setEditImageUrl(customer.imageUrl ?? null);
    setEditCrops([...customerCrops]);
    setEditing(true);
  }

  async function saveEdit() {
    if (!customerId || !customer) return;
    if (!editName.trim()) { addToast(t("customerProfile.nameRequired"), "error"); return; }
    if (!editPhone.trim()) { addToast(t("customerProfile.phoneRequired"), "error"); return; }
    const allCustomers = useCustomersStore.getState().customers;
    const duplicate = allCustomers.find((c) => c.phone === editPhone.trim() && c.id !== customerId && !c.isArchived);
    if (duplicate) {
      addToast(t("customerProfile.phoneAlreadyRegistered") + "\"" + duplicate.name + "\"", "error");
      return;
    }
    setSaving(true);
    try {
      const { supabase } = await import("@/lib/supabase");
      // Note what this does NOT do: write the credit limit. The column has one owner — the
      // `Set limit` / `Request limit` action on this customer's card, through the audited
      // RPC or the owner-approval request — so a form save can never move it silently.
      const { error } = await supabase
        .from("customers")
        .update({
          name: editName.trim(),
          phone: editPhone.trim(),
          address: editAddress.trim() || null,
        })
        .eq("id", customerId);
      if (error) throw new Error(error.message);
      if (editImageUrl !== (customer.imageUrl ?? null)) {
        await updateCustomerImage(customerId, editImageUrl);
      }
      await saveCustomerCropsToDb(customerId, editCrops);
      setCustomerCrops([...editCrops]);
      await useCustomersStore.getState().load();
      setEditing(false);
      addToast(t("customerProfile.customerUpdated"), "success");
    } catch (err) {
      addToast(err instanceof Error ? err.message : t("customerProfile.couldNotUpdate"), "error");
    } finally {
      setSaving(false);
    }
  }

  /**
   * Message this person. One tap, straight into a conversation — never an "add this farmer" form.
   *
   * The chat screen decides what can happen: a number the Farmer App knows becomes the real thread,
   * and a number it does not know still opens the composer, where the attempt is shown as not
   * delivered. A customer record never depends on the farmer directory to be messageable.
   */
  function openChat() {
    if (!customerId) return;
    navigate(`${base}/customers/${customerId}/chat`);
  }

  async function handleDelete() {
    if (!customerId) return;
    setDeleting(true);
    try {
      await rpcArchiveCustomer(customerId);
      // Remove from local store + invalidate cache immediately
      // (load() may fail with 401 if session expired, but archive succeeded)
      const store = useCustomersStore.getState();
      const remaining = store.customers.filter((c) => c.id !== customerId);
      useCustomersStore.setState({ customers: remaining });
      // Also update cache to prevent stale data from reappearing on navigation
      try {
        const { setCachedData } = await import("@/lib/localCache");
        setCachedData("customers", remaining);
      } catch { /* cache update non-critical */ }
      addToast(t("customerProfile.customerDeleted"), "success");
      navigate(base + "/customers", { replace: true });
    } catch (err) {
      addToast(err instanceof Error ? err.message : t("customerProfile.couldNotDelete"), "error");
    } finally {
      setDeleting(false);
      setShowDelete(false);
    }
  }

  useEffect(() => {
    if (!customerId) return;
    let active = true;
    fetchCustomerPayments(customerId).then((rows) => { if (active) setPayments(rows); }).catch(() => {});
    return () => { active = false; };
  }, [customerId]);

  const linkedFarmerId = conn.other?.id ?? null;

  useEffect(() => {
    if (linkedFarmerId) void loadThread(linkedFarmerId, { markRead: false });
  }, [linkedFarmerId, loadThread]);

  /*
   * The request widgets are live, not a snapshot taken when the screen opened. A request or visit
   * the farmer adds/changes on his phone arrives on the shop channel; the poll is the fallback for
   * a socket that could not be opened. Both read the same thread, so they cannot disagree.
   */
  useEffect(() => {
    if (!activeShopId || !linkedFarmerId) return;
    let stop: (() => Promise<void>) | null = null;
    void subscribeShop(activeShopId, () => {
      void loadThread(linkedFarmerId, { markRead: false }).catch(() => undefined);
    }).then((close) => {
      stop = close;
    });
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void loadThread(linkedFarmerId, { markRead: false }).catch(() => undefined);
      }
    }, 20000);
    return () => {
      window.clearInterval(poll);
      void stop?.();
    };
  }, [activeShopId, linkedFarmerId, loadThread, subscribeShop]);

  if (!customer) {
    return customersReady
      ? <MissingRecord title={t("customerProfile.title")} backTo={`${base}/customers`} />
      : <SkeletonList rows={4} />;
  }

  const initBg = initBgColor(customer.name);
  const usagePct = customer.creditLimit > 0
    ? Math.min(100, Math.round((customer.outstandingBalance / customer.creditLimit) * 100))
    : 0;

  const lastPaymentAt = payments.length > 0 ? payments[0].createdAt : null;
  const customerSales = sales.filter((s) => s.customerId === customerId);
  const salesCount = customerSales.length;
  // `customer.totalPaid` is the whole of what this person has paid: money taken at the
  // counter on a sale is part of it since migration 0155, so adding the value of every
  // "full" sale on top of it — which this did to compensate for the column being short —
  // would count those sales twice.
  const hasCreditActivity = customerSales.some((s) => s.paymentType !== "full");
  const creditHealth = calculateCreditHealth(customer, salesCount, lastPaymentAt, customer.totalPaid, hasCreditActivity);
  // How far past their limit this customer sits right now, if at all.
  const overLimitBy = customer.creditLimit > 0 ? Math.max(0, customer.outstandingBalance - customer.creditLimit) : 0;

  // Risk pill
  const paymentStatus = calculatePaymentStatus(customer, new Date());
  const riskDot = getPaymentStatusColor(paymentStatus).color;
  const riskBg = getPaymentStatusColor(paymentStatus).bg;
  const riskTextColor = getPaymentStatusColor(paymentStatus).color;
  const riskLabel = getPaymentStatusLabel(paymentStatus, t);

  // Credit bar color
  const utilColor = usagePct >= 80 ? "#ef4444" : usagePct >= 50 ? "#f59e0b" : "#639922";

  // The farmer app half, when the two records are one: his open work is a decision waiting on
  // the shop, so it sits with the money rather than being read out of the conversation.
  const requestItems: RequestItem[] = [];
  if (farmerHalf) {
    if ((farmerHalf.open_asks ?? 0) > 0) {
      requestItems.push({
        id: "credit",
        icon: Wallet,
        label: t("messages.creditRequest"),
        text: t("requests.count", { count: String(farmerHalf.open_asks) }),
        meta: t("requests.fromFarmerApp"),
        open: true,
      });
    }
    if ((farmerHalf.open_visits ?? 0) > 0) {
      requestItems.push({
        id: "visit",
        icon: CalendarClock,
        label: t("messages.visitRequest"),
        text: t("requests.count", { count: String(farmerHalf.open_visits) }),
        meta: t("requests.fromFarmerApp"),
        open: true,
      });
    }
  }
  const khataEntries = buildKhataEntries(customerSales, payments, t);

  /*
   * The second pane is the FARMER APP SIDE of this person, not the money again: every credit ask
   * and every visit he sent, with where it stands. Khata already owns purchases and payments, so
   * repeating them here made two tabs say one thing.
   */
  const threadRequests = thread && farmerHalf && thread.farmer.id === farmerHalf.id ? thread.requests : [];
  const threadVisits = thread && farmerHalf && thread.farmer.id === farmerHalf.id ? thread.visits : [];
  const activityItems: ActivityItem[] = [
    ...threadRequests.map((row) => ({
      id: `c-${row.id}`,
      icon: Wallet,
      title: t("messages.creditRequest"),
      meta: `${t(`requests.status.${row.status}`)} · ${formatDate(row.created_at)}`,
      // The ask is the farmer's own action, so the record names him rather than leaving the
      // line to be read as something the shop did.
      actor: customer.name,
      amount: row.requested_amount ? formatCurrency(row.requested_amount) : undefined,
    })),
    ...threadVisits.map((row) => ({
      id: `v-${row.id}`,
      icon: CalendarClock,
      title: t("messages.visitRequest"),
      meta: `${t(`requests.status.${row.status}`)} · ${row.purpose || formatDate(row.created_at)}`,
      // A scheduled visit is the officer's action; before that it is still the farmer's ask.
      actor: row.assigned_name ?? customer.name,
    })),
  ].sort((a, b) => b.meta.localeCompare(a.meta));



  return (
    <div
      className="flex flex-col w-full min-h-full lg:mx-auto lg:max-w-[960px]"
      style={{ background: "var(--background)", direction: isUrdu ? "rtl" : "ltr" }}
    >
      <PersonProfileScreen
        historyBack
        right={
          <OverflowMenu
            testId="customer-actions"
            title={t("customerProfile.title")}
            label={t("common.more")}
            groups={[
              {
                id: "money",
                actions: [
                  ...(canCreateSale
                    ? [{
                        icon: ShoppingBag,
                        label: t("customerProfile.newSale"),
                        onClick: () => navigate(`${base}/sale?customerId=${customerId}`),
                        testId: "customer-action-new-sale",
                      }]
                    : []),
                  ...(canRecordPayments
                    ? [{
                        icon: Receipt,
                        label: t("customerProfile.recordPayment"),
                        onClick: () => navigate(base + "/customers/" + customerId + "/record-payment"),
                        testId: "customer-action-record-payment",
                      }]
                    : []),
                ],
              },
              {
                id: "history",
                actions: [
                  {
                    icon: History,
                    label: t("customerProfile.purchaseHistory"),
                    onClick: () => navigate(base + "/customers/" + customerId + "/purchases"),
                    testId: "customer-action-purchases",
                  },
                  {
                    icon: Wallet,
                    label: t("customerProfile.paymentHistory"),
                    onClick: () => navigate(base + "/customers/" + customerId + "/payments"),
                    testId: "customer-action-payments",
                  },
                  {
                    icon: Bell,
                    label: t("customerProfile.reminderHistory"),
                    onClick: () => navigate(base + "/customers/" + customerId + "/reminders"),
                    testId: "customer-action-reminders",
                  },
                ],
              },
              {
                id: "relationship",
                actions: [
                  {
                    icon: CalendarClock,
                    label: t("customerProfile.scheduleVisit"),
                    onClick: () => setShowScheduleVisit(true),
                    testId: "customer-action-schedule-visit",
                  },
                  ...(canEditCustomers
                    ? [{
                        icon: Pencil,
                        label: t("customerProfile.editCustomer"),
                        onClick: startEdit,
                        testId: "customer-action-edit",
                      }]
                    : []),
                ],
              },
              ...(canArchiveCustomers
                ? [{
                    id: "danger",
                    actions: [{
                      icon: Trash2,
                      label: t("customerProfile.deleteCustomer"),
                      destructive: true,
                      onClick: () => setShowDelete(true),
                      testId: "customer-action-delete",
                    }],
                  }]
                : []),
            ]}
          />
        }
        hero={{
          name: customer.name,
          phone: customer.phone,
          secondary: customer.address ?? null,
          tags: customerCrops,
          imageUrl: customer.imageUrl,
          accent: initBg,
          // The pill states the one fact this page is about: whether the two records of this
          // person are one. The credit state lives on the money card, next to the amount.
          // Only a real connection is worth a badge. A customer with no Farmer App conversation
          // is complete as they are; "Not connected" read as a missing step that does not exist.
          badge: conn.connected
            ? {
                label: t("link.connected"),
                bg: "var(--brand-light)",
                fg: "var(--brand-dark)",
                dot: "var(--brand-dark)",
              }
            : undefined,
          note:
            conn.connected && farmerHalf?.since
              ? t("connect.linkedNote", { date: formatDate(farmerHalf.since) })
              : undefined,
          // The card itself is not a door: the Message action below is, and it is the only one, so a
          // tap on the name or the avatar never moves the owner off the person he is reading about.
        }}
        quick={[
          {
            icon: MessageSquare,
            label: t("messages.profileMessage"),
            onClick: () => void openChat(),
            testId: "customer-message",
          },
          {
            icon: Phone,
            label: t("messages.profileCall"),
            onClick: () => {
              window.location.href = `tel:${customer.phone}`;
            },
            testId: "customer-call",
          },
          {
            icon: MessageCircle,
            label: t("messages.profileWhatsapp"),
            onClick: () => window.open(whatsappShareUrl(customer.phone, ""), "_blank", "noopener"),
            testId: "customer-whatsapp",
          },
          // Connect appears only when a Farmer App conversation has the same phone number. The
          // rest of the time this is a normal customer record and there is nothing to merge.
          ...(conn.connected || conn.matched
            ? [{
                icon: Link2,
                label: conn.connected ? t("link.manageConnection") : t("connect.short"),
                onClick: conn.connected ? conn.openManage : conn.openConnect,
                testId: "customer-connect",
                emphasis: true,
              }]
            : []),
        ]}
      >
        {canCreateSale && (
          <div className="px-4">
            <Button
              fullWidth
              variant="outline"
              onClick={() => navigate(`${base}/sale?customerId=${customerId}`)}
              testId="customer-new-sale"
            >
              <ShoppingBag size={16} className="me-2" />
              {t("customerProfile.newSale")}
            </Button>
          </div>
        )}

        <div className="px-4">
          <PersonMoneyCard
            outstanding={customer.outstandingBalance}
            statusLabel={riskLabel}
            statusColor={riskTextColor}
            statusBg={riskBg}
            purchases={customer.totalPurchases || customerSales.reduce((a, sale) => a + sale.totalAmount, 0)}
            received={customer.totalPaid || 0}
            canRecord={canRecordPayments}
            onRecord={() => navigate(base + "/customers/" + customerId + "/record-payment")}
          />
        </div>

        {/* The customer's page does not sell the farmer link. A customer is a customer whether or
            not he has a Farmer App account, and the "No Farmer App account" card was a call to
            action the owner did not want here (2026-12-01). The farmer's own page still offers it. */}

        <div className="px-4">
          <SegmentedTabs
            items={[
              // Order is the reading order of the person: who they are, what they asked for, then
              // the money that follows from it. The ledger's own name is Activity here.
              { key: "overview", label: t("tabs.overview") },
              { key: "activity", label: t("tabs.requests") },
              { key: "khata", label: t("tabs.activity") },
            ]}
            value={tab}
            onChange={setTab}
            semantics="tab"
            testId="person-tabs"
          />
        </div>

        {tab === "overview" && (
          <>


        <div className="px-4 flex flex-col gap-4">
        {/* ═══════════════════════════════════════════
            3. CREDIT CARD — Limit, bar, utilization
           ═══════════════════════════════════════════ */}
        <div className="ds-card p-[18px]">
          {/* Credit Limit — horizontal alignment */}
          {/* The limit and the way to change it sit together, because they are one thought:
              the number is on the right, and the action names what it will do to *this*
              customer — "Set limit" when there is none, "Change limit" when there is. */}
          <div className="flex items-center justify-between gap-3">
            <span className="ds-section-label">{t("customerProfile.creditLimit")}</span>
            <div className="flex items-center gap-2">
              <span className="text-18 font-bold tabular-nums tracking-[-0.01em]" style={{ color: "var(--text-primary)" }}>
                {customer.creditLimit > 0 ? formatCurrency(customer.creditLimit) : "\u2014"}
              </span>
              {canSetCreditLimit ? (
                <button
                  onClick={() => setLimitMode("set")}
                  className="text-12 font-semibold px-3 py-1.5 rounded-full"
                  style={{ background: "transparent", color: "var(--brand-dark)" }}
                  data-testid="credit-limit-action"
                >
                  {customer.creditLimit > 0 ? t("customers.changeLimit") : t("customers.setLimit")}
                </button>
              ) : (
                // An employee without the lending permission is not left with a button that
                // can only fail: the same sheet collects a number and files a request. While one
                // is already waiting, the button would only file a second, so it is the waiting
                // line below that is shown instead — one outstanding request per customer.
                !pendingLimitRequest && (
                  <button
                    onClick={() => setLimitMode("request")}
                    className="text-12 font-semibold px-3 py-1.5 rounded-full"
                    style={{ background: "transparent", color: "var(--brand-dark)" }}
                    data-testid="credit-limit-request-action"
                  >
                    {t("creditLimit.requestShort")}
                  </button>
                )
              )}
            </div>
          </div>

          {/*
            A request that is waiting for an answer. Both people who look at this card need it:
            the employee who asked (was it sent?) and the owner who has to decide. In the owner's
            shell the line opens the request itself, where the amount can be changed before it is
            approved (0251) — the customer card alone cannot answer it.
          */}
          {pendingLimitRequest && (() => {
            const line = (
              <>
                <Clock size={14} className="shrink-0 mt-0.5" style={{ color: "var(--text-secondary)" }} />
                <span className="text-11" style={{ color: "var(--text-secondary)" }}>
                  {t("creditLimit.requestPending")}{" "}
                  {t("creditRequest.requestedAmount")}: {formatCurrency(pendingLimitRequest.requestedLimit)}
                </span>
              </>
            );
            const lineClass = "w-full flex items-start gap-2 mt-3 rounded-[var(--radius-tile)] p-2.5 text-start";
            const lineStyle = { background: "var(--surface-2)" };
            // Only the owner's shell has the request screen to open. For anyone else this is a
            // statement, not a control — a disabled button would announce one that does nothing.
            return base === "/admin" ? (
              <button
                type="button"
                onClick={() => navigate(`/admin/alerts/credit-requests/${pendingLimitRequest.id}`)}
                className={lineClass}
                style={lineStyle}
                data-testid="credit-limit-pending"
              >
                {line}
              </button>
            ) : (
              <div className={lineClass} style={lineStyle} data-testid="credit-limit-pending">
                {line}
              </div>
            );
          })()}

          {/* Progress bar */}
          {customer.creditLimit > 0 && (
            <>
              <div className="flex items-end justify-between gap-3 mt-4">
                {/* The balance itself is the money card's headline; here the limit is what this
                    row explains, so it says how much of the LIMIT is used, not the debt again. */}
                <span className="text-11" style={{ color: "var(--text-secondary)" }}>
                  {usagePct}% {t("customerProfile.of")} {formatCurrency(customer.creditLimit)} {t("customerProfile.used")}
                </span>
              </div>
              <div className="h-2 rounded-full mt-2 overflow-hidden" style={{ background: "var(--divider)" }}>
                <div
                  className="h-full rounded-full"
                  style={{ width: usagePct + "%", background: utilColor, transition: "width 400ms var(--ease-out)" }}
                />
              </div>
              {/* A customer can sit past their limit: a limit lowered under an existing debt
                  is allowed (0154), and that is a state the shop has to be able to see. */}
              {overLimitBy > 0 && (
                <p className="text-11 font-semibold mt-1" style={{ color: "var(--error)" }} data-testid="over-limit-line">
                  {t("sale.overLimitBy", { amount: formatCurrency(overLimitBy) })}
                </p>
              )}
            </>
          )}

          {/* Due Date */}
          <div className="mt-4 rounded-[14px] px-3 py-3" style={{ background: "var(--tone-sunken)" }}>
            <div className="flex justify-between items-center">
              <div>
                <p className="ds-section-label">{t("customerProfile.dueDate")}</p>
                <p className="text-14 font-bold mt-0.5" style={{ color: customer.dueDate ? "var(--text-primary)" : "var(--text-secondary)" }}>
                  {customer.dueDate ? new Date(customer.dueDate).toLocaleDateString(isUrdu ? "ur-PK" : "en-PK", { day: "numeric", month: "short", year: "numeric" }) : t("common.notSet")}
                </p>
              </div>
              {/* The due date is written through `update_customer_due_date`, which requires
                  `customers.edit` — so the control follows the same grant instead of being
                  offered to someone the database will refuse.

                  Not `#5A5A55` on the sunken plate either: a hardcoded grey reads as a disabled
                  control, and on the dark theme it is barely there at all. An outline in the
                  theme's own text colour says "available" in both themes. */}
              {canEditCustomers && (
                <button onClick={() => { setEditDueDate(customer.dueDate || ""); setShowEditDueDate(true); }} className="text-12 font-semibold px-3 py-1.5 rounded-full ds-pressable" style={{ background: "transparent", color: "var(--brand-dark)" }}>
                  {customer.dueDate ? t("customerProfile.edit") : t("common.save")}
                </button>
              )}
            </div>
          </div>
          {/* Reminder schedules */}
          <div className="mt-3 pt-3" style={{ borderTop: "1px solid var(--hairline)" }}>
            <div className="flex justify-between items-center mb-2">
              <p className="ds-section-label">{t("customerProfile.reminders")}</p>
              {/* The one action in this card that adds something, so it carries the app's quiet
                  action plate (`--cta`): dark in both themes, never grey-on-grey. */}
              <button onClick={() => { setEditingConfig(null); setShowReminderConfig(true); }} className="text-12 font-semibold px-1 py-1.5 ds-pressable" style={{ background: "transparent", color: "var(--brand-dark)" }}>{t("customerProfile.add")}</button>
            </div>
            {reminderConfigs.length === 0 ? (
              <p className="text-12 py-1" style={{ color: "var(--text-secondary)" }}>{t("common.noRemindersConfigured")}</p>
            ) : (
              <div className="flex flex-col gap-1.5">
                {reminderConfigs.map((cfg: ReminderConfig) => (
                  <div key={cfg.id} className="flex items-center justify-between py-2 px-2 rounded-[var(--radius-tile)]" style={{ background: "rgba(99,153,34,0.05)" }}>
                    <div className="flex-1 min-w-0">
                      <p className="text-12 font-medium" style={{ color: "var(--text-primary)" }}>
                        {cfg.startDays}d {cfg.anchor === "after_credit" ? t("reminder.afterCredit") : cfg.anchor === "after_due" ? t("reminder.afterDueDate") : cfg.anchor === "before_due" ? t("reminder.beforeDueDate") : t("reminder.beforeHarvest")}
                      </p>
                      <p className="text-11" style={{ color: "var(--text-secondary)" }}>
                        {cfg.repeat === "once" ? t("reminder.oneTime") : cfg.repeat === "interval" ? t("reminder.every") + " " + cfg.intervalN + " " + t("reminder.days") : t("reminder.escalating")}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <button onClick={() => { setEditingConfig(cfg); setShowReminderConfig(true); }} className="p-1"><Pencil size={14} color="var(--text-secondary)" /></button>
                      <button onClick={() => handleDeleteReminder(cfg.id)} className="p-1"><Trash2 size={14} color="#D64545" /></button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ═══════════════════════════════════════════
            4. RECOMMENDED PRODUCTS
           ═══════════════════════════════════════════ */}
        {/* Farmer App facts belong to the link: disconnect and they leave with it, leaving the
            customer's own record exactly as it was. */}
        {/* Farmer App: one card that states the link at a glance — a status pill and two facts —
            instead of three list rows that each repeat their own label. */}
        {conn.connected && farmerHalf && (
            <div className="ds-card p-4 flex flex-col gap-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="ds-section-label">{t("link.farmerAppSection")}</span>
                <span
                  className="inline-flex items-center gap-1.5 text-10 font-semibold px-2.5 py-1 rounded-full"
                  style={{ background: "var(--brand-tint)", color: "var(--brand-dark)" }}
                >
                  <span className="size-1.5 rounded-full" style={{ background: "var(--brand-dark)" }} />
                  {farmerHalf.app_ready ? t("messages.profileAppOn") : t("messages.profileAppOff")}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="min-w-0">
                  <p className="text-10" style={{ color: "var(--text-tertiary)" }}>
                    {t("messages.profileWhatsappOptIn")}
                  </p>
                  <p className="text-14 font-semibold mt-1" style={{ color: "var(--text-primary)" }}>
                    {farmerHalf.whatsapp_opted_in ? t("common.yes") : t("common.no")}
                  </p>
                </div>
                <div className="min-w-0">
                  <p className="text-10" style={{ color: "var(--text-tertiary)" }}>
                    {t("messages.profileLastMessage")}
                  </p>
                  <p className="text-14 font-semibold mt-1 truncate" style={{ color: "var(--text-primary)" }}>
                    {farmerHalf.last_message_at
                      ? formatDateTime(farmerHalf.last_message_at)
                      : t("messages.profileNoActivity")}
                  </p>
                </div>
              </div>
            </div>
        )}


        <RecommendedSection customerId={customerId} onAddCrops={startEdit} />

      </div>


          </>
        )}

        {tab === "khata" && (
          <div className="px-4 flex flex-col gap-5">
            {/* The ledger as one chain: every purchase and payment on a single rail, newest first,
                with the full books one tap away. The balance itself stays on the card above — the
                ledger explains it instead of repeating it. */}
            <PersonTransactions entries={khataEntries} limit={khataEntries.length} />
          </div>
        )}

        {tab === "activity" && (
          <div className="px-4">
            {/* One surface per question: what is waiting for an answer, then the record of it.
                The card answers "what do I owe a reply to"; the chain underneath is the history,
                with each ask's state, so the two never list the same ask the same way. */}
            <div className="flex flex-col gap-5">
              <Button
                fullWidth
                variant="outline"
                onClick={() => setShowScheduleVisit(true)}
                testId="customer-requests-schedule-visit"
              >
                <CalendarClock size={16} className="me-2" />
                {t("customerProfile.scheduleVisit")}
              </Button>
              {conn.connected && requestItems.length > 0 && (
                <PersonRequestsCard
                  items={requestItems}
                  onOpen={() => farmerHalf && navigate(`${base}/messages/${farmerHalf.id}`)}
                />
              )}
              {farmerHalf && (
                <PersonRequestWidgets
                  requests={threadRequests}
                  visits={threadVisits}
                  farmerId={farmerHalf.id}
                />
              )}
              <PersonActivity
                items={activityItems}
                title={t("requests.historyTitle")}
                subtitle={t("activity.subtitle")}
              />
            </div>
          </div>
        )}

        <PersonConnectionSheets conn={conn} self={{ name: customer.name, phone: customer.phone }} />
      </PersonProfileScreen>

      {/* ═══════════════════════════════════════════
          MODALS / SHEETS
         ═══════════════════════════════════════════ */}

      {/* The customer is already the subject, so the sheet only asks who, when and why. */}
      <ScheduleVisitSheet
        open={showScheduleVisit}
        customerId={customer.id}
        customerName={customer.name}
        customerPhone={customer.phone}
        connected={conn.connected && Boolean(farmerHalf)}
        canConnect={conn.matched}
        initialDraft={visitDraft}
        onClose={() => {
          setShowScheduleVisit(false);
          if (visitDraft) navigate(location.pathname, { replace: true, state: null });
        }}
        onConnect={() => {
          setShowScheduleVisit(false);
          if (visitDraft) navigate(location.pathname, { replace: true, state: null });
          conn.openConnect();
        }}
        onScheduled={() => {
          if (farmerHalf) void loadThread(farmerHalf.id, { markRead: false });
        }}
      />

      {/* Reminder Config Sheet */}
      {showReminderConfig && (
        <ReminderConfigSheet
          config={editingConfig}
          onSave={saveReminderConfig}
          onClose={() => setShowReminderConfig(false)}
        />
      )}

      {/* Edit Customer — the same sheet anatomy as every other form in the app. */}
      <Sheet open={editing} title={t("common.editCustomer")} onClose={() => setEditing(false)} draggable>
        <div className="px-5 pb-6 flex flex-col gap-4">
            {/* Image on top */}
            <div className={isLaptop ? "" : "flex justify-center"}>
              <ImageUpload
                bucket="customer-images"
                value={editImageUrl}
                onChange={setEditImageUrl}
                shape="circle"
                variant={isLaptop ? "block" : "tile"}
                label={t("common.profilePhoto")}
                title={t("common.profilePhoto")}
              />
            </div>

            <div className="flex flex-col gap-3">
              <div>
                <label className="ds-section-label block mb-1.5" style={{ color: "var(--text-secondary)" }}>{t("addCustomer.name")}</label>
                <input
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full h-12 rounded-[var(--radius-input)] px-4 text-sm outline-none"
                  style={{ background: "var(--field-bg)", color: "var(--text-primary)" }}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-3 mb-1.5">
                  <label className="ds-section-label" style={{ color: "var(--text-secondary)" }}>{t("addCustomer.phone")}</label>
                  <ContactPickButton
                    testId="customer-edit-contact-pick"
                    onPick={(contact) => {
                      if (contact.name) setEditName(contact.name);
                      if (contact.phone) setEditPhone(digitsOnlyPhone(contact.phone));
                    }}
                  />
                </div>
                <input
                  {...phoneFieldProps()}
                  value={editPhone}
                  onChange={(e) => setEditPhone(digitsOnlyPhone(e.target.value))}
                  className="w-full h-12 rounded-[var(--radius-input)] px-4 text-sm outline-none"
                  style={{ background: "var(--field-bg)", color: "var(--text-primary)" }}
                />
              </div>
              <div>
                <label className="ds-section-label block mb-1.5" style={{ color: "var(--text-secondary)" }}>{t("addCustomer.address")}</label>
                <input
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  className="w-full h-12 rounded-[var(--radius-input)] px-4 text-sm outline-none"
                  style={{ background: "var(--field-bg)", color: "var(--text-primary)" }}
                />
              </div>
              <div>
                <label className="ds-section-label block mb-1.5" style={{ color: "var(--text-secondary)" }}>{t("common.crops")}</label>
                <div className="flex flex-wrap gap-2">
                  {(businessSettings.crops.length > 0 ? businessSettings.crops.map(c => c.name) : KNOWN_CROPS).map(cropName => (
                    <button key={cropName} type="button" onClick={() => setEditCrops(prev => prev.includes(cropName) ? prev.filter(c => c !== cropName) : [...prev, cropName])} className="h-9 px-4 rounded-full text-12 font-medium transition-colors" style={{ background: editCrops.includes(cropName) ? "var(--brand)" : "var(--surface-2)", color: editCrops.includes(cropName) ? "#0a0a0a" : "var(--text-secondary)", border: editCrops.includes(cropName) ? "none" : "1px solid var(--divider)" }}>{cropName}</button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex gap-3 mt-1">
              <button
                onClick={() => setEditing(false)}
                className="flex-1 h-11 rounded-full text-sm font-medium"
                style={{ background: "var(--surface-2)", color: "var(--text-secondary)" }}
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={saveEdit}
                disabled={saving}
                className="flex-1 h-11 rounded-full text-sm font-bold"
                style={{ background: "var(--brand)", color: "#0a0a0a", opacity: saving ? 0.6 : 1 }}
              >                  {saving ? t("common.saving") : t("common.save")}
              </button>
            </div>
        </div>
      </Sheet>


      {/* Due date — one field, the shared sheet. */}
      <Sheet
        open={showEditDueDate}
        title={t("common.paymentDueDate")}
        onClose={() => setShowEditDueDate(false)}
      >
        <div className="px-5 pb-6 flex flex-col gap-4">
          <p className="text-13" style={{ color: 'var(--text-secondary)' }}>{t('common.dueDateDescription')}</p>
          <div>
            <label className="ds-section-label block mb-1.5" style={{ color: 'var(--text-secondary)' }}>{t('common.dueDate')}</label>
            <DateField
              value={editDueDate}
              min={new Date().toISOString().split("T")[0]}
              onChange={setEditDueDate}
              testId="customer-due-date"
            />
          </div>
          <div className="flex gap-3 mt-1">
            <button onClick={() => setShowEditDueDate(false)} className="flex-1 h-11 rounded-full text-sm font-medium" style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }}>{t('common.cancel')}</button>
            <button onClick={handleSaveDueDate} className="flex-1 h-11 rounded-full text-sm font-bold" style={{ background: 'var(--brand)', color: '#0a0a0a' }}>{t('common.save')}</button>
          </div>
        </div>
      </Sheet>

      {/* The credit limit: one field, one save, and a plain statement when the new limit
          leaves the customer over it. */}
      <CreditLimitSheet
        open={limitMode !== null}
        currentLimit={customer.creditLimit}
        outstanding={customer.outstandingBalance}
        saving={savingLimit}
        mode={limitMode ?? "set"}
        onClose={() => setLimitMode(null)}
        onSave={handleSaveCreditLimit}
      />

      {/* Archive Confirmation */}
      <ConfirmDialog
        open={showDelete}
        title={t("customerProfile.deleteCustomer")}
        message={t("common.archiveCustomerConfirm", { name: customer.name })}
        confirmLabel={deleting ? t("common.saving") : t("customerProfile.deleteCustomer")}
        onConfirm={handleDelete}
        onCancel={() => setShowDelete(false)}
        destructive
        loading={deleting}
      />
    </div>
  );
}

/* ═══════════════════════════════════════════════════════
   RecommendedSection — products this customer's crop needs now,
   ranked by how they actually buy
   ═══════════════════════════════════════════════════════ */
function RecommendedSection({
  customerId,
  onAddCrops,
}: {
  customerId: string | undefined;
  /** Opens the crop editor: without crops the engine has nothing to reason from. */
  onAddCrops?: () => void;
}) {
  if (!customerId) return null;
  const t = useT();
  const customers = useCustomersStore((s) => s.customers);
  const products = useProductsStore((s) => s.products);
  const productsReady = useProductsStore((s) => s.ready);
  const sales = useSalesStore((s) => s.sales);
  // The whole crop row, not just its name: acreage and the planting date are what tell the
  // engine how big the farm is and what stage the crop is at. They are usually absent — the
  // crop form only asks for the name — and absent never becomes a guess.
  const [crops, setCrops] = useState<CustomerCropRecord[]>([]);

  useEffect(() => {
    if (!productsReady) useProductsStore.getState().load();
    loadCustomerCropRows(customerId).then(setCrops);
  }, [productsReady, customerId]);

  const customer = customers.find((c) => c.id === customerId);
  if (!customer || !productsReady || products.length === 0) return null;

  const recs = getRecommendationsForCustomer(customer, {
    customers,
    sales,
    products,
    customerCrops: { [customerId]: crops },
  });

  /*
   * What the owner can sell this customer is a question the app already answers — the engine has
   * their crops, their history and the season. Rendering nothing when the answer was "not yet"
   * made it look as if the app did not know, so the section now says which of the two it is: no
   * crops recorded (and where to add them), or nothing in season for those crops today.
   */
  const sectionTitle = t("products.recommendedFor", { name: customer.name.split(" ")[0] });

  if (crops.length === 0) {
    return (
      <ListCard section={sectionTitle}>
        <ListRow
          onClick={onAddCrops}
          testId="recommendations-need-crops"
          title={t("customerProfile.cropsUnknownTitle")}
          description={t("customerProfile.cropsUnknownBody")}
        />
      </ListCard>
    );
  }

  if (recs.length === 0) {
    return (
      <ListCard section={sectionTitle}>
        {/* One line. The second line explained what would happen next, which is the app's job,
            not the reader's (owner, 2026-11-17). */}
        <ListRow
          testId="recommendations-none-in-season"
          title={t("customerProfile.nothingInSeasonTitle")}
        />
      </ListCard>
    );
  }

  return (
    <ListCard section={t("products.recommendedFor", { name: customer.name.split(" ")[0] })}>
        {recs.map((rec) => (
          <ListRow
            key={rec.subject.id}
            /* The same picture the product carries on its own page and in the product list — the
               uploaded photo when there is one, and the plain tile only when there is not. */
            tile={
              <Photo
                src={rec.subject.imageUrl}
                alt={rec.subject.name}
                className="size-10 rounded-[var(--radius-tile)] object-cover shrink-0"
                style={{ background: "var(--surface-2)" }}
                fallback={
                  <div
                    className="size-10 rounded-[var(--radius-tile)] flex items-center justify-center shrink-0"
                    style={{ background: "var(--brand-light)" }}
                  >
                    <Package size={16} style={{ color: "var(--brand-dark)" }} />
                  </div>
                }
              />
            }
            trailing={
            <button
              className="size-8 rounded-full flex items-center justify-center shrink-0"
              style={{ background: "#E8F5E0" }}
              onClick={() => {
                const phone = (customer.phone || '').replace(/[^0-9+]/g, '');
                const waPhone = phone.startsWith('+') ? phone.slice(1) : phone.startsWith('0') ? '92' + phone.slice(1) : phone;
                const firstName = customer.name.split(' ')[0];
                let msg = '';
                if (rec.tag === 'missing_from_basket') {
                  msg = t('whatsapp.orderReminder', { name: firstName, product: rec.subject.name, crop: rec.crop });
                } else if (rec.tag === 'due_again') {
                  msg = t('whatsapp.restockReminder', { name: firstName, product: rec.subject.name, crop: rec.crop });
                } else {
                  msg = t('whatsapp.inSeasonReminder', { name: firstName, product: rec.subject.name, crop: rec.crop });
                }
                window.open('https://wa.me/' + waPhone + '?text=' + encodeURIComponent(msg), '_blank');
              }}
            >
              <Bell size={16} color="#3B6D11" />
            </button>
            }
          >
            <div className="min-w-0">
              <p className="text-14 font-medium" style={{ color: "var(--text-primary)" }}>
                {rec.subject.name}
              </p>
              <RecommendationReasonLine reason={rec.reasons[0]} />
            </div>
          </ListRow>
        ))}
    </ListCard>
  );
}
