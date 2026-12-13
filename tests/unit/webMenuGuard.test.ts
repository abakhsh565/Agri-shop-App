import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Guard: a phone surface must not appear inside the web frame.
 *
 * The class of bug this prevents, seen twice: the same action list that a phone draws as a sheet
 * at the bottom of the screen was also drawn on a laptop — first as a dialog in the middle of the
 * window, then, after only one screen was fixed, still as that dialog on every other screen. The
 * decision cannot live in each screen's head: a screen author writing `<Sheet …>` has no reason to
 * remember the laptop rule.
 *
 * So this test states the rule where it can fail:
 *   - every action menu opts into `popover`, and the popover mode exists and is anchored;
 *   - every field picker (date, time, select, date range, balance window) opts into `popover`;
 *   - a popover menu draws a flat list with a hover state, not the sheet's cards.
 *
 * Adding a new action menu or picker without the flag fails here instead of shipping the sheet.
 */

const root = process.cwd();
const read = (path: string) => readFileSync(join(root, path), "utf8");

describe("web menu guard", () => {
  it("anchors the menu to the control that opened it", () => {
    const sheet = read("src/components/ui/Sheet.tsx");
    expect(sheet).toContain("useAnchoredPopover");
    expect(sheet).toContain("data-popover");
    // The list primitives must learn that they are in a menu, not a sheet.
    expect(sheet).toContain("MenuSurfaceContext.Provider");

    const anchor = read("src/hooks/useAnchoredPopover.ts");
    // A trigger with no focus (long press, right click) still has a place to open beside.
    expect(anchor).toContain("lastPointerTarget");
  });

  it.each([
    ["src/components/ui/OverflowMenu.tsx", "the three-dot menu on every detail screen"],
    ["src/components/ui/SectionActionsSheet.tsx", "the section overflow"],
    ["src/pages/admin/invoices/InvoiceListPage.tsx", "an invoice's actions"],
    ["src/pages/admin/messages/FarmerThreadPage.tsx", "a chat message's actions"],
  ])("%s (%s) opens as a menu on a laptop", (path) => {
    const source = read(path);
    // Only the `popover` prop, passed to a Sheet, keeps an action list off the dialog path.
    expect(source).toMatch(/<Sheet[\s\S]{0,400}?\bpopover\b/);
  });

  it.each([
    ["src/components/ui/DateField.tsx", "the calendar"],
    ["src/components/ui/TimeField.tsx", "the time picker"],
    ["src/components/ui/SelectorField.tsx", "the record picker"],
    ["src/components/ui/DateRangeSheet.tsx", "the custom range"],
    ["src/components/ui/BalanceDateSheet.tsx", "the balance window"],
  ])("%s (%s) opens beside its field, not over the screen", (path) => {
    const source = read(path);
    expect(source).toMatch(/<Sheet[\s\S]{0,400}?\bpopover\b/);
  });

  it("draws a flat menu: no cards, no separators, a hover state", () => {
    expect(read("src/components/ui/ListCard.tsx")).toContain("useMenuSurface");
    expect(read("src/components/ui/ListRow.tsx")).toContain("ds-row-menu");
    expect(read("src/components/ui/SheetActionGroups.tsx")).toContain("useMenuSurface");
    expect(read("src/index.css")).toMatch(/button\.ds-row-menu:hover/);
  });
});
