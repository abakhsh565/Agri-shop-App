#!/usr/bin/env node
/**
 * Ship HisabPay's own logo in the notification shade.
 *
 * `android/` is gitignored and `build-apk.yml` regenerates it with `npx cap add android` on every
 * run, so a drawable committed into the repository can never reach the APK: the folder that gets
 * built is a fresh Capacitor template. The icon therefore has to be injected here, the same way
 * the manifest permissions and the signing config are.
 *
 * Three files make the brand real:
 *
 *   res/drawable/ic_stat_agrishop.xml   the alpha-mask glyph Android draws in the status bar
 *   res/values/colors.xml               `notification_accent`, the tint behind it
 *   AndroidManifest.xml                 the two `com.google.firebase.messaging` defaults, so a
 *                                       push that does not name an icon/colour still gets ours
 *
 * The send-push edge function already names `ic_stat_agrishop` and `#1F7A4D` in its payload; the
 * manifest defaults cover every notification sent from elsewhere (FCM console, other functions).
 *
 * The script is idempotent and fails loudly when the manifest shape is not what it expects, so a
 * Capacitor upgrade cannot silently produce an APK that falls back to Firebase's bell.
 */
const fs = require("node:fs");
const path = require("node:path");

const root = process.cwd();
const androidApp = path.join(root, "android", "app");
const resDir = path.join(androidApp, "src", "main", "res");
const manifestPath = path.join(androidApp, "src", "main", "AndroidManifest.xml");

const ICON_NAME = "ic_stat_agrishop";
const COLOR_NAME = "notification_accent";

function readTracked(relative) {
  const file = path.join(root, "resources", "push", relative);
  if (!fs.existsSync(file)) {
    throw new Error(`Missing tracked push resource: resources/push/${relative}`);
  }
  return fs.readFileSync(file, "utf8");
}

function write(relative, contents) {
  const file = path.join(resDir, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents, "utf8");
  console.log(`wrote ${path.relative(root, file)}`);
}

// ─── drawable ────────────────────────────────────────────────────────────────
write(`drawable/${ICON_NAME}.xml`, readTracked(`${ICON_NAME}.xml`));

// ─── colour ──────────────────────────────────────────────────────────────────
// The generated template has no colors.xml, but a future template might: keep any other colours
// and add (or replace) only this one, rather than overwriting a file someone else owns.
const colorsPath = path.join(resDir, "values", "colors.xml");
let colors = fs.existsSync(colorsPath) ? fs.readFileSync(colorsPath, "utf8") : null;
const accentValue = /<color\s+name="notification_accent"[^>]*>([^<]+)<\/color>/.exec(
  readTracked("notification-colors.xml"),
)[1];
if (colors === null) {
  write("values/colors.xml", readTracked("notification-colors.xml"));
} else if (colors.includes(`name="${COLOR_NAME}"`)) {
  colors = colors.replace(
    new RegExp(`(<color\\s+name="${COLOR_NAME}"[^>]*>)[^<]*(</color>)`),
    `$1${accentValue}$2`,
  );
  fs.writeFileSync(colorsPath, colors, "utf8");
  console.log(`updated ${path.relative(root, colorsPath)}`);
} else {
  colors = colors.replace(
    "</resources>",
    `    <color name="${COLOR_NAME}">${accentValue}</color>\n</resources>`,
  );
  fs.writeFileSync(colorsPath, colors, "utf8");
  console.log(`updated ${path.relative(root, colorsPath)}`);
}

// ─── manifest ────────────────────────────────────────────────────────────────
if (!fs.existsSync(manifestPath)) {
  throw new Error("android/app/src/main/AndroidManifest.xml is missing — run `npx cap add android` first");
}
let manifest = fs.readFileSync(manifestPath, "utf8");

/**
 * Replace an existing value or insert a new `<meta-data>` as the last child of `<application>`.
 * `android:value`/`android:resource` is part of the matched element, so an entry written by an
 * older run (or by hand) is corrected rather than duplicated.
 */
function upsertMetaData(name, attribute, value) {
  const existing = new RegExp(
    `<meta-data\\s+android:name="${name.replace(/\./g, "\\.")}"[\\s\\S]*?/>`,
  );
  const entry = `        <meta-data\n            android:name="${name}"\n            android:${attribute}="${value}" />`;
  if (existing.test(manifest)) {
    manifest = manifest.replace(existing, entry.trimStart());
    return "updated";
  }
  const applicationClose = manifest.lastIndexOf("</application>");
  if (applicationClose === -1) {
    throw new Error("AndroidManifest.xml has no </application> to insert the push defaults into");
  }
  manifest =
    manifest.slice(0, applicationClose).replace(/\s*$/, "\n") +
    entry +
    "\n    " +
    manifest.slice(applicationClose);
  return "added";
}

const iconResult = upsertMetaData(
  "com.google.firebase.messaging.default_notification_icon",
  "resource",
  `@drawable/${ICON_NAME}`,
);
const colorResult = upsertMetaData(
  "com.google.firebase.messaging.default_notification_color",
  "resource",
  `@color/${COLOR_NAME}`,
);
fs.writeFileSync(manifestPath, manifest, "utf8");
console.log(
  `push defaults ${iconResult}/${colorResult} in ${path.relative(root, manifestPath)}`,
);
