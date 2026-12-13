/**
 * The push notification logo must be shippable, not just present in a working copy.
 *
 * `android/` is gitignored and `build-apk.yml` regenerates it with `npx cap add android` on every
 * run. A drawable dropped into the local folder therefore never reaches a release APK: the built
 * project is a fresh Capacitor template whose notification falls back to Firebase's bell. The only
 * place the icon can live is a tracked source copied in during the build.
 *
 * This guard fails when:
 *   - the tracked resource disappears,
 *   - the APK workflow stops running the injection step,
 *   - the injection step is moved before the Android platform exists,
 *   - the drawable/colour the edge function names no longer matches what is injected,
 *   - the glyph stops being the CURRENT brand mark (it was still the retired four-blade logo on
 *     2026-12-03, which is why the shade showed a plant while the launcher icon showed the new H).
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const BRAND_GREEN = "#84CC16";

describe("push notification logo ships in the APK", () => {
  it("draws the current tracked mark, not a hand-traced copy", () => {
    const icon = read("resources/push/ic_stat_agrishop.xml");
    const mark = read("resources/logo-mark.svg");
    const markPath = /d="([^"]+)"/.exec(mark)?.[1];
    expect(markPath, "resources/logo-mark.svg must carry its one path").toBeTruthy();

    expect(icon).toContain("<vector");
    expect(icon).toContain('android:fillColor="#FFFFFFFF"');
    // THE SAME GEOMETRY, character for character: if the logo is redrawn, this fails until the
    // shade is redrawn with it. The mark is a single path, so one pathData is the whole glyph.
    expect(icon).toContain(markPath!);
    expect(icon.match(/android:pathData=/g) ?? []).toHaveLength(1);
    // The retired four-blade logo must never come back through a stale copy.
    expect(icon).not.toContain("M46.8565,1.43823");
    expect(read("resources/push/notification-colors.xml")).toContain("notification_accent");
  });

  it("is injected after the Android platform is generated, before the manifest steps run", () => {
    const workflow = read(".github/workflows/build-apk.yml");
    const generate = workflow.indexOf("npx cap add android");
    const inject = workflow.indexOf("node .github/inject-push-icon.cjs");
    const permissions = workflow.indexOf("node .github/inject-permissions.cjs");
    expect(generate).toBeGreaterThan(-1);
    expect(inject).toBeGreaterThan(generate);
    expect(permissions).toBeGreaterThan(inject);
  });

  it("names exactly the icon and colour the sender puts in the payload", () => {
    const sender = read("supabase/functions/send-push/index.ts");
    const injector = read(".github/inject-push-icon.cjs");
    expect(sender).toContain('icon: "ic_stat_agrishop"');
    expect(sender).toContain(`color: "${BRAND_GREEN}"`);
    expect(injector).toContain('const ICON_NAME = "ic_stat_agrishop"');
    expect(read("resources/push/notification-colors.xml")).toContain(BRAND_GREEN);
    // One green, in the payload and in the APK's fallback: two values drift.
    expect(read("resources/logo-badge.svg")).toContain(BRAND_GREEN);
  });
});
