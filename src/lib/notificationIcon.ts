import { Bell, CreditCard, Package, Receipt, Users, type LucideIcon } from "lucide-react";

/**
 * The icon a notification row wears, by kind.
 *
 * One map, shared by the web shell's bell and the dashboard's activity rail — the same reason
 * the destinations live in one resolver: a second private map is how the two disagree. Kinds
 * this map does not know fall back to the bell, which is what a notification looks like.
 */
export function notificationIcon(kind: string): LucideIcon {
  switch (kind) {
    case "sale":
    case "return":
      return Receipt;
    case "payment":
      return CreditCard;
    case "low_stock":
    case "stock_adjust":
      return Package;
    case "visit_assigned":
    case "visit_status":
      return Users;
    default:
      return Bell;
  }
}
