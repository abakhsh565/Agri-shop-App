import { describe, expect, it } from "vitest";
import APP_KNOWLEDGE from "../../supabase/functions/assistant/app-knowledge.mjs";

/**
 * The assistant must be able to name every module of the product.
 *
 * The generated help corpus covers the shop's day. This bundle is the rest — returns, invoices,
 * stock adjustments, catalogue, daily cash, finance, branches, the marketplace and its visits,
 * notifications, the assistant, settings. A module dropped from the bundle is a question the
 * assistant answers "I do not know" to, so the coverage is pinned here rather than trusted to a
 * later reading.
 */
describe("assistant application knowledge", () => {
  const topics = APP_KNOWLEDGE as Array<{
    title: string;
    body?: string;
    steps?: string[];
    route?: string | null;
    requires?: string | null;
  }>;

  it("gives every topic a title and something to say", () => {
    expect(topics.length).toBeGreaterThan(40);
    for (const topic of topics) {
      expect(topic.title.trim().length, topic.title).toBeGreaterThan(2);
      const words = `${topic.body ?? ""} ${(topic.steps ?? []).join(" ")}`.trim();
      expect(words.length, topic.title).toBeGreaterThan(20);
    }
  });

  it("covers every module the app ships", () => {
    const text = JSON.stringify(topics).toLowerCase();
    const modules = [
      "return",
      "invoice",
      "adjust",
      "movement",
      "reorder",
      "catalogue",
      "barcode",
      "payable",
      "supplier",
      "expense",
      "drawing",
      "daily cash",
      "report",
      "employee",
      "role",
      "branch",
      "co-owner",
      "farmer",
      "order",
      "visit",
      "notification",
      "push",
      "assistant",
      "search",
      "pin",
      "offline",
    ];
    for (const module of modules) {
      expect(text, module).toContain(module);
    }
  });

  it("states the rules that were reported: history is permanent and read is not delete", () => {
    const text = JSON.stringify(topics).toLowerCase();
    expect(text).toContain("permanently");
    expect(text).toContain("marking read");
  });

  it("uses shell-relative routes so the tool can put them in either shell", () => {
    for (const topic of topics) {
      if (!topic.route) continue;
      expect(topic.route.startsWith("/"), topic.title).toBe(true);
      expect(topic.route.startsWith("/admin/"), topic.title).toBe(false);
      expect(topic.route.startsWith("/employee/"), topic.title).toBe(false);
    }
  });
});
