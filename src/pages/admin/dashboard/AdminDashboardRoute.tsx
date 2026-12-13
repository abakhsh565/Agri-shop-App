import { useMediaQuery } from "@/hooks/useMediaQuery";
import AdminDashboardPage from "@/pages/admin/dashboard/AdminDashboardPage";
import DesktopWorkspace from "@/components/dashboard/DesktopWorkspace";

/**
 * The admin home, at the size the reader is using.
 *
 * A laptop gets the fixed workspace (sidebar, command bar, KPIs, approvals); a phone gets the
 * dashboard that already exists, untouched. Only one of the two is mounted, so the phone layout
 * keeps its exact hooks, requests and scroll behaviour — the workspace is an addition, not a
 * replacement.
 */
export default function AdminDashboardRoute() {
  const isLaptop = useMediaQuery("(min-width: 1024px)");
  return isLaptop ? <DesktopWorkspace /> : <AdminDashboardPage />;
}
