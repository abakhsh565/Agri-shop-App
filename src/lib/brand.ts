/**
 * The product's own name and version, in one place.
 *
 * These appear in the settings footer (app version under the copyright) and were literals
 * in two screens before — one more place for a release to disagree with itself. The name
 * matches what the shell already advertises (`index.html` apple-mobile-web-app-title,
 * the receipt footer), so nothing new is being invented here.
 *
 * The version follows `package.json`'s `version` (1.1.0). It is only the fallback: on a phone
 * the footer prints the OTA bundle that is actually running, because an update can replace every
 * screen while this compiled constant stays put.
 */
export const APP_NAME = "HisabPay";
export const APP_VERSION = "1.1.0";
