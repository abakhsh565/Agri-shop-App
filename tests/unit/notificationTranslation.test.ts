import { describe, expect, it } from "vitest";
import { translations } from "@/lib/i18n";
import { translateNotification } from "@/lib/formatters";

type Params = Record<string, string | number>;

function translator(lang: "en" | "ur") {
  return (key: string, params?: Params) => {
    const dict = translations[lang] as Record<string, string>;
    const fallback = translations.en as Record<string, string>;
    let text = dict[key] ?? fallback[key] ?? key;
    for (const [name, value] of Object.entries(params ?? {})) {
      text = text.replace(new RegExp(`\\{${name}\\}`, "g"), String(value));
    }
    return text;
  };
}

function ur(kind: string, title: string, body: string | null) {
  return translateNotification(kind, title, body, translator("ur"));
}

describe("notification translation", () => {
  it("rebuilds the app's current sale shape in Urdu", () => {
    const row = ur("sale", "New sale: Rs. 1,000 (Paid)", "QA Customer B — sold by You");
    expect(row.title).toBe("نئی فروخت: Rs. 1,000 (ادا شدہ)");
    expect(row.body).toBe("QA Customer B — آپ نے بیچا");
    expect(row.title).not.toMatch(/New sale|Paid/);
  });

  it("rebuilds the database fan-out sale shape in Urdu", () => {
    const row = ur("sale", "Kamran made a sale", "QA Customer A · Rs 500.00 · Credit");
    expect(row.title).toBe("Kamran نے فروخت کی");
    expect(row.body).toBe("QA Customer A · Rs. 500.00 · ادھار");
    expect(row.body).not.toMatch(/Credit/);
  });

  it("localizes branch sale and shopping-basket sale rows", () => {
    expect(ur("sale", "Alipur branch — sale recorded", "Assalam-o-Alaikum").title)
      .toBe("Alipur branch — فروخت درج ہوئی");
    expect(ur("sale", "Kamran made a sale", "Sale SALE-91164 · Rs 0.00").body)
      .toBe("فروخت SALE-91164 · Rs. 0.00");
  });

  it("localizes a legacy customer receipt that reached the staff feed", () => {
    // Rows written before 0368 also put the customer's receipt in the staff feed. The language
    // switch must not leave that paragraph as the only English text on the screen.
    const row = ur(
      "sale",
      "Alipur branch — sale recorded",
      "Assalam-o-Alaikum QA. You bought QA Product A ×2 at Alipur branch. Total Rs 1000; paid in full. Balance with Alipur branch: Rs 26000. Thank you.",
    );
    expect(row.title).toBe("Alipur branch — فروخت درج ہوئی");
    expect(row.body).toContain("QA Product A ×2");
    expect(row.body).toContain("Rs 26000");
    expect(row.body).not.toMatch(/You bought|paid in full|Thank you|Balance with/);
  });

  it("fills every part of a low-stock sentence from the current body shape", () => {
    const row = ur("low_stock", "Low stock: Wheat", "Wheat has 3 left (warns at 5)");
    expect(row.title).toBe("کم اسٹاک: Wheat");
    expect(row.body).toContain("3");
    expect(row.body).toContain("5");
    expect(row.body).not.toMatch(/left|warns at/);
  });

  it("keeps the before/after numbers in a stock adjustment", () => {
    const row = ur("stock_adjust", "Stock adjusted: QA Product B", "QA Product B add 60 → 65 units");
    expect(row.title).toBe("اسٹاک ایڈجسٹ: QA Product B");
    expect(row.body).toBe("QA Product B · add: 60 → 65 یونٹس");
  });

  it("localizes a payment and its recorder", () => {
    const row = ur(
      "payment",
      "Payment received: Rs. 2,000",
      "Ali paid Rs. 2000 — recorded by Kamran",
    );
    expect(row.title).toBe("ادائیگی موصول: Rs. 2,000");
    expect(row.body).toBe("Ali نے Rs. 2,000 ادا کیا · Kamran نے درج کی");
  });

  it("takes only the amount out of a refund sentence", () => {
    const row = ur("return", "Return from Ali", "Rs. 1,500 refund processed");
    expect(row.title).toBe("Ali سے واپسی");
    expect(row.body).toBe("Rs. 1,500 ریفنڈ عمل میں آیا");
  });

  it("localizes assigned and updated visits", () => {
    expect(ur("visit_assigned", "Visit scheduled: Ali", "12 Jan · Check the crop").title)
      .toBe("وزٹ طے شدہ: Ali");

    const status = ur("visit_status", "Ali — visit started", "Visit started · Reached the field");
    expect(status.title).toBe("Ali — وزٹ شروع ہوا");
    expect(status.body).toBe("وزٹ شروع ہوا · Reached the field");
  });

  it("localizes farmer notification titles but leaves the farmer's words alone", () => {
    const message = ur("farmer_message", "New message from Ali", "My crop has spots");
    expect(message.title).toBe("Ali کا نیا پیغام");
    expect(message.body).toBe("My crop has spots");

    expect(ur("farmer_credit", "Credit request from Ali", "Need 2 bags").title)
      .toBe("Ali کی طرف سے ادھار کی درخواست");
    expect(ur("farmer_visit", "Ali asked for a field visit", "Tomorrow").title)
      .toBe("Ali نے فیلڈ وزٹ کی درخواست کی");
  });

  it("localizes access requests, reminders and bills", () => {
    expect(ur("employee_access_request", "New access request", "A new employee wants to join your shop"))
      .toEqual({
        title: "نئی رسائی درخواست",
        body: "ایک نیا ملازم آپ کی دکان میں شامل ہونا چاہتا ہے",
      });
    expect(ur("payment_reminder", "Payment reminder: October dues", "Due 1 Nov").title)
      .toBe("ادائیگی کی یاد دہانی: October dues");
    expect(ur("invoice", "Bill INV-104", "Rs 500.00 · due 01 Jan 2027").body)
      .toBe("Rs 500.00 · واجب 01 Jan 2027");
  });
});
