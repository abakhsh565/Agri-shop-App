/**
 * ensure-permissions.cjs — put the permissions the app needs into the APK's manifest.
 *
 * WHY THIS EXISTS (measured 2026-12-13, on the installed staging APK).
 * `build-apk.yml` does `rm -rf android/` and `npx cap add android` on every run, so the manifest
 * that ships is the one Capacitor generates — not the tracked `android/app/src/main/AndroidManifest.xml`
 * (that folder is gitignored, so CI never sees it). The installed app requests CAMERA, location,
 * RECORD_AUDIO, POST_NOTIFICATIONS and biometrics, because those plugins declare their own
 * permissions, but it did **not** request `android.permission.READ_CONTACTS`:
 *
 *     adb shell dumpsys package com.agrishop.app → requested permissions: … no READ_CONTACTS
 *
 * `@capacitor-community/contacts` ships an empty manifest, so nothing adds it. Without the
 * permission the OS can never show its dialog, `requestPermissions()` fails, and the contact
 * button does nothing — the bug the owner reported.
 *
 * This script is idempotent: it adds only the lines that are missing, right after `<manifest …>`.
 */
const { readFileSync, writeFileSync, existsSync } = require("node:fs");
const { resolve } = require("node:path");

const MANIFEST = resolve("android/app/src/main/AndroidManifest.xml");

/**
 * Permissions the APP must ask for itself, because no plugin declares them.
 * Keep this list short: a permission that nobody uses is a review flag in the Play Console.
 */
const REQUIRED = [
  // The contact picker and the address-book screen (src/lib/contacts.ts).
  "android.permission.READ_CONTACTS",
];

function main() {
  if (!existsSync(MANIFEST)) {
    console.error(`[android] ${MANIFEST} not found — run "npx cap add android" first.`);
    process.exit(1);
  }
  const before = readFileSync(MANIFEST, "utf8");
  const missing = REQUIRED.filter(
    (permission) => !before.includes(`android:name="${permission}"`),
  );
  if (missing.length === 0) {
    console.log("[android] every required permission is already declared.");
    return;
  }
  const lines = missing.map(
    (permission) => `    <uses-permission android:name="${permission}" />`,
  );
  // After the opening tag, before any element: `<manifest … >` may span lines.
  const after = before.replace(/(<manifest\b[^>]*>)/, `$1\n${lines.join("\n")}`);
  if (after === before) {
    console.error("[android] could not find the <manifest> tag; refusing to guess.");
    process.exit(1);
  }
  writeFileSync(MANIFEST, after, "utf8");
  console.log(`[android] declared: ${missing.join(", ")}`);
}

main();
