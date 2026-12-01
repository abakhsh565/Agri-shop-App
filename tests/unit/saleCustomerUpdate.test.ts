/**
 * A sale must tell the customer, and only through the shop's own delivery settings.
 *
 * The generator (`dispatch_customer_update_core`, 0354) is the ONE place that reads
 * `notification_delivery_settings` and decides whether a channel is off, automatic or held for
 * approval. This guard keeps the sale wired to it, and keeps the two properties that make the
 * wiring safe: it runs once per sale at commit (when the lines exist), and a broken message can
 * never turn a completed sale into a failed one.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const SQL = read("supabase/migrations/0361_a_sale_tells_the_customer_in_plain_words.sql");

describe("a sale tells the customer in plain words", () => {
  it("goes through the one generator, not a second delivery path", () => {
    expect(SQL).toContain("dispatch_customer_update_core");
    // No direct write into the queue: settings are the generator's job.
    expect(SQL).not.toMatch(/INSERT\s+INTO\s+public\.notification_deliveries/i);
    expect(SQL).not.toMatch(/INSERT\s+INTO\s+public\.farmer_notifications/i);
  });

  it("waits for the lines, and names the sale once", () => {
    expect(SQL).toContain("DEFERRABLE INITIALLY DEFERRED");
    expect(SQL).toContain("AFTER INSERT ON public.sales");
    expect(SQL).toContain("'sale:' || NEW.id::text");
  });

  it("says what was bought, what it cost and what is left", () => {
    expect(SQL).toContain("si.product_name");
    expect(SQL).toContain("v_sale.total_amount");
    expect(SQL).toContain("v_sale.amount_due");
    expect(SQL).toContain("c.outstanding_balance");
    // The balance sentence appears only when there is a balance; a bill that just said money is
    // owed must never end by saying nothing is owed.
    expect(SQL).toContain("WHEN v_balance > 0");
  });

  it("cannot fail a sale because a message could not be built", () => {
    expect(SQL).toMatch(/EXCEPTION WHEN OTHERS THEN[\s\S]*RAISE WARNING/);
  });
});
