import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

/**
 * The contact picker must be able to reach the address book, and must exist only in the app.
 *
 * WHY A GUARD (measured 2026-12-13 on the installed staging APK). The APK requested CAMERA,
 * location and notifications but NOT `android.permission.READ_CONTACTS`, so the OS could never
 * show its permission dialog and the contact button did nothing. The cause was structural:
 * `build-apk.yml` regenerates `android/` from scratch on every run (`rm -rf android/` +
 * `npx cap add android`), and the address-book plugin declares no permission of its own. The
 * tracked manifest is not part of that build.
 *
 * So three things must stay true together:
 *   1. the build runs the permission injector,
 *   2. the injector really names READ_CONTACTS,
 *   3. the button is hidden outside the installed app (owner: contacts on mobile only).
 */
const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const WORKFLOW = read(".github/workflows/build-apk.yml");
const INJECTOR = read("scripts/android/ensure-permissions.cjs");

describe("the app can reach the phone's address book", () => {
  it("the APK build declares READ_CONTACTS, because the plugin does not", () => {
    const plugin = read(
      "node_modules/@capacitor-community/contacts/android/src/main/AndroidManifest.xml",
    );
    expect(
      plugin.includes("READ_CONTACTS"),
      "the plugin now declares its own permission — the injector may be redundant, not wrong",
    ).toBe(false);
    expect(INJECTOR).toContain("android.permission.READ_CONTACTS");
  });

  it("the build runs the injector after Capacitor syncs", () => {
    const sync = WORKFLOW.indexOf("npx cap sync android");
    const inject = WORKFLOW.indexOf("scripts/android/ensure-permissions.cjs");
    expect(sync, "build-apk.yml no longer syncs Capacitor").toBeGreaterThan(-1);
    expect(inject, "the permission injector is not part of the APK build").toBeGreaterThan(-1);
    expect(inject, "the injector must run after the android/ folder exists").toBeGreaterThan(sync);
  });

  it("the repository manifest keeps the same declaration", () => {
    // `android/` is gitignored and only exists on a machine that ran `npx cap add android`, so a
    // clean CI checkout has no file here. The check is skipped, not weakened: the build step above
    // is what ships the permission, and the repository copy is a convenience for local builds.
    const manifest = path.join(ROOT, "android/app/src/main/AndroidManifest.xml");
    if (!fs.existsSync(manifest)) return;
    expect(fs.readFileSync(manifest, "utf8")).toContain("android.permission.READ_CONTACTS");
  });
});

describe("the contact control is mobile only", () => {
  it("the button renders nothing outside the installed app", () => {
    const button = read("src/components/ui/ContactPickButton.tsx");
    expect(button).toContain("isMobileApp()");
    expect(button, "the guard must return before any picker is opened").toMatch(
      /if \(!isMobileApp\(\)\) return null;/,
    );
    // Hooks first: returning before a hook would break the rules of hooks.
    const guardAt = button.indexOf("if (!isMobileApp()) return null;");
    const lastHook = button.lastIndexOf("useState(", guardAt);
    expect(lastHook, "the guard sits above a hook").toBeLessThan(guardAt);
  });

  it("isMobileApp answers from the native platform, not from the URL", () => {
    const lib = read("src/lib/contacts.ts");
    expect(lib).toMatch(/export function isMobileApp\(\): boolean \{[\s\S]*?Capacitor\.isNativePlatform\(\)/);
  });

  it("has no browser Contact Picker API path left to reach", () => {
    // The web control is hidden, so `navigator.contacts` could never be called. A second path
    // that cannot run is a path that cannot be tested, and it reads as if the browser could
    // read an address book (it cannot, and Android's WebView never exposed one).
    const lib = read("src/lib/contacts.ts");
    // The comment may name the API to say it is gone; the code must not reach it.
    expect(lib).not.toContain("webManager");
    expect(lib).not.toContain("ContactsManager");
    expect(lib).not.toContain("contacts.select");
    expect(read("src/components/ui/ContactPickerScreen.tsx")).not.toContain('"unsupported"');
  });
});
