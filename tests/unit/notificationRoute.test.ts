import { describe, expect, it } from "vitest";
import { notificationRoute } from "@/lib/notificationRoute";

/**
 * A notification tap must open the record the row is about.
 *
 * The rows below are the shapes the database actually writes: `entity_id` names the person or
 * business object, `context_id` names the record inside it. The test pins both halves so a later
 * route edit cannot quietly send a payment back to the money list or a farmer's order back to the
 * newest line in the thread.
 */
describe("notification routes", () => {
  it("opens the sale, product, customer and purchase the row names", () => {
    expect(notificationRoute({ kind: "sale", entity_id: "s1", entity_type: "sale" }, "/admin")).toBe(
      "/admin/sales/s1",
    );
    expect(notificationRoute({ kind: "return", entity_id: "s1", entity_type: "sale" }, "/admin")).toBe(
      "/admin/sales/s1",
    );
    // A historical sale row whose entity is the customer must not be opened as a bill id.
    expect(notificationRoute({ kind: "sale", entity_id: "c1", entity_type: "customer" }, "/admin")).toBe(
      "/admin/sales",
    );
    expect(notificationRoute({ kind: "purchase", entity_id: "p1" }, "/admin")).toBe("/admin/purchases/p1");
    expect(notificationRoute({ kind: "low_stock", entity_id: "pr1" }, "/admin")).toBe("/admin/products/pr1");
    expect(notificationRoute({ kind: "stock_adjust", entity_id: "pr1" }, "/admin")).toBe(
      "/admin/products/pr1",
    );
    expect(
      notificationRoute({ kind: "payment", entity_id: "c1", entity_type: "customer" }, "/admin"),
    ).toBe("/admin/customers/c1");
  });

  it("falls back to the module when the row names no record", () => {
    expect(notificationRoute({ kind: "payment", entity_id: null }, "/admin")).toBe("/admin/payments");
    expect(notificationRoute({ kind: "sale", entity_id: null }, "/admin")).toBe("/admin/sales");
    expect(notificationRoute({ kind: "low_stock", entity_id: null }, "/admin")).toBe("/admin/products");
  });

  it("opens a farmer's exact order or visit, not just the conversation", () => {
    const base = { entity_id: "f1", entity_type: "marketplace_farmer" };
    expect(notificationRoute({ ...base, kind: "farmer_credit", context_id: "r1" }, "/admin")).toBe(
      "/admin/messages/f1?ask=credit:r1",
    );
    expect(notificationRoute({ ...base, kind: "farmer_visit", context_id: "v1" }, "/admin")).toBe(
      "/admin/messages/f1?ask=visit:v1",
    );
    expect(notificationRoute({ ...base, kind: "farmer_message" }, "/admin")).toBe("/admin/messages/f1");
  });

  it("sends an employee's visit to the Visits screen, where the status buttons are", () => {
    expect(
      notificationRoute({ kind: "visit_assigned", entity_id: "f1", context_id: "v1" }, "/employee"),
    ).toBe("/employee/visits");
    expect(notificationRoute({ kind: "sale", entity_id: "s1", entity_type: "sale" }, "/employee")).toBe(
      "/employee/sales/s1",
    );
    expect(notificationRoute({ kind: "low_stock", entity_id: "pr1" }, "/employee")).toBe(
      "/employee/products/pr1",
    );
  });

  it("does not invent a destination for an unknown row with only an entity", () => {
    expect(notificationRoute({ kind: "mystery", entity_id: "x1" }, "/admin")).toBeNull();
    expect(notificationRoute({ kind: "mystery", entity_id: null }, "/admin")).toBe(
      "/admin/notifications",
    );
  });
});
