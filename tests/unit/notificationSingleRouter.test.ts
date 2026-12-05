import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One notification row has one destination.
 *
 * The owner's report — a stock adjustment opened the product catalogue instead of the product —
 * came from a second, private route map inside the Home bell. That map had `stock_adjust` pointing
 * at `/admin/products` while the Notifications screen used the shared map and opened the product.
 * Two maps for the same row is the defect, not the one wrong line, so this guard fails if a screen
 * starts keeping its own kind → path switch again, and pins both Home bells to the shared resolver.
 */
const ROOT = path.resolve(__dirname, "../..");
const SKIP = new Set(["node_modules", ".git", "dist", "build", "coverage"]);

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP.has(entry.name)) continue;
      out.push(...walk(path.join(dir, entry.name)));
    } else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
      out.push(path.relative(ROOT, path.join(dir, entry.name)).replace(/\\/g, "/"));
    }
  }
  return out;
}

const FILES = walk(path.join(ROOT, "src"));
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("one notification router", () => {
  it("no screen but lib/notificationRoute keeps its own kind → path map", () => {
    const offenders = FILES.filter((file) => {
      if (file === "src/lib/notificationRoute.ts") return false;
      // Screens only: `lib/signalSuppression.ts` has its own `low_stock` case for escalation, not
      // for routing.
      if (!file.startsWith("src/pages/") && !file.startsWith("src/components/")) return false;
      const source = read(file);
      // The stock kinds are the pair that disagreed. A local switch on them is the shape of the
      // bug; the shared resolver is the only place allowed to name their destinations.
      return /case\s+"(stock_adjust|low_stock)"\s*:/.test(source);
    });
    expect(offenders).toEqual([]);
  });

  it("the owner's and employee's Home bells both use the shared resolver", () => {
    expect(read("src/pages/admin/dashboard/AdminDashboardPage.tsx")).toContain(
      'notificationRoute(n, "/admin")',
    );
    expect(read("src/pages/employee/dashboard/DashboardPage.tsx")).toContain(
      'notificationRoute(n, "/employee")',
    );
    expect(read("src/pages/admin/notifications/AdminNotificationsPage.tsx")).toContain(
      "notificationRoute(n, base)",
    );
    expect(read("src/pages/employee/notifications/EmployeeNotificationsPage.tsx")).toContain(
      'notificationRoute(n, "/employee")',
    );
  });
});
