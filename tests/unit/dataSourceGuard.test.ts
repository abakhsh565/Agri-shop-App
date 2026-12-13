import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

/**
 * Business rows come from the database.
 *
 * WHY THIS GUARD. The app grew two features whose rows lived only in the browser: reminder
 * groups and credit-limit requests wrote a copy to localStorage because their tables were
 * believed missing. Both tables exist, and the copy on the device was a second source of truth:
 * one browser saw a group another could not, a cleared cache lost it, and a "credit approval"
 * could move a customer's limit with no request row behind it. The data audit that removed those
 * paths is only true until someone adds the same shortcut again.
 *
 * The rules enforced here:
 *   1. reminder groups are read and written through `reminder_configs` and its `group_id`;
 *   2. a credit request is never minted on the device, and no review path falls back to storage;
 *   3. a new module under `src/lib` or `src/stores` cannot start writing business rows to
 *      localStorage without a deliberate decision — the allowlist below is that decision.
 */
describe("business data is database-backed", () => {
  it("reminder groups are read and written through reminder_configs", () => {
    const src = read("src/lib/localGroupRegistry.ts");
    // The old device registry and its helpers are gone.
    expect(src).not.toContain("agri_group_registry");
    expect(src).not.toContain("writeGroupRegistry");
    expect(src).not.toContain("readGroupRegistry");
    // The group's identity is the database column, on write and on delete.
    expect(src).toContain("group_id: groupId");
    expect(src).toContain('eq("group_id", groupId)');
    // The settings and the name travel with every row, so a row read alone still knows its group.
    expect(src).toContain("group_name: name");
  });

  it("a credit request is never invented or reviewed on the device", () => {
    const src = read("src/lib/localGroupRegistry.ts");
    expect(src).not.toContain("Fallback: localStorage");
    expect(src).not.toContain("id: 'cr-'");
    // Approving must not write the customer's limit around the reviewed request.
    expect(src).not.toContain("credit_limit:");
  });

  it("no new lib or store module starts caching business rows in localStorage", () => {
    // Every entry is a preference, a draft, queued work, a session or a cache of confirmed rows.
    const allowed = new Set([
      "src/lib/appPermissions.ts",
      "src/lib/contacts.ts",
      "src/lib/deviceSession.ts",
      "src/lib/feedback.ts",
      "src/lib/localCache.ts",
      "src/lib/localGroupRegistry.ts",
      "src/lib/offlineQueue.ts",
      "src/lib/productDraft.ts",
      "src/lib/recentSearches.ts",
      "src/lib/secureStorage.ts",
      "src/lib/signalSuppression.ts",
      "src/stores/educationStore.ts",
      "src/stores/shopStore.ts",
    ]);

    const offenders: string[] = [];
    for (const dir of ["src/lib", "src/stores"]) {
      for (const file of readdirSync(join(process.cwd(), dir))) {
        if (!file.endsWith(".ts")) continue;
        const path = `${dir}/${file}`;
        if (allowed.has(path)) continue;
        if (read(path).includes("localStorage.setItem")) offenders.push(path);
      }
    }
    expect(offenders).toEqual([]);
  });
});
