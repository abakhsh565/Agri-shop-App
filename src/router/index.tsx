import { createBrowserRouter, Navigate, useParams } from "react-router-dom";
import React, { Suspense } from "react";
import ProtectedRoute from "@/components/auth/ProtectedRoute";

// Auth
import SplashPage from "@/pages/auth/SplashPage";
import LoginPage from "@/pages/auth/LoginPage";
import InvitationsPage from "@/pages/auth/InvitationsPage";
import OTPVerifyPage from "@/pages/auth/OTPVerifyPage";
import AccountReadyPage from "@/pages/auth/AccountReadyPage";
import PINSetPage from "@/pages/auth/PINSetPage";
import PINLoginPage from "@/pages/auth/PINLoginPage";
import ForgotPINPage from "@/pages/auth/ForgotPINPage";
import NotRegisteredPage from "@/pages/auth/NotRegisteredPage";
import DeactivatedPage from "@/pages/auth/DeactivatedPage";
import UnderReviewPage from "@/pages/auth/UnderReviewPage";
import RejectedPage from "@/pages/auth/RejectedPage";
import PermissionGuard from "@/components/auth/PermissionGuard";
import WebSwitch from "@/web/WebSwitch";
import LocationPickerPage from "@/pages/shared/LocationPickerPage";

// Registration
import RegisterPhonePage from "@/pages/register/RegisterPhonePage";
import RegisterOTPPage from "@/pages/register/RegisterOTPPage";
import RegisterShopDetailsPage from "@/pages/register/RegisterShopDetailsPage";
import RegisterStatusPage from "@/pages/register/RegisterStatusPage";

// Layout
import EmployeeLayout from "@/components/layout/EmployeeLayout";
import AppGuidePage from "@/pages/shared/AppGuidePage";
import GuideDetailPage from "@/pages/shared/GuideDetailPage";
import GuideAreaPage from "@/pages/shared/GuideAreaPage";
import IntroPage from "@/pages/onboarding/IntroPage";
import AdminLayout from "@/components/layout/AdminLayout";

// Admin pages
// The home screen is the first thing an account opens and the one place every session starts
// from, so it ships with the shell instead of waiting for a chunk of its own. A lazy dashboard
// showed the shell and a spinner while its own file loaded — the slowest door in the menu.
import AdminDashboardPage from "@/pages/admin/dashboard/AdminDashboardRoute";
const AdminSalesListPage = React.lazy(() => import("@/pages/admin/sales/AdminSalesListPage"));
// The web area's own screens. Each one is mounted at the same address as the phone page and
// chosen by the window's size, so the guards and redirects around the address never change.
const WebSalesScreen = React.lazy(() => import("@/web/screens/WebSalesScreen"));
const WebCustomersScreen = React.lazy(() => import("@/web/screens/WebCustomersScreen"));
const WebCreditRequestsScreen = React.lazy(() => import("@/web/screens/WebCreditRequestsScreen"));
const WebStockScreen = React.lazy(() => import("@/web/screens/WebStockScreen"));
const WebAllModules = React.lazy(() => import("@/web/screens/WebAllModules"));
const WebMessagesScreen = React.lazy(() => import("@/web/screens/WebMessagesScreen"));
const WebEmployeesScreen = React.lazy(() => import("@/web/screens/WebEmployeesScreen"));
const WebInvoicesScreen = React.lazy(() => import("@/web/screens/WebInvoicesScreen"));
const WebCheckoutScreen = React.lazy(() => import("@/web/screens/WebCheckoutScreen"));
const WebActivityScreen = React.lazy(() => import("@/web/screens/WebActivityScreen"));
const WebNotificationsScreen = React.lazy(() => import("@/web/screens/WebNotificationsScreen"));
const WebSearchScreen = React.lazy(() => import("@/web/screens/WebSearchScreen"));
const WebPurchasesScreen = React.lazy(() => import("@/web/screens/WebPurchasesScreen"));
const WebPayablesScreen = React.lazy(() => import("@/web/screens/WebSuppliersScreen"));
const WebPurchaseEntryScreen = React.lazy(() => import("@/web/screens/WebPurchaseEntryScreen"));
const WebSupplierPaymentsScreen = React.lazy(() => import("@/web/screens/WebSupplierPaymentsScreen"));
const WebReportsScreen = React.lazy(() => import("@/web/screens/WebReportsScreen"));
const WebSectionHubScreen = React.lazy(() => import("@/web/screens/WebSectionHubScreen"));
// Finance's laptop screen: the month's figures and the ledgers' doors, from the same reads the
// phone screen uses. The generic hub had no `:sectionId` on the literal address and rendered
// "That section does not exist" — this screen is what that address was always meant to draw.
const WebFinanceScreen = React.lazy(() => import("@/web/screens/WebFinanceScreen"));
const WebPaymentsScreen = React.lazy(() => import("@/web/screens/WebPaymentsScreen"));
// The Sales section's own screen. It is not `SectionHubPage` because the section has a quick
// action, today's two figures and a search of its own; the rows it does show still come from the
// same catalogue (`lib/settingsHub`), so the menu and the screen cannot disagree.
const AdminSalesSectionPage = React.lazy(() => import("@/pages/admin/sales/AdminSalesSectionPage"));
// Products & Inventory's own screen, for the same reason: a quick action, four counts and a
// search of its own, with the section's rows still read from `lib/settingsHub`.
const AdminInventorySectionPage = React.lazy(() => import("@/pages/admin/inventory/AdminInventorySectionPage"));
const StockManagementPage = React.lazy(() => import("@/pages/admin/inventory/StockManagementPage"));
// One sale record for both shells. It was two pages that drifted apart (one printed cost and
// profit under every line, the other did not; neither showed the sale number), so the screen
// is shared and the numbers it shows follow the signed-in role.
const SaleDetailView = React.lazy(() => import("@/components/sales/SaleDetailView"));

import AdminMessagesPage from "@/pages/admin/messages/AdminMessagesPage";
import FarmerThreadPage from "@/pages/admin/messages/FarmerThreadPage";
import FarmerContactPage from "@/pages/admin/messages/FarmerContactPage";
import VisitOfficerPage from "@/pages/admin/messages/VisitOfficerPage";
import CustomerChatPage from "@/pages/employee/customers/CustomerChatPage";
import BranchDetailPage from "@/pages/admin/more/BranchDetailPage";
const EmployeesListPage = React.lazy(() => import("@/pages/admin/employees/EmployeesListPage"));
const EmployeeDetailPage = React.lazy(() => import("@/pages/admin/employees/EmployeeDetailPage"));
import EmployeeRolePage from "@/pages/admin/employees/EmployeeRolePage";
import EmployeeBranchesPage from "@/pages/admin/employees/EmployeeBranchesPage";
import EmployeePerformancePage from "@/pages/admin/employees/EmployeePerformancePage";
import EmployeeInvitationPage from "@/pages/admin/employees/EmployeeInvitationPage";
import CompaniesListPage from "@/pages/admin/companies/CompaniesListPage";
import AddCompanyPage from "@/pages/admin/companies/AddCompanyPage";
import CompanyDetailPage, { SupplierDetailRedirect } from "@/pages/admin/companies/CompanyDetailPage";
import AdminSettingsPage from "@/pages/admin/settings/AdminSettingsPage";
import SecuritySettingsPage from "@/pages/admin/settings/SecuritySettingsPage";
import AppPermissionsPage from "@/pages/admin/settings/AppPermissionsPage";
import PreferencesPage from "@/pages/admin/settings/PreferencesPage";
import ProfileDetailsPage from "@/pages/admin/settings/ProfileDetailsPage";
import SectionHubPage from "@/pages/admin/settings/SectionHubPage";
import AdminBranchesSectionPage from "@/pages/admin/settings/AdminBranchesSectionPage";
import BusinessProfilePage from "@/pages/admin/settings/BusinessProfilePage";
// The two collection screens the overview's balance cards open. They answer the money question
// the card asks, not the catalogue question the Customers and Suppliers lists answer.
import CustomerReceivablePage from "@/pages/admin/settings/CustomerReceivablePage";
import SupplierPayablePage from "@/pages/admin/settings/SupplierPayablePage";
// The pending and overdue books behind the collection tiles, and one supplier's own payable page.
import SupplierCreditPage from "@/pages/admin/settings/SupplierCreditPage";
import RolesAccessPage from "@/pages/admin/settings/RolesAccessPage";
import RoleMembersPage from "@/pages/admin/settings/RoleMembersPage";
import AdminNotificationsPage from "@/pages/admin/notifications/AdminNotificationsPage";
import NotificationDeliveryPage from "@/pages/admin/notifications/NotificationDeliveryPage";
import RemindersPage from "@/pages/admin/reminders/RemindersPage";
import ReminderCategoryPage from "@/pages/admin/reminders/ReminderCategoryPage";
import ReminderCustomerPage from "@/pages/admin/reminders/ReminderCustomerPage";
import ReminderPaymentPage from "@/pages/admin/reminders/ReminderPaymentPage";
import SmartReminderRulesPage from "@/pages/admin/reminders/SmartReminderRulesPage";
import ReminderBuilderPage from "@/pages/admin/reminders/ReminderBuilderPage";
import AddEmployeePage from "@/pages/admin/employees/AddEmployeePage";
import EmployeeSalaryPage from "@/pages/admin/employees/EmployeeSalaryPage";
const AdminPurchasesPage = React.lazy(() => import("@/pages/admin/purchases/AdminPurchasesPage"));
const RecordPurchasePage = React.lazy(() => import("@/pages/admin/purchases/RecordPurchasePage"));
const SupplierPaymentsPage = React.lazy(() => import("@/pages/admin/purchases/SupplierPaymentsPage"));
const SupplierPaymentDetailPage = React.lazy(() => import("@/pages/admin/purchases/SupplierPaymentDetailPage"));
const PurchasesPayablesPage = React.lazy(() => import("@/pages/admin/purchases/PurchasesPayablesPage"));
import RecordSupplierPaymentPage from "@/pages/admin/payments/RecordSupplierPaymentPage";
import SelectSupplierPage from "@/pages/admin/purchases/SelectSupplierPage";
const AdminReportsPage = React.lazy(() => import("@/pages/admin/reports/AdminReportsPage"));
// The Reports *hub* and its Profit screen are eager: both are entered from Settings, whose
// section pages are already in the shell's first bundle, and one is the parent of the other.
import AdminReportsHubPage from "@/pages/admin/reports/AdminReportsHubPage";
import AdminProfitReportPage from "@/pages/admin/reports/AdminProfitReportPage";
import AdminMorePage from "@/pages/admin/more/MorePage";
// Employees & Access: the directory, its branch grouping, and the per-employee history. All
// three are entered from Settings, and each one's back returns to the directory.
import AdminPeopleHubPage from "@/pages/admin/people/AdminPeopleHubPage";
import AdminEmployeesDirectoryPage from "@/pages/admin/people/AdminEmployeesDirectoryPage";
// One role's own screen: what it is called and what it opens. Opened from the roles list, so it
// stays eager with the rest of the Employees & Access group.
import RoleEditorPage from "@/pages/admin/people/RoleEditorPage";
import CoOwnersPage from "@/pages/admin/people/CoOwnersPage";
import OwnerOwnershipTransferPage from "@/pages/admin/people/OwnerOwnershipTransferPage";
import CoOwnerWizardPage from "@/pages/admin/people/CoOwnerWizardPage";
import CoOwnerInvitePage from "@/pages/admin/people/CoOwnerInvitePage";
import CoOwnerDetailPage from "@/pages/admin/people/CoOwnerDetailPage";
import CoOwnerLayout from "@/components/layout/CoOwnerLayout";
import CoOwnerDashboardPage from "@/pages/co-owner/CoOwnerDashboardPage";
import CoOwnerApprovalsPage from "@/pages/co-owner/CoOwnerApprovalsPage";
import CoOwnerOwnershipTransferPage from "@/pages/co-owner/CoOwnerOwnershipTransferPage";
import CoOwnerSettingsPage from "@/pages/co-owner/CoOwnerSettingsPage";
import CoOwnerTeamPage from "@/pages/co-owner/CoOwnerTeamPage";
import CoOwnerMorePage from "@/pages/co-owner/CoOwnerMorePage";
import CoOwnerAcceptPage from "@/pages/co-owner/CoOwnerAcceptPage";
import AdminEmployeeActivityPage from "@/pages/admin/people/AdminEmployeeActivityPage";
import AdminEmployeeActivityDetailPage from "@/pages/admin/people/AdminEmployeeActivityDetailPage";
const InventoryAdjustPage = React.lazy(() => import("@/pages/admin/inventory/InventoryAdjustPage"));
const AddProductPage = React.lazy(() => import("@/pages/admin/inventory/AddProductPage"));
// The shop's own catalogue (0259): the Products menu, its shelves and its units.
const InventoryCataloguePage = React.lazy(() => import("@/pages/admin/inventory/InventoryCataloguePage"));
const CategoriesPage = React.lazy(() => import("@/pages/admin/inventory/CategoriesPage"));
const CategoryFormPage = React.lazy(() => import("@/pages/admin/inventory/CategoryFormPage"));
const UnitsPage = React.lazy(() => import("@/pages/admin/inventory/UnitsPage"));
import PurchaseDetailPage from "@/pages/admin/purchases/PurchaseDetailPage";
import StockMovementHistoryPage from "@/pages/admin/inventory/StockMovementHistoryPage";
import ProductMovementHistoryPage from "@/pages/admin/inventory/ProductMovementHistoryPage";
import ReorderSuggestionsPage from "@/pages/admin/inventory/ReorderSuggestionsPage";
import CashPositionPage from "@/pages/admin/payments/CashPositionPage";
import RecordCashPage from "@/pages/admin/payments/RecordCashPage";
import CashRecordDetailPage from "@/pages/admin/payments/CashRecordDetailPage";

// Employee pages
const DashboardPage = React.lazy(() => import("@/pages/employee/dashboard/DashboardPage"));
// One screen, both shells: the assistant runs on the session that is already open, so there is
// nothing about it that belongs to the owner side or the employee side.
const AssistantPage = React.lazy(() => import("@/pages/assistant/AssistantPage"));
import SelectCustomerPage from "@/pages/employee/sale/SelectCustomerPage";
import BrowseProductsPage from "@/pages/employee/sale/BrowseProductsPage";
import VariantSelectorPage from "@/pages/employee/sale/VariantSelectorPage";
import CartPage from "@/pages/employee/sale/CartPage";
// Every unfinished sale, for the cart icon: a counter serving three people has three baskets.
import CartDraftsPage from "@/pages/employee/sale/CartDraftsPage";
import InvoiceListPage from "@/pages/admin/invoices/InvoiceListPage";
import InvoiceFormPage from "@/pages/admin/invoices/InvoiceFormPage";
import InvoiceDetailPage from "@/pages/admin/invoices/InvoiceDetailPage";
import InvoicePrintPage from "@/pages/admin/invoices/InvoicePrintPage";
import InvoiceSettingsPage from "@/pages/admin/invoices/InvoiceSettingsPage";
import AdminHistoryPage from "@/pages/admin/history/AdminHistoryPage";
import AdminHistoryListPage from "@/pages/admin/history/AdminHistoryListPage";
import SaleSuccessPage from "@/pages/employee/sale/SaleSuccessPage";
const SalesListPage = React.lazy(() => import("@/pages/employee/sales/SalesListPage"));
const CustomersListPage = React.lazy(() => import("@/pages/employee/customers/CustomersListPage"));
const CustomerProfilePage = React.lazy(() => import("@/pages/employee/customers/CustomerProfilePage"));
import CustomerPurchaseHistoryPage from "@/pages/employee/customers/CustomerPurchaseHistoryPage";
import CustomerPaymentHistoryPage from "@/pages/employee/customers/CustomerPaymentHistoryPage";
import ReminderHistoryPage from "@/pages/employee/customers/ReminderHistoryPage";
import RecordCustomerPaymentPage from "@/pages/employee/customers/RecordCustomerPaymentPage";
import AddCustomerPage from "@/pages/employee/customers/AddCustomerPage";
const ProductsListPage = React.lazy(() => import("@/pages/employee/products/ProductsListPage"));
const ProductDetailPage = React.lazy(() => import("@/pages/employee/products/ProductDetailPage"));
import ReturnSelectItemsPage from "@/pages/employee/returns/ReturnSelectItemsPage";
import ReturnConfirmPage from "@/pages/employee/returns/ReturnConfirmPage";
import ReturnSuccessPage from "@/pages/employee/returns/ReturnSuccessPage";
import SearchPage from "@/pages/employee/search/SearchPage";
// The search screen's filters are a screen, not a strip that would have to hold six dimensions.
import SearchFiltersPage from "@/pages/employee/search/SearchFiltersPage";
import SearchPersonPickerPage from "@/pages/employee/search/SearchPersonPickerPage";
import SettingsPage from "@/pages/employee/settings/SettingsPage";
import MyReportsPage from "@/pages/employee/reports/MyReportsPage";
import ActivityLogPage from "@/pages/employee/activity/ActivityLogPage";
import AdminActivityEventDetailPage from "@/pages/admin/people/AdminActivityEventDetailPage";
import EmployeeNotificationsPage from "@/pages/employee/notifications/EmployeeNotificationsPage";
import EmployeeMorePage from "@/pages/employee/more/MorePage";
import MyVisitsPage from "@/pages/employee/visits/MyVisitsPage";
import EmployeeTeamPage from "@/pages/employee/team/TeamPage";
const BarcodeGeneratePage = React.lazy(() => import("@/pages/admin/inventory/BarcodeGeneratePage"));
import AdminReturnSelectItemsPage from "@/pages/admin/returns/AdminReturnSelectItemsPage";
import AdminReturnConfirmPage from "@/pages/admin/returns/AdminReturnConfirmPage";
import AdminReturnSuccessPage from "@/pages/admin/returns/AdminReturnSuccessPage";
import CreditOverridesPage from "@/pages/admin/alerts/CreditOverridesPage";
import CreditOverrideDetailPage from "@/pages/admin/alerts/CreditOverrideDetailPage";
import CreditRequestDetailPage from "@/pages/admin/alerts/CreditRequestDetailPage";
import RemindersOverviewPage from "@/pages/admin/alerts/RemindersOverviewPage";
import HarvestAlertPage from "@/pages/admin/alerts/HarvestAlertPage";
// Customers & Credit: the section hub and the three ledgers its rows open. Payments is the
// existing `/payments` screen, rebuilt as the ledger of money that actually moved.
import AdminCustomersSectionPage from "@/pages/admin/customers/AdminCustomersSectionPage";
// Purchases & Suppliers: the section hub built around the payable book, like Customers & Credit.
import AdminPurchasesSectionPage from "@/pages/admin/purchases/AdminPurchasesSectionPage";
// Finance: recorded cash, the two balances and the section's four jobs on one screen.
import AdminFinanceSectionPage from "@/pages/admin/finance/AdminFinanceSectionPage";
import RecordMoneyPage from "@/pages/admin/finance/RecordMoneyPage";
import MoneyStatementPage from "@/pages/admin/finance/MoneyStatementPage";
import OutstandingCreditPage from "@/pages/admin/customers/OutstandingCreditPage";
import CreditLimitRequestsPage from "@/pages/admin/customers/CreditLimitRequestsPage";
import CustomerPaymentsPage from "@/pages/admin/customers/CustomerPaymentsPage";
import PaymentRemindersPage from "@/pages/admin/customers/PaymentRemindersPage";
import InventoryAlertsPage from "@/pages/admin/alerts/InventoryAlertsPage";
import ExpiryAlertsPage from "@/pages/admin/alerts/ExpiryAlertsPage";
import GroupDetailPage from "@/pages/admin/alerts/GroupDetailPage";

/** An old per-request link now opens the request where it lives: inside the conversation. */
function FarmerRequestRedirect() {
  const { farmerId = "", kind = "credit", requestId = "" } = useParams();
  return (
    <Navigate to={`/admin/messages/${farmerId}?ask=${kind === "visit" ? "visit" : "credit"}:${requestId}`} replace />
  );
}

export const router = createBrowserRouter([
  { path: "/", element: <SplashPage /> },
  // Shown once per device, before sign-in: what the app is for, in three screens.
  { path: "/welcome", element: <IntroPage /> },
  { path: "/login", element: <LoginPage /> },
  { path: "/login/invitations", element: <InvitationsPage /> },
  { path: "/login/otp", element: <OTPVerifyPage /> },
  // A brand-new account lands here instead of on the PIN keypad: signed in, told so, and
  // offered the PIN as the next small step rather than as the first thing the app says.
  { path: "/login/account-ready", element: <AccountReadyPage /> },
  { path: "/login/pin-set", element: <PINSetPage /> },
  { path: "/login/pin", element: <PINLoginPage /> },
  { path: "/login/forgot-pin", element: <ForgotPINPage /> },
  { path: "/login/not-registered", element: <NotRegisteredPage /> },
  { path: "/login/deactivated", element: <DeactivatedPage /> },
  { path: "/login/under-review", element: <UnderReviewPage /> },
  { path: "/login/rejected", element: <RejectedPage /> },

  // Choosing a location is a process — search, check, retry — so it is a page of its own,
  // opened by any field that needs a point. It returns the choice through the router state.
  { path: "/pick-location", element: <LocationPickerPage /> },

  // Registration flow
  { path: "/register", element: <RegisterPhonePage /> },
  { path: "/register/otp", element: <RegisterOTPPage /> },
  { path: "/register/shop-details", element: <RegisterShopDetailsPage /> },
  { path: "/register/status", element: <RegisterStatusPage /> },

  {
    // The server decides which experience opens this shell. A Co-Owner uses the same Admin
    // design and screens as the Owner; the permission, branch and authority checks continue
    // to run inside those screens and on every server call.
    element: <ProtectedRoute allowedExperiences={["owner", "co_owner"]} requirePin />,
    children: [{
    path: "/admin",
    element: <AdminLayout />,
    children: [
      { index: true, element: <Navigate to="/admin/dashboard" replace /> },
      { path: "dashboard",  element: <AdminDashboardPage /> },
      { path: "assistant",  element: <AssistantPage /> },
      // The fifth tab's canonical business hub. Settings is reached from here, not the other
      // way round: a business module belongs one tap from the bar, not inside an account page.
      { path: "more",       element: <WebSwitch web={<WebAllModules />} phone={<AdminMorePage />} /> },
      { path: "messages",   element: <WebSwitch web={<WebMessagesScreen />} phone={<AdminMessagesPage />} /> },
      // One farmer's conversation: the thread, his credit request and his visit request. A new
      // screen, deliberately not the customer profile — a farmer is not a customer of the credit book.
      // On a laptop the same address opens the conversation inside the three-column inbox, so the
      // list, the chat and the person's card stay on one screen; the phone keeps the chat page.
      { path: "messages/:farmerId", element: <WebSwitch web={<WebMessagesScreen />} phone={<FarmerThreadPage />} /> },
      // Before the two records are connected this is all there is to say about him: who he is,
      // how the shop reaches him, and the one action that makes him a customer.
      { path: "messages/:farmerId/profile", element: <FarmerContactPage /> },
      // The person behind the conversation, opened by tapping his picture in the list or the
      // thread header: contact details, how the shop reaches him, and every ask in one place.
      // The officer for a visit is picked on a screen of its own (owner, this request): the
      // employees added to this branch, chosen, saved, and back on the request sheet.
      { path: "messages/:farmerId/visit-officer/:visitId", element: <VisitOfficerPage /> },
      // A request no longer has a screen of its own: it is answered in the chat it belongs to.
      // The old address still works and lands on that chat with the request sheet already open.
      { path: "messages/:farmerId/request/:kind/:requestId", element: <FarmerRequestRedirect /> },
      // Every ledger, read through one date range. The screen is an index over the screens that
      // already own each book; it does not keep a second copy of any of them.
      { path: "history",    element: <AdminHistoryPage /> },
      // Stock movements has ONE screen (owner, 2026-12-04). The History ledger that drew the
      // same shelf rows is gone; its old address lands on the surviving screen, which now
      // carries that screen's date strip. It stays ahead of `:kind`.
      { path: "history/stock", element: <Navigate to="/admin/inventory/movements" replace /> },
      // One ledger, with its own date range and transaction cards. The address names the book;
      // the screen reads it for the period chosen there.
      // A ledger the laptop reads as a table. Static, so it wins over `history/:kind`.
      { path: "history/purchases", element: <WebSwitch web={<WebPurchasesScreen />} phone={<AdminHistoryListPage />} /> },
      // A ledger the laptop reads as a table. Static, so it wins over `history/:kind`.
      { path: "history/purchases", element: <WebSwitch web={<WebPurchasesScreen />} phone={<AdminHistoryListPage />} /> },
      { path: "history/:kind", element: <AdminHistoryListPage /> },
      { path: "guide",      element: <AppGuidePage /> },
      // One explanation, its own page: the guide's rows lead here instead of jumping at a live
      // screen or opening a sheet with no words in it.
      { path: "guide/:kind/:id", element: <GuideDetailPage /> },
      { path: "guide/step/:workflowId/:step", element: <GuideDetailPage /> },
      // The middle level of the guide: one area's capabilities, flows and recordings.
      { path: "guide/area/:areaId", element: <GuideAreaPage /> },
      { path: "search", element: <WebSwitch web={<WebSearchScreen />} phone={<SearchPage />} /> },
      { path: "search/filters", element: <SearchFiltersPage /> },
      { path: "search/filters/people", element: <SearchPersonPickerPage /> },

      // ── Customers (requires customers.view) ──────────────────────────────
      { element: <PermissionGuard requires="customers.view" />,
        children: [
          { path: "customers",  element: <WebSwitch web={<WebCustomersScreen />} phone={<CustomersListPage />} /> },
          { path: "customers/new", element: <AddCustomerPage /> },
          // The three ledgers the Customers & Credit hub opens. They are declared BEFORE the
          // profile route: `customers/:customerId` would otherwise swallow `outstanding` and
          // open a customer called "outstanding".
          { path: "customers/outstanding", element: <OutstandingCreditPage /> },
          // The hub's "Customer payments" row has its own book: customer receipts only, never the
          // supplier side of the ledger. It keeps the grant money movement has always needed,
          // falling back to the customer list for an account that may read customers but not
          // payments.
          { element: <PermissionGuard requires="payments.view" fallback="/admin/customers" />,
            children: [{ path: "customers/payments", element: <CustomerPaymentsPage /> }] },
          // A credit request is a decision about money and a follow-up list is the Action
          // Center's work, so both keep the grant their old screens had (`alerts.view`)
          // instead of opening to anyone who may read customers.
          { element: <PermissionGuard requires="alerts.view" fallback="/admin/customers" />,
            children: [
              { path: "customers/credit-requests", element: <WebSwitch web={<WebCreditRequestsScreen />} phone={<CreditLimitRequestsPage />} /> },
              { path: "customers/reminders", element: <PaymentRemindersPage /> },
            ] },
          // Choosing the officer is a screen, not a nested sheet: the same one the conversation's
          // visit request uses. The draft returns through router state so no typed answer is lost.
          { path: "customers/:customerId/visit-officer", element: <VisitOfficerPage /> },
          // A customer is messageable as themselves. The chat screen resolves the Farmer App
          // identity and, when there is none, shows the message as not delivered instead of
          // sending the owner to the add-farmer form.
          { path: "customers/:customerId/chat", element: <CustomerChatPage /> },
          { path: "customers/:customerId", element: <CustomerProfilePage /> },
          { path: "customers/:customerId/purchases", element: <CustomerPurchaseHistoryPage /> },
          { path: "customers/:customerId/payments",  element: <CustomerPaymentHistoryPage /> },
          { path: "customers/:customerId/record-payment", element: <RecordCustomerPaymentPage /> },
          { path: "customers/:customerId/reminders", element: <ReminderHistoryPage /> },
        ] },

      // ── Products (requires products.view) ────────────────────────────────
      { element: <PermissionGuard requires="products.view" />,
        children: [
          { path: "products",   element: <WebSwitch web={<WebStockScreen />} phone={<ProductsListPage />} /> },
          { path: "products/:productId", element: <ProductDetailPage /> },
          { path: "inventory/new", element: <AddProductPage /> },
          // Products → All products / Categories / Units. The forms are the only routes that
          // need write rights; the lists are readable by anyone who may see products.
          { path: "inventory/catalogue", element: <InventoryCataloguePage /> },
          { path: "inventory/categories", element: <CategoriesPage /> },
          { path: "inventory/units", element: <UnitsPage /> },
          { element: <PermissionGuard requires="products.edit" fallback="/admin/inventory/catalogue" />,
            children: [
              { path: "inventory/categories/new", element: <CategoryFormPage /> },
              { path: "inventory/categories/:categoryId", element: <CategoryFormPage /> },
            ] },
          { path: "inventory/:productId/edit", element: <AddProductPage /> },
          { path: "inventory/:productId/adjust", element: <InventoryAdjustPage /> },
          { path: "inventory/:productId/movements", element: <ProductMovementHistoryPage /> },
          { path: "inventory/stockvalues", element: <StockManagementPage /> },
          // The old address keeps working: a bookmark, a notification or a link already shared
          // before the rename still lands on the screen it named.
          { path: "inventory/stock", element: <Navigate to="/admin/inventory/stockvalues" replace /> },
          { path: "inventory/movements", element: <StockMovementHistoryPage /> },
          { path: "inventory/reorder", element: <ReorderSuggestionsPage /> },
          { path: "inventory/barcodes", element: <BarcodeGeneratePage /> },
        ] },

      // ── Sales (requires sales.view) ──────────────────────────────────────
      { element: <PermissionGuard requires="sales.view" />,
        children: [
          { path: "sale",       element: <WebSwitch web={<WebCheckoutScreen />} phone={<SelectCustomerPage />} /> },
          { path: "sale/products", element: <BrowseProductsPage /> },
          { path: "sale/products/:productId", element: <VariantSelectorPage /> },
          { path: "sale/cart",  element: <CartPage /> },
          { path: "sale/carts", element: <CartDraftsPage /> },
          { path: "sale/success", element: <SaleSuccessPage /> },
          { path: "sales",      element: <WebSwitch web={<WebSalesScreen />} phone={<AdminSalesListPage />} /> },
          { path: "sales/:saleId", element: <SaleDetailView /> },
          // The shop's bill book. Reading follows sales.view, writing follows sales.create —
          // the same grants as the sale that produces the goods on the bill (0319/0320).
          { path: "invoices", element: <WebSwitch web={<WebInvoicesScreen />} phone={<InvoiceListPage />} /> },
          { path: "invoices/new", element: <InvoiceFormPage /> },
          // The shop's paper, before the parameter route: `invoices/:invoiceId` would otherwise
          // open a bill called "settings".
          { path: "invoices/settings", element: <InvoiceSettingsPage /> },
          { path: "invoices/:invoiceId", element: <InvoiceDetailPage /> },
          { path: "invoices/:invoiceId/edit", element: <InvoiceFormPage /> },
          { path: "invoices/:invoiceId/print", element: <InvoicePrintPage /> },
          { path: "sales/:saleId/return", element: <AdminReturnSelectItemsPage /> },
          { path: "sales/:saleId/return/confirm", element: <AdminReturnConfirmPage /> },
          { path: "sales/:saleId/return/success", element: <AdminReturnSuccessPage /> },
        ] },

      // ── Purchases (requires purchases.view) ──────────────────────────────
      { element: <PermissionGuard requires="purchases.view" />,
        children: [
          // ONE purchases screen (owner, 2026-12-04). The delivery list and the History ledger
          // drew the same rows; the ledger survives at `/history/purchases`, and this address
          // forwards there so an old bookmark, a notification or a module link still lands on
          // the one screen. The component stays mounted for the Co-Owner and employee shells,
          // which have no History tree of their own.
          { path: "purchases",  element: <Navigate to="/admin/history/purchases" replace /> },
          // The supplier a delivery came from is a screen of its own, not a sheet over the form.
          { path: "purchases/party", element: <SelectSupplierPage /> },
          { path: "purchases/new", element: <WebSwitch web={<WebPurchaseEntryScreen />} phone={<RecordPurchasePage />} /> },
          { path: "purchases/payments", element: <WebSwitch web={<WebSupplierPaymentsScreen />} phone={<SupplierPaymentsPage />} /> },
          { path: "purchases/payments/:paymentId", element: <SupplierPaymentDetailPage /> },
          { path: "purchases/:purchaseId", element: <PurchaseDetailPage /> },
        ] },

      // ── Payments (requires payments.view) ────────────────────────────────
      { element: <PermissionGuard requires="payments.view" />,
        children: [
          // ONE money book (owner, 2026-10-31). The general payment list, the recorded-entry
          // ledger and the statement were three views over the same movements; this route now
          // opens the one screen, and the old settings routes are aliases to the same page.
          { path: "payments",   element: <WebSwitch web={<WebPaymentsScreen />} phone={<MoneyStatementPage />} /> },
          { path: "payments/supplier/:companyId", element: <RecordSupplierPaymentPage /> },
          // ONE cash screen (owner, 2026-11-16). The till count and the position were two
          // screens answering the same question — what cash should be here, what was recorded,
          // and what moved — and only one of them actually saved the count. `daily-cash` is the
          // one route now; `cash-position` stays as an alias so an old link still lands on it.
          { path: "payments/daily-cash", element: <CashPositionPage /> },
          { path: "payments/daily-cash/record", element: <RecordCashPage /> },
          { path: "payments/daily-cash/records/:id", element: <CashRecordDetailPage /> },
          { path: "payments/cash-position", element: <Navigate to="/admin/payments/daily-cash" replace /> },
        ] },

      // ── Suppliers/Companies (requires companies.view) ────────────────────
      { element: <PermissionGuard requires="companies.view" />,
        children: [
          { path: "companies",  element: <CompaniesListPage /> },
          { path: "companies/new", element: <AddCompanyPage /> },
          { path: "companies/:companyId", element: <CompanyDetailPage /> },
          // The Purchases hub's payable row lands here: only the suppliers still owed money.
          { path: "purchases/payables", element: <WebSwitch web={<WebPayablesScreen />} phone={<PurchasesPayablesPage />} /> },
        ] },

      // ── Employees (requires employees.view) ──────────────────────────────
      // The retired request-inbox address must not be mistaken for an employee id. A stale
      // bookmark lands on the staff directory; there is no request screen behind this path.
      { path: "employees/requests", element: <Navigate to="/admin/employees" replace /> },
      { path: "employees/requests/:requestId", element: <Navigate to="/admin/employees" replace /> },
      { element: <PermissionGuard requires="employees.view" />,
        children: [
          { path: "employees",  element: <WebSwitch web={<WebEmployeesScreen />} phone={<EmployeesListPage />} /> },
          { path: "employees/new", element: <AddEmployeePage /> },
          { path: "employees/:employeeId", element: <EmployeeDetailPage /> },
          { path: "employees/:employeeId/role", element: <EmployeeRolePage /> },
          { path: "employees/:employeeId/branches", element: <EmployeeBranchesPage /> },
          { path: "employees/:employeeId/salary", element: <EmployeeSalaryPage /> },
          { path: "employees/:employeeId/performance", element: <EmployeePerformancePage /> },
          { path: "employees/:employeeId/invitation", element: <EmployeeInvitationPage /> },
        ] },

      // ── Reports (requires reports.view) ──────────────────────────────────
      { element: <PermissionGuard requires="reports.view" />,
        children: [
          { path: "reports",    element: <WebSwitch web={<WebReportsScreen />} phone={<AdminReportsPage />} /> },
          { path: "reports/directory", element: <AdminReportsHubPage /> },
          { path: "reports/profit", element: <AdminProfitReportPage /> },
        ] },

      // ── Settings (requires settings.view) ────────────────────────────────
      { element: <PermissionGuard requires="settings.view" />,
        children: [
          { path: "settings",   element: <AdminSettingsPage /> },
          { path: "settings/profile", element: <ProfileDetailsPage /> },
          { path: "settings/security", element: <SecuritySettingsPage /> },
          // What the app asks the phone for, and what Android has answered (0322-era capability
          // registry, see src/lib/appPermissions.ts).
          { path: "settings/permissions", element: <AppPermissionsPage /> },
          { path: "settings/preferences", element: <PreferencesPage /> },
          // One hub per menu section: the jobs inside Sales, Finance, Branches and the rest,
          // listed from the same catalogue the menu itself reads (`lib/settingsHub`).
          //
          // The Business overview screen is gone (owner's instruction, 2026-11-12): it and the
          // Finance section were two screens drawing the same money from two paths, so they are
          // now one Financial overview. The old address forwards instead of drawing a second
          // copy, and the Settings menu no longer offers the duplicate.
          { path: "settings/hub/overview", element: <Navigate to="/admin/settings/hub/finance" replace /> },
          // Branches is a screen too: the section opens on the branch card itself — every
          // branch with its headcount, plus the row that creates another — rather than on four
          // job rows whose first one opened this same list (owner's reference, 2026-10-28).
          { path: "settings/hub/branches", element: <AdminBranchesSectionPage /> },
          // Reports is a screen of six destinations. It is now a drill-down from the canonical
          // `/reports` screen, and the old address forwards to the same hub rather than drawing
          // a second copy.
          { path: "settings/hub/reports", element: <Navigate to="/admin/reports/directory" replace /> },
          // Employees & Access is a directory, not a list of jobs (owner's reference,
          // 2026-10-29). The nested guard keeps the roster behind employees.view even though
          // the section itself lives in Settings; the old generic hub only needed settings.view
          // because every row opened a screen that carried its own guard.
          { element: <PermissionGuard requires="employees.view" />,
            children: [
              { path: "settings/hub/people", element: <AdminPeopleHubPage /> },
              { path: "settings/hub/people/employees", element: <AdminEmployeesDirectoryPage /> },
              { path: "settings/hub/people/activity", element: <AdminEmployeeActivityPage /> },
              { path: "settings/hub/people/activity/:employeeId", element: <AdminEmployeeActivityDetailPage /> },
              { path: "settings/hub/people/co-owners", element: <CoOwnersPage /> },
              { path: "settings/hub/people/co-owners/new", element: <CoOwnerInvitePage /> },
              // The static transfer address must stay ahead of `:grantId`; otherwise a grant id
              // called "transfer" would be treated as the handover screen.
              { path: "settings/hub/people/co-owners/transfer", element: <OwnerOwnershipTransferPage /> },
              { path: "settings/hub/people/co-owners/:grantId", element: <CoOwnerDetailPage /> },
              { path: "settings/hub/people/co-owners/:grantId/edit", element: <CoOwnerWizardPage /> },
            ] },
          // Role management is a write authority. It no longer leaks through the people hub's
          // read guard: hiding the row without protecting the URL would only hide the door.
          { element: <PermissionGuard requires="employees.manage" fallback="/admin/settings/hub/people" />,
            children: [
              { path: "settings/roles", element: <RolesAccessPage /> },
              { path: "settings/roles/new", element: <RoleEditorPage /> },
              { path: "settings/roles/:roleId/members", element: <RoleMembersPage /> },
              { path: "settings/roles/:roleId", element: <RoleEditorPage /> },
            ] },
          // Profit is a canonical report detail. The old settings address forwards to it so a
          // bookmark still lands on the one screen, not a second implementation.
          { path: "settings/hub/reports/profit", element: <Navigate to="/admin/reports/profit" replace /> },
          { path: "settings/hub/sales", element: <AdminSalesSectionPage /> },
          { path: "settings/hub/inventory", element: <AdminInventorySectionPage /> },
          { path: "settings/hub/customers", element: <AdminCustomersSectionPage /> },
          { path: "settings/hub/purchases", element: <AdminPurchasesSectionPage /> },
          // Finance is a screen as well (owner's reference, 2026-10-29): the period's net profit,
          // the four balances, the performance arithmetic and the section's jobs. It sits before
          // the generic route so `/settings/hub/finance` cannot fall into the plain row list.
          { path: "settings/hub/finance", element: <WebSwitch web={<WebFinanceScreen />} phone={<AdminFinanceSectionPage />} /> },
          // Recording money that is not a sale — income, expense or a drawing (0254). The tab is
          // a query parameter, so the overflow menu and the section row open the same screen on
          // the kind they name, and a reload lands on the same tab.
          { path: "settings/hub/finance/record", element: <RecordMoneyPage /> },
          // The sentence and the form are one screen now (owner, 2026-10-31): typing a sentence
          // fills the fields below it, and the save still goes through `record_finance_entry`.
          // A saved quick link is forwarded to that one address rather than drawing a second copy.
          { path: "settings/hub/finance/quick", element: <Navigate to="/admin/settings/hub/finance/record" replace /> },
          // The recorded ledger and the statement are one list behind one screen. The visible
          // destination is `/settings/hub/finance/money`; this old URL forwards to it.
          { path: "settings/hub/finance/entries", element: <Navigate to="/admin/settings/hub/finance/money" replace /> },
          { path: "settings/hub/finance/money", element: <MoneyStatementPage /> },
          // The owner's payment diary, all of it (0257). This address is the complete book and
          // stays working for the Finance hub and every old link; a category is its own page
          // under `reminders/:kind`. The page checks `payments.view` and redirects, so the
          // address stays one plain route the screen index can map.
          { path: "settings/hub/:sectionId", element: <WebSwitch web={<WebSectionHubScreen />} phone={<SectionHubPage />} /> },
          // One screen, one address. Business Overview used to be mounted here as well as at
          // `settings/hub/overview`, so the same dashboard answered to two URLs and a link could
          // point at either. The hub address is the one the Settings menu opens; this one now
          // redirects to it instead of drawing a second copy.
          { path: "settings/overview", element: <Navigate to="/admin/settings/hub/finance" replace /> },
          { path: "settings/overview/customers", element: <CustomerReceivablePage /> },
          // BOTH customer credit books are gone (owner, 2026-11-16): pending and overdue were
          // the two halves of one list the receivables page already computes and filters to,
          // and the overdue money is a plate figure on Finance now. Their addresses stay as
          // redirects so an old bookmark does not 404; no action opens either of them.
          { path: "settings/overview/customers/pending", element: <Navigate to="/admin/settings/overview/customers" replace /> },
          { path: "settings/overview/customers/overdue", element: <Navigate to="/admin/settings/overview/customers" replace /> },
          { path: "settings/overview/suppliers", element: <WebSwitch web={<WebPayablesScreen />} phone={<SupplierPayablePage />} /> },
          { path: "settings/overview/suppliers/pending", element: <SupplierCreditPage mode="pending" /> },
          { path: "settings/overview/suppliers/overdue", element: <SupplierCreditPage mode="overdue" /> },
          // The payable book's supplier page and the directory's supplier page were the same
          // supplier drawn twice (2026-10-30). The merged page is the supplier's own record; this
          // address forwards to it so a bookmark still lands on the one page.
          { path: "settings/overview/suppliers/:companyId", element: <SupplierDetailRedirect /> },
          // The old branch-details screen was superseded by the Branches section and one
          // branch's own page; nothing links here, but the address survived in bookmarks.
          { path: "settings/branch-details", element: <Navigate to="/admin/settings/hub/branches" replace /> },
          { path: "settings/business", element: <BusinessProfilePage /> },
          // One branch's own page. The card list that used to live at `/settings/branches` is
          // gone (owner's instruction, 2026-10-28): the Branches section already lists every
          // branch in its card, and a second list whose only job was to open the first one's
          // rows was a screen with no question of its own.
          { path: "settings/branches/:branchId", element: <BranchDetailPage /> },
          // The deleted card list's address still lives in bookmarks and old links; it hands the
          // reader to the Branches section that replaced it rather than falling through to the
          // app root and the sign-in door.
          { path: "settings/branches", element: <Navigate to="/admin/settings/hub/branches" replace /> },
        ] },

      // ── Activity (requires activity.view) ────────────────────────────────
      { element: <PermissionGuard requires="activity.view" />,
        children: [
          { path: "activity",   element: <WebSwitch web={<WebActivityScreen />} phone={<ActivityLogPage />} /> },
          { path: "activity/event/:eventId", element: <AdminActivityEventDetailPage /> },
        ] },

      // Co-Owner decisions are owner-only. The RPC itself also refuses any non-owner.
      { path: "co-owner-approvals", element: <CoOwnerApprovalsPage /> },
      // The recipient side of a handover. A Co-Owner is placed in this shell after sign-in,
      // so this is the address their More row opens; `/co-owner/ownership-transfer` remains
      // available for the grant-scoped shell and existing links.
      { path: "ownership-transfer", element: <CoOwnerOwnershipTransferPage /> },

      // ── Notifications (requires notifications.view) ──────────────────────
      { element: <PermissionGuard requires="notifications.view" />,
        children: [
          { path: "notifications", element: <WebSwitch web={<WebNotificationsScreen />} phone={<AdminNotificationsPage />} /> },
          // How a generated update is delivered, and what happened to each one. A sub-route of
          // the Action Center because that is where the updates themselves are read.
          { path: "notifications/delivery", element: <NotificationDeliveryPage /> },
          // Every reminder kind, one door, then one page per kind: its open work, its history and
          // the existing screens that do the deeper job.
          { path: "reminders", element: <RemindersPage /> },
          // The owner's four entry points (2026-11-29). Static paths win over `:kind`, so the
          // older diary book stays reachable at `reminders/all` and `reminders/credit`.
          { path: "reminders/customer", element: <ReminderCustomerPage /> },
          { path: "reminders/payment", element: <ReminderPaymentPage /> },
          // "Remind several" was removed (2026-11-29): one reminder is saved against the record it
          // is about, on that customer's or supplier's own page. The old address still lands on
          // the payment book rather than falling through.
          { path: "reminders/payment/bulk", element: <Navigate to="/admin/reminders/payment" replace /> },
          // ONE reminder system: the conditional, repeating reminder. The date-only diary that
          // used to live here was merged into it, so both addresses open the same screen.
          { path: "reminders/recurring", element: <SmartReminderRulesPage /> },
          { path: "reminders/recurring/rules", element: <Navigate to="/admin/reminders/recurring" replace /> },
          // Making or editing one reminder: three short questions on their own page, not six
          // fields in a bottom sheet.
          // One create path: the old "new rule" address opens the reminders page, whose Watch tab
          // asks the same three questions instead of a second form.
          { path: "reminders/recurring/new", element: <RemindersPage /> },
          { path: "reminders/recurring/:ruleId", element: <ReminderBuilderPage /> },
          { path: "reminders/:kind", element: <ReminderCategoryPage /> },
        ] },

      // ── Alerts (requires alerts.view) ────────────────────────────────────
      { element: <PermissionGuard requires="alerts.view" />,
        children: [
          { path: "alerts/credit-overrides", element: <CreditOverridesPage /> },
          { path: "alerts/credit-overrides/:customerId", element: <CreditOverrideDetailPage /> },
          { path: "alerts/reminders", element: <RemindersOverviewPage /> },
          { path: "alerts/harvest", element: <HarvestAlertPage /> },
          { path: "alerts/inventory", element: <InventoryAlertsPage /> },
          { path: "alerts/expiry", element: <ExpiryAlertsPage /> },
          { path: "alerts/credit-requests/:requestId", element: <CreditRequestDetailPage /> },
          { path: "alerts/groups/:groupId", element: <GroupDetailPage /> },
        ] },
    ],
  }],
  },

  {
    element: <ProtectedRoute />,
    children: [{ path: "/co-owner/accept", element: <CoOwnerAcceptPage /> }],
  },

  {
    element: <ProtectedRoute requirePin />,
    children: [{
    path: "/co-owner",
    element: <CoOwnerLayout />,
    children: [
      { index: true, element: <Navigate to="/co-owner/dashboard" replace /> },
      { path: "dashboard", element: <CoOwnerDashboardPage /> },
      { path: "approvals", element: <CoOwnerApprovalsPage /> },
      { path: "ownership-transfer", element: <CoOwnerOwnershipTransferPage /> },
      { path: "more", element: <CoOwnerMorePage /> },
      // Messaging is a person action, not an admin-only screen: a co-owner opening a customer's
      // record must land in the same conversation the owner sees. These routes used to exist only
      // under /admin, so the Message action navigated to an address this shell did not have.
      { path: "messages", element: <AdminMessagesPage /> },
      { path: "messages/:farmerId", element: <FarmerThreadPage /> },
      { path: "messages/:farmerId/profile", element: <FarmerContactPage /> },
      { path: "messages/:farmerId/visit-officer/:visitId", element: <VisitOfficerPage /> },
      { path: "messages/:farmerId/request/:kind/:requestId", element: <FarmerRequestRedirect /> },
      { path: "settings", element: <CoOwnerSettingsPage /> },
      { element: <PermissionGuard requires="employees.view" fallback="/co-owner/dashboard" />,
        children: [
          { path: "team", element: <CoOwnerTeamPage /> },
          { path: "team/new", element: <AddEmployeePage /> },
          { path: "team/:employeeId", element: <EmployeeDetailPage /> },
          // Legacy employee links built while this shell was a destination. The layout forwards
          // them to the canonical admin screens; registering the paths keeps a direct link from
          // falling through to the not-found page before that forward can run.
          { path: "employees/:employeeId", element: <EmployeeDetailPage /> },
          { path: "employees/:employeeId/role", element: <EmployeeRolePage /> },
          { path: "employees/:employeeId/branches", element: <EmployeeBranchesPage /> },
          { path: "employees/:employeeId/salary", element: <EmployeeSalaryPage /> },
          { path: "employees/:employeeId/performance", element: <EmployeePerformancePage /> },
          { path: "employees/:employeeId/invitation", element: <EmployeeInvitationPage /> },
        ] },
      { element: <PermissionGuard requires="sales.view" fallback="/co-owner/dashboard" />,
        children: [
          // Reading the sales book and starting a sale are different grants. Keep the sale flow
          // behind sales.create even when the grant can read previous sales.
          { element: <PermissionGuard requires="sales.create" fallback="/co-owner/sales" />,
            children: [
              { path: "sale", element: <SelectCustomerPage /> },
              { path: "sale/products", element: <BrowseProductsPage /> },
              { path: "sale/products/:productId", element: <VariantSelectorPage /> },
              { path: "sale/cart", element: <CartPage /> },
              { path: "sale/carts", element: <CartDraftsPage /> },
              { path: "sale/success", element: <SaleSuccessPage /> },
            ] },
          { path: "sales", element: <AdminSalesListPage /> },
          { path: "sales/:saleId", element: <SaleDetailView /> },
          { path: "sales/:saleId/return", element: <AdminReturnSelectItemsPage /> },
          { path: "sales/:saleId/return/confirm", element: <AdminReturnConfirmPage /> },
          { path: "sales/:saleId/return/success", element: <AdminReturnSuccessPage /> },
        ] },
      { element: <PermissionGuard requires="products.view" fallback="/co-owner/dashboard" />,
        children: [
          { path: "products", element: <ProductsListPage /> },
          { path: "products/:productId", element: <ProductDetailPage /> },
          { path: "inventory/stockvalues", element: <StockManagementPage /> },
          { element: <PermissionGuard requires="products.create" fallback="/co-owner/products" />,
            children: [{ path: "inventory/new", element: <AddProductPage /> }] },
          { element: <PermissionGuard requires="products.edit" fallback="/co-owner/products" />,
            children: [{ path: "inventory/:productId/edit", element: <AddProductPage /> }] },
          { element: <PermissionGuard requires="inventory.adjust" fallback="/co-owner/products" />,
            children: [{ path: "inventory/:productId/adjust", element: <InventoryAdjustPage /> }] },
          { path: "inventory/:productId/movements", element: <ProductMovementHistoryPage /> },
        ] },
      { element: <PermissionGuard requires="customers.view" fallback="/co-owner/dashboard" />,
        children: [
          { path: "customers", element: <CustomersListPage /> },
          // Choosing the officer is a screen, not a nested sheet: the same one the conversation's
          // visit request uses. The draft returns through router state so no typed answer is lost.
          { path: "customers/:customerId/visit-officer", element: <VisitOfficerPage /> },
          { path: "customers/:customerId/chat", element: <CustomerChatPage /> },
          { path: "customers/:customerId", element: <CustomerProfilePage /> },
          { path: "customers/:customerId/purchases", element: <CustomerPurchaseHistoryPage /> },
          { path: "customers/:customerId/reminders", element: <ReminderHistoryPage /> },
          { element: <PermissionGuard requires="customers.create" fallback="/co-owner/customers" />,
            children: [{ path: "customers/new", element: <AddCustomerPage /> }] },
          { element: <PermissionGuard requires="customers.payments" fallback="/co-owner/customers" />,
            children: [
              { path: "customers/:customerId/payments", element: <CustomerPaymentHistoryPage /> },
              { path: "customers/:customerId/record-payment", element: <RecordCustomerPaymentPage /> },
            ] },
        ] },
      { element: <PermissionGuard requires="purchases.view" fallback="/co-owner/dashboard" />,
        children: [
          { path: "purchases", element: <AdminPurchasesPage /> },
          { path: "purchases/:purchaseId", element: <PurchaseDetailPage /> },
          { element: <PermissionGuard requires="purchases.create" fallback="/co-owner/purchases" />,
            children: [
              { path: "purchases/party", element: <SelectSupplierPage /> },
              { path: "purchases/new", element: <RecordPurchasePage /> },
            ] },
        ] },
      { element: <PermissionGuard requires="companies.view" fallback="/co-owner/dashboard" />,
        children: [
          { path: "companies", element: <CompaniesListPage /> },
          { path: "companies/:companyId", element: <CompanyDetailPage /> },
          { element: <PermissionGuard requires="companies.create" fallback="/co-owner/companies" />,
            children: [{ path: "companies/new", element: <AddCompanyPage /> }] },
        ] },
      { element: <PermissionGuard requires="reports.view" fallback="/co-owner/dashboard" />,
        children: [{ path: "reports", element: <AdminReportsPage /> }] },
      { element: <PermissionGuard requires="payments.view" fallback="/co-owner/dashboard" />,
        children: [{ path: "finance", element: <MoneyStatementPage /> }] },
      { element: <PermissionGuard requires="activity.view" fallback="/co-owner/dashboard" />,
        children: [{ path: "activity", element: <ActivityLogPage /> }] },
      { element: <PermissionGuard requires="notifications.view" fallback="/co-owner/dashboard" />,
        children: [{ path: "notifications", element: <AdminNotificationsPage /> }] },
      { element: <PermissionGuard requires="employees.view" fallback="/co-owner/dashboard" />,
        children: [
          { path: "team/activity", element: <AdminEmployeeActivityPage /> },
          { path: "team/activity/:employeeId", element: <AdminEmployeeActivityDetailPage /> },
          { path: "settings/hub/people/activity/:employeeId", element: <AdminEmployeeActivityDetailPage /> },
        ] },
      { path: "search", element: <SearchPage /> },
      { path: "search/filters", element: <SearchFiltersPage /> },
      { path: "search/filters/people", element: <SearchPersonPickerPage /> },
    ],
  }],
  },

  {
    element: <ProtectedRoute allowedExperiences={["employee"]} requirePin />,
    children: [{
    path: "/employee",
    element: <EmployeeLayout />,
    children: [
      { index: true, element: <Navigate to="/employee/dashboard" replace /> },
      { path: "dashboard", element: <DashboardPage /> },
      // The visits the owner booked for this employee. Reads list_my_farmer_visits, so the
      // officer sees only his own rows.
      { path: "visits", element: <MyVisitsPage /> },
      { path: "assistant", element: <AssistantPage /> },
      { path: "sale", element: <SelectCustomerPage /> },
      { path: "sale/products", element: <BrowseProductsPage /> },
      { path: "sale/products/:productId", element: <VariantSelectorPage /> },
      { path: "sale/cart", element: <CartPage /> },
      { path: "sale/carts", element: <CartDraftsPage /> },

      { path: "sale/success", element: <SaleSuccessPage /> },
      { path: "sales", element: <SalesListPage /> },
      { path: "sales/:saleId", element: <SaleDetailView /> },
      { path: "sales/:saleId/return", element: <ReturnSelectItemsPage /> },
      { path: "sales/:saleId/return/confirm", element: <ReturnConfirmPage /> },
      { path: "sales/:saleId/return/success", element: <ReturnSuccessPage /> },
      { path: "customers", element: <CustomersListPage /> },
      { path: "customers/new", element: <AddCustomerPage /> },
      { path: "customers/:customerId/visit-officer", element: <VisitOfficerPage /> },
      { path: "customers/:customerId/chat", element: <CustomerChatPage /> },
      { path: "customers/:customerId", element: <CustomerProfilePage /> },
      { path: "customers/:customerId/purchases", element: <CustomerPurchaseHistoryPage /> },
      { path: "customers/:customerId/payments", element: <CustomerPaymentHistoryPage /> },
      { path: "customers/:customerId/record-payment", element: <RecordCustomerPaymentPage /> },
      { path: "customers/:customerId/reminders", element: <ReminderHistoryPage /> },
      { path: "products", element: <ProductsListPage /> },
      { path: "products/:productId", element: <ProductDetailPage /> },
      // Inventory surfaces an employee may hold. The owner's grant is what puts the screen
      // in reach — each group carries the permission its own writes need, so an employee
      // granted "Add Product" finds a working Add Product screen here, on their own side,
      // and an employee without it is not walked into a page the database will refuse.
      { element: <PermissionGuard requires="products.create" fallback="/employee/products" />,
        children: [
          { path: "inventory/new", element: <AddProductPage /> },
        ] },
      { element: <PermissionGuard requires="products.edit" fallback="/employee/products" />,
        children: [
          { path: "inventory/:productId/edit", element: <AddProductPage /> },
          { path: "inventory/barcodes", element: <BarcodeGeneratePage /> },
        ] },
      { element: <PermissionGuard requires="inventory.adjust" fallback="/employee/products" />,
        children: [
          { path: "inventory/:productId/adjust", element: <InventoryAdjustPage /> },
        ] },
      { path: "inventory/:productId/movements", element: <ProductMovementHistoryPage /> },
      { path: "finance", element: <MoneyStatementPage /> },
      { path: "purchases", element: <AdminPurchasesPage /> },
      { path: "purchases/party", element: <SelectSupplierPage /> },
      { path: "purchases/new", element: <RecordPurchasePage /> },
                { path: "purchases/payments", element: <WebSwitch web={<WebSupplierPaymentsScreen />} phone={<SupplierPaymentsPage />} /> },
      { path: "purchases/payments/:paymentId", element: <SupplierPaymentDetailPage /> },
      { path: "purchases/:purchaseId", element: <PurchaseDetailPage /> },
      { path: "companies", element: <CompaniesListPage /> },
      { path: "companies/new", element: <AddCompanyPage /> },
      { path: "companies/:companyId", element: <CompanyDetailPage /> },
      { path: "stock", element: <StockManagementPage /> },
      { path: "team", element: <EmployeeTeamPage /> },
      { path: "search", element: <SearchPage /> },
      { path: "search/filters", element: <SearchFiltersPage /> },
      { path: "search/filters/people", element: <SearchPersonPickerPage /> },
      { path: "settings", element: <SettingsPage /> },
      { path: "reports", element: <MyReportsPage /> },
                { path: "activity",   element: <WebSwitch web={<WebActivityScreen />} phone={<ActivityLogPage />} /> },
      { path: "notifications", element: <EmployeeNotificationsPage /> },
      { path: "more", element: <EmployeeMorePage /> },
      // The customer record's Message action uses this shell's own base. Without these routes the
      // tap fell through to the catch-all redirect instead of opening the conversation.
      { path: "messages", element: <AdminMessagesPage /> },
      { path: "messages/:farmerId", element: <FarmerThreadPage /> },
      { path: "messages/:farmerId/profile", element: <FarmerContactPage /> },
      { path: "messages/:farmerId/visit-officer/:visitId", element: <VisitOfficerPage /> },
      { path: "messages/:farmerId/request/:kind/:requestId", element: <FarmerRequestRedirect /> },
      { path: "guide", element: <AppGuidePage /> },
      { path: "guide/:kind/:id", element: <GuideDetailPage /> },
      { path: "guide/step/:workflowId/:step", element: <GuideDetailPage /> },
      { path: "guide/area/:areaId", element: <GuideAreaPage /> },
    ],
  }],
  },

  // Any address the app does not have a screen for goes to the door rather than to React
  // Router's default error page. That page is written for the person who built the app — it
  // names `errorElement`, shows a stack and says "Hey developer" — and a shopkeeper who
  // follows a stale link or types half an address should land somewhere that works.
  { path: "*", element: <Navigate to="/" replace /> },
]);
