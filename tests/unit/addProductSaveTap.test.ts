/**
 * The Save tap on Add Product must not be stolen by the form growing under the pointer.
 *
 * MEASURED 2026-12-03. `NumberStepper` kept what was typed in a local draft and reported it only
 * on blur/Enter. On Add Product the opening figure decides whether the "Purchase and payment"
 * block exists, so typing 50 in stock and tapping Save did this in one gesture:
 *
 *   pointerdown on Save → the input blurs → commit(50) → the payment block mounts (~300px)
 *   → the button moves down → mouseup lands where the button used to be → no `click` at all.
 *
 * Event trace from that run: `pointerdown`, `mousedown`, and nothing else on the button; the DOM
 * `el.click()` immediately afterwards saved the product. So the handler was fine and the tap was
 * lost to a layout shift the tap itself caused.
 *
 * This guard pins the fix at the two places that have to agree: the stepper can report live, and
 * this screen asks it to. It cannot prove the geometry — only the browser lane does that — but it
 * fails if a later edit quietly returns the field to commit-on-blur-only.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');

describe('Add Product — the opening stock reaches the form as it is typed', () => {
  it('NumberStepper can report a value while it is being typed', () => {
    const stepper = read('src/components/ui/NumberStepper.tsx');
    expect(stepper, 'the live prop must exist').toMatch(/live\?: boolean/);
    expect(stepper, 'the typed value must be reported, not just stored in the draft').toMatch(
      /if \(live && next\.trim\(\) !== ""\)/,
    );
  });

  it('the add-product stock field asks for it', () => {
    const page = read('src/pages/admin/inventory/AddProductPage.tsx');
    // The stock stepper is the one that feeds `stockQty`; it must carry the prop itself, not just
    // mention it in the comment that explains why (a bare /live/ match would pass on the comment).
    const at = page.indexOf('inputTestId={`product-pack-stock-${i}`}');
    expect(at, 'the stock stepper must still exist').toBeGreaterThan(-1);
    const stockStepper = page.slice(Math.max(0, at - 900), at);
    expect(stockStepper, 'the stock stepper must pass the `live` prop').toMatch(/^\s*live$/m);
  });

  it('the payment block still depends on the opening total', () => {
    const page = read('src/pages/admin/inventory/AddProductPage.tsx');
    expect(page).toMatch(/const openingTotal = useMemo/);
    expect(page).toMatch(/\{!isEdit && openingTotal > 0 && \(/);
  });
});
