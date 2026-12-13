import {
  Activity,
  AlertTriangle,
  Banknote,
  Barcode,
  BarChart3,
  Bell,
  BellRing,
  Boxes,
  Building2,
  CalendarClock,
  ClipboardList,
  CreditCard,
  FileText,
  History,
  LayoutDashboard,
  LayoutGrid,
  LineChart,
  Package,
  PackagePlus,
  Plus,
  Receipt,
  RefreshCw,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
  UserPlus,
  UserRoundCog,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";

export type WebNavItem = { to: string; labelKey: string; icon: LucideIcon };
export type WebNavGroup = { id: string; titleKey: string; items: WebNavItem[] };

/**
 * The web sidebar's catalogue.
 *
 * EVERY DOOR THE APP HAS, not only the four the phone keeps on its bar. The phone hides most of
 * its surface behind Home's module grid; a laptop has room to show it, and an owner who bought
 * the module should not have to guess where it went. Destinations are the routes that exist
 * today and labels are dictionary keys, so the menu cannot drift into dead doors, and the groups
 * an employee may not open are filtered out before they are drawn.
 */
export const WEB_NAV_GROUPS: WebNavGroup[] = [
  {
    id: "home",
    titleKey: "workspace.nav.home",
    items: [
      { to: "/admin/dashboard", labelKey: "workspace.item.dashboard", icon: LayoutDashboard },
      // The assistant is not a destination: it is the panel button on every screen, so a sidebar
      // row to a second chat was one assistant too many.
      { to: "/admin/more", labelKey: "workspace.item.allModules", icon: LayoutGrid },
    ],
  },
  {
    id: "action",
    titleKey: "workspace.nav.action",
    items: [
      { to: "/admin/alerts/reminders", labelKey: "workspace.item.actionCenter", icon: BellRing },
      { to: "/admin/reminders", labelKey: "workspace.item.reminders", icon: CalendarClock },
      { to: "/admin/notifications", labelKey: "workspace.item.notifications", icon: Bell },
      { to: "/admin/activity", labelKey: "workspace.item.activity", icon: Activity },
    ],
  },
  {
    id: "sales",
    titleKey: "workspace.nav.sales",
    items: [
      { to: "/admin/sale", labelKey: "workspace.item.newSale", icon: Plus },
      { to: "/admin/sales", labelKey: "workspace.item.allSales", icon: Receipt },
      { to: "/admin/invoices", labelKey: "workspace.item.invoices", icon: FileText },
      { to: "/admin/sale/carts", labelKey: "workspace.item.saleDrafts", icon: ShoppingBag },
      { to: "/admin/history", labelKey: "workspace.item.history", icon: History },
    ],
  },
  {
    id: "customers",
    titleKey: "workspace.nav.customers",
    items: [
      { to: "/admin/customers", labelKey: "workspace.item.allCustomers", icon: Users },
      { to: "/admin/customers/new", labelKey: "workspace.item.newCustomer", icon: UserPlus },
      { to: "/admin/customers/outstanding", labelKey: "workspace.item.outstanding", icon: Wallet },
      {
        to: "/admin/customers/credit-requests",
        labelKey: "workspace.item.creditRequests",
        icon: ShieldCheck,
      },
      
      { to: "/admin/customers/reminders", labelKey: "workspace.item.reminders", icon: Bell },
    ],
  },
  {
    id: "messages",
    titleKey: "workspace.nav.messages",
    items: [
      { to: "/admin/messages", labelKey: "workspace.item.farmerMessages", icon: Users },
      { to: "/admin/companies", labelKey: "workspace.item.dealers", icon: Building2 },
    ],
  },
  {
    id: "purchases",
    titleKey: "workspace.nav.purchases",
    items: [
      { to: "/admin/purchases/new", labelKey: "workspace.item.recordPurchase", icon: Truck },
      { to: "/admin/history/purchases", labelKey: "workspace.item.purchases", icon: Receipt },
      { to: "/admin/purchases/payables", labelKey: "workspace.item.payables", icon: ClipboardList },

    ],
  },
  {
    id: "inventory",
    titleKey: "workspace.nav.inventory",
    items: [
      { to: "/admin/products", labelKey: "workspace.item.products", icon: Package },
      { to: "/admin/inventory/new", labelKey: "workspace.quick.addProduct", icon: PackagePlus },
      { to: "/admin/inventory/stockvalues", labelKey: "workspace.item.stockValues", icon: Boxes },
      { to: "/admin/inventory/movements", labelKey: "workspace.item.movements", icon: RefreshCw },
      { to: "/admin/inventory/reorder", labelKey: "shopAction.reorder", icon: ClipboardList },
      { to: "/admin/inventory/barcodes", labelKey: "shopAction.barcodes", icon: Barcode },
      { to: "/admin/alerts/inventory", labelKey: "workspace.item.lowStock", icon: AlertTriangle },
      { to: "/admin/alerts/expiry", labelKey: "workspace.item.expiring", icon: CalendarClock },
      { to: "/admin/inventory/categories", labelKey: "workspace.item.categories", icon: BarChart3 },
      { to: "/admin/inventory/units", labelKey: "workspace.item.units", icon: BarChart3 },
    ],
  },
  {
    /**
     * Transactions: money that moved.
     *
     * Kept apart from Sales the way an ERP keeps a bill apart from a payment (ERPNext: Sales
     * Invoice vs Payment Entry). A sale is a bill; a payment is money arriving or leaving, and
     * the same bill can have several. Two modules, two questions — "what did I sell?" and "where
     * did the money go?" — so a row cannot be read as both.
     */
    id: "transactions",
    titleKey: "workspace.nav.transactions",
    items: [
      { to: "/admin/payments", labelKey: "workspace.item.moneyStatement", icon: Wallet },
      { to: "/admin/payments/daily-cash", labelKey: "shopAction.dailyCash", icon: Banknote },
      { to: "/admin/customers/payments", labelKey: "workspace.item.customerPayments", icon: CreditCard },
      { to: "/admin/purchases/payments", labelKey: "workspace.item.supplierPayments", icon: CreditCard },
      {
        to: "/admin/settings/hub/finance/record",
        labelKey: "workspace.item.recordMoney",
        icon: Wallet,
      },
    ],
  },
  {
    id: "finance",
    titleKey: "workspace.nav.finance",
    items: [
      { to: "/admin/settings/hub/finance", labelKey: "workspace.item.financeHub", icon: BarChart3 },
      {
        to: "/admin/settings/overview/customers",
        labelKey: "workspace.item.receivables",
        icon: Wallet,
      },
      {
        to: "/admin/settings/overview/suppliers",
        labelKey: "workspace.item.payables",
        icon: ClipboardList,
      },
      { to: "/admin/reports/profit", labelKey: "workspace.item.profit", icon: LineChart },
    ],
  },
  {
    id: "people",
    titleKey: "workspace.nav.people",
    items: [
      { to: "/admin/employees", labelKey: "workspace.item.employees", icon: Users },
      { to: "/admin/employees/new", labelKey: "workspace.item.invite", icon: UserPlus },
      { to: "/admin/settings/roles", labelKey: "workspace.item.roles", icon: UserRoundCog },
      {
        to: "/admin/settings/hub/people/activity",
        labelKey: "workspace.item.teamActivity",
        icon: Activity,
      },
    ],
  },
  {
    id: "reports",
    titleKey: "workspace.nav.reports",
    items: [
      { to: "/admin/reports", labelKey: "workspace.item.reports", icon: BarChart3 },
      { to: "/admin/reports/directory", labelKey: "workspace.item.reportsHub", icon: FileText },
    ],
  },
  {
    id: "business",
    titleKey: "workspace.nav.business",
    items: [
      { to: "/admin/settings", labelKey: "workspace.item.settings", icon: Settings },
      {
        to: "/admin/settings/business",
        labelKey: "workspace.item.businessProfile",
        icon: Store,
      },
      { to: "/admin/settings/hub/branches", labelKey: "workspace.item.branches", icon: Store },
      { to: "/admin/settings/preferences", labelKey: "workspace.item.preferences", icon: Settings },
      { to: "/admin/guide", labelKey: "workspace.item.guide", icon: FileText },
    ],
  },
];

/** Groups an employee may not open: the owner's money, people, reports and configuration. */
const OWNER_GROUP_IDS = new Set(["transactions", "finance", "people", "reports", "business"]);

export function webNavGroups(isOwner: boolean): WebNavGroup[] {
  return isOwner
    ? WEB_NAV_GROUPS
    : WEB_NAV_GROUPS.filter((group) => !OWNER_GROUP_IDS.has(group.id));
}

/**
 * Which sidebar row lights up for this address.
 *
 * The deepest matching address wins, so `/admin/customers/credit-requests` lights its own row
 * rather than the customers row above it — and a screen with no row of its own keeps the row
 * of the section it belongs to lit, rather than leaving the whole sidebar dark.
 */
export function activeWebPath(path: string, groups: WebNavGroup[]): string | null {
  let best: string | null = null;
  for (const group of groups) {
    for (const item of group.items) {
      if (path === item.to || path.startsWith(`${item.to}/`)) {
        if (!best || item.to.length > best.length) best = item.to;
      }
    }
  }
  return best;
}
