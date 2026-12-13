/**
 * The code behind each sidebar door, fetched before the door is opened.
 *
 * Every admin screen is a separate chunk, so a click asked the browser to download and parse
 * that chunk while the page behind it showed a spinner. Walking down the menu with a mouse
 * already announces the destination: hovering or focusing a row starts the same import the
 * route will ask for, and by the time the click lands the chunk is in memory.
 *
 * The specifiers here MUST match the ones in `src/router/index.tsx`. Vite and the bundler key a
 * module by its resolved path, so the second request is a cache hit, never a second download.
 */
const PRELOADS: Record<string, () => Promise<unknown>> = {
  "/admin/dashboard": () => import("@/pages/admin/dashboard/AdminDashboardRoute"),
  "/admin/assistant": () => import("@/pages/assistant/AssistantPage"),
  "/admin/more": () => import("@/web/screens/WebAllModules"),

  "/admin/alerts/reminders": () => import("@/pages/admin/alerts/RemindersOverviewPage"),
  "/admin/reminders": () => import("@/pages/admin/reminders/RemindersPage"),
  "/admin/notifications": () => import("@/web/screens/WebNotificationsScreen"),
  "/admin/activity": () => import("@/web/screens/WebActivityScreen"),

  "/admin/sale": () => import("@/web/screens/WebCheckoutScreen"),
  "/admin/sales": () => import("@/web/screens/WebSalesScreen"),
  "/admin/invoices": () => import("@/web/screens/WebInvoicesScreen"),
  "/admin/sale/carts": () => import("@/pages/employee/sale/CartDraftsPage"),
  "/admin/history": () => import("@/pages/admin/history/AdminHistoryPage"),

  "/admin/customers": () => import("@/web/screens/WebCustomersScreen"),
  "/admin/customers/new": () => import("@/pages/employee/customers/AddCustomerPage"),
  "/admin/customers/outstanding": () => import("@/pages/admin/customers/OutstandingCreditPage"),
  "/admin/customers/credit-requests": () => import("@/web/screens/WebCreditRequestsScreen"),
  "/admin/customers/payments": () => import("@/pages/admin/customers/CustomerPaymentsPage"),
  "/admin/customers/reminders": () => import("@/pages/admin/customers/PaymentRemindersPage"),

  "/admin/messages": () => import("@/web/screens/WebMessagesScreen"),
  "/admin/companies": () => import("@/pages/admin/companies/CompaniesListPage"),

  // The laptop entry form and the supplier desk are the web branch of their addresses; the phone
  // pages are only mounted below 1024px, so preloading the phone chunk would warm the wrong file.
  "/admin/purchases/new": () => import("@/web/screens/WebPurchaseEntryScreen"),
  "/admin/history/purchases": () => import("@/web/screens/WebPurchasesScreen"),
  "/admin/purchases/payables": () => import("@/web/screens/WebSuppliersScreen"),
  "/admin/purchases/payments": () => import("@/web/screens/WebSupplierPaymentsScreen"),

  "/admin/products": () => import("@/web/screens/WebStockScreen"),
  "/admin/inventory/new": () => import("@/pages/admin/inventory/AddProductPage"),
  "/admin/inventory/stockvalues": () => import("@/pages/admin/inventory/StockManagementPage"),
  "/admin/inventory/movements": () => import("@/pages/admin/inventory/StockMovementHistoryPage"),
  "/admin/inventory/reorder": () => import("@/pages/admin/inventory/ReorderSuggestionsPage"),
  "/admin/inventory/barcodes": () => import("@/pages/admin/inventory/BarcodeGeneratePage"),
  "/admin/alerts/inventory": () => import("@/pages/admin/alerts/InventoryAlertsPage"),
  "/admin/alerts/expiry": () => import("@/pages/admin/alerts/ExpiryAlertsPage"),
  "/admin/inventory/categories": () => import("@/pages/admin/inventory/CategoriesPage"),
  "/admin/inventory/units": () => import("@/pages/admin/inventory/UnitsPage"),

  "/admin/payments": () => import("@/web/screens/WebPaymentsScreen"),
  "/admin/payments/daily-cash": () => import("@/pages/admin/payments/CashPositionPage"),
  "/admin/settings/hub/finance/record": () => import("@/pages/admin/finance/RecordMoneyPage"),
  "/admin/settings/hub/finance": () => import("@/web/screens/WebFinanceScreen"),
  "/admin/settings/overview/customers": () => import("@/pages/admin/settings/CustomerReceivablePage"),
  "/admin/settings/overview/suppliers": () => import("@/web/screens/WebSuppliersScreen"),
  "/admin/reports/profit": () => import("@/pages/admin/reports/AdminProfitReportPage"),

  "/admin/employees": () => import("@/web/screens/WebEmployeesScreen"),
  "/admin/employees/new": () => import("@/pages/admin/employees/AddEmployeePage"),
  "/admin/settings/roles": () => import("@/pages/admin/settings/RolesAccessPage"),
  "/admin/settings/hub/people/activity": () => import("@/pages/admin/people/AdminEmployeeActivityPage"),

  "/admin/reports": () => import("@/web/screens/WebReportsScreen"),
  "/admin/reports/directory": () => import("@/pages/admin/reports/AdminReportsHubPage"),

  "/admin/settings": () => import("@/pages/admin/settings/AdminSettingsPage"),
  "/admin/settings/business": () => import("@/pages/admin/settings/BusinessProfilePage"),
  "/admin/settings/hub/branches": () => import("@/pages/admin/settings/AdminBranchesSectionPage"),
  "/admin/settings/preferences": () => import("@/pages/admin/settings/PreferencesPage"),
  "/admin/guide": () => import("@/pages/shared/AppGuidePage"),
};

/** Starts the import for one destination. A miss, or an offline load, does nothing. */
export function preloadWebRoute(path: string): void {
  const load = PRELOADS[path];
  if (!load) return;
  void load().catch(() => {});
}
