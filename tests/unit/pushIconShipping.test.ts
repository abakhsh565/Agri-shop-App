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
 *   - the drawable/colour the edge function names no longer matches what is injected.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("push notification logo ships in the APK", () => {
  it("keeps the drawable and accent as tracked sources", () => {
    const icon = read("resources/push/ic_stat_agrishop.xml");
    expect(icon).toContain("<vector");
    expect(icon).toContain('android:fillColor="#FFFFFFFF"');
    // The brand mark itself, not a generic glyph: the first blade of resources/Brand logo.svg.
    // If the logo is ever redrawn, this guard fails until the shade follows it.
    expect(icon).toContain('android:pathData="M46.8565,1.43823');
    expect(icon.match(/android:pathData=/g) ?? []).toHaveLength(4);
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
    expect(sender).toContain('color: "#70B20B"');
    expect(injector).toContain('const ICON_NAME = "ic_stat_agrishop"');
    expect(read("resources/push/notification-colors.xml")).toContain("#70B20B");
  });
});
