/**
 * otaDelivery — an OTA deployment must publish, verify and roll back as one gate, and the app must
 * tell its owner that an update is ready.
 *
 * WHY THIS EXISTS. The 1.1.0–1.1.47 incident was not a bug in the updater; it was a pipeline that
 * could publish a bundle nobody could take, and nothing failed. So the properties that made it
 * invisible are asserted here, against the files that implement them:
 *
 *   1. Both environment deploys publish through `scripts/ota/gate.mjs` — publish, verify, roll back.
 *   2. The gate runs before the deploy reports success, and production's OTA step is not an optional
 *      input that defaults to off.
 *   3. Each environment uses only its own project credentials, and verification probes the other
 *      channel expecting a 403.
 *   4. A native bump is refused unless the APK is already released, because a bundle above the
 *      installed `versionCode` is offered to nobody.
 *   5. The app downloads, announces, and applies the update on a tap; Settings shows the version that
 *      is actually running.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'vitest';

const ROOT = process.cwd();
const read = (relative: string) => readFileSync(join(ROOT, relative), 'utf8');

/** One `- name:` step of a workflow, up to the next step — so a value cannot be in the wrong step. */
function step(yaml: string, name: string): string {
  const start = yaml.indexOf(`- name: ${name}`);
  if (start < 0) throw new Error(`no step named "${name}"`);
  const next = yaml.indexOf('\n      - name:', start);
  return yaml.slice(start, next < 0 ? yaml.length : next);
}

const staging = read('.github/workflows/deploy-staging.yml');
const production = read('.github/workflows/deploy-production.yml');
const gate = read('scripts/ota/gate.mjs');
const verify = read('scripts/ota/verify.mjs');
const publisher = read('scripts/ota/publish.mjs');
const ota = read('src/lib/ota.ts');
const prompt = read('src/components/ui/UpdatePrompt.tsx');
const settings = read('src/pages/admin/settings/AdminSettingsPage.tsx');
const i18n = read('src/lib/i18n.ts');

describe('both environment deploys publish through the OTA gate', () => {
  test('staging gates publish, verification and rollback in one step', () => {
    const gateStep = step(staging, 'OTA gate — publish, verify, roll back on failure');
    expect(gateStep).toMatch(/node scripts\/ota\/gate\.mjs --env staging/);
    expect(gateStep).toMatch(/--activate/);
  });

  test('production gates publish, verification and rollback in one step', () => {
    const gateStep = step(production, 'OTA gate — publish, verify, roll back on failure');
    expect(gateStep).toMatch(/node scripts\/ota\/gate\.mjs --env production/);
    expect(gateStep).toMatch(/--confirm-production/);
  });

  test('the manual publish workflow also goes through the gate', () => {
    expect(read('.github/workflows/publish-ota.yml')).toMatch(/node scripts\/ota\/gate\.mjs/);
  });

  test('the gate runs before the deployment reports its URL', () => {
    const publish = staging.indexOf('node scripts/ota/gate.mjs --env staging');
    const report = staging.indexOf('Report the live staging URL');
    expect(publish).toBeGreaterThan(-1);
    expect(report).toBeGreaterThan(publish);
  });

  test('production OTA is automatic on a real deployment, not an opt-in input', () => {
    expect(production).not.toMatch(/inputs\.publish_ota/);
    const gateStep = step(production, 'OTA gate — publish, verify, roll back on failure');
    expect(gateStep).toMatch(/steps\.mode\.outputs\.required == '1'/);
    expect(production).toMatch(/echo "required=\$required" >> "\$GITHUB_OUTPUT"/);
  });

  test('the production gate step fails the job when OTA publishing fails', () => {
    const gateStep = step(production, 'OTA gate — publish, verify, roll back on failure');
    // No `continue-on-error` and no `|| true`: a red gate is a red deployment.
    expect(gateStep).not.toMatch(/continue-on-error|\|\| true/);
    expect(gateStep).toMatch(/exit 1/);
  });
});

describe('the environments cannot publish into each other', () => {
  test('staging uses the QA project only', () => {
    expect(staging).toMatch(/QA_SUPABASE_URL/);
    expect(staging).not.toMatch(/PROD_SUPABASE_/);
  });

  test('production uses the production project only', () => {
    expect(production).toMatch(/PROD_SUPABASE_URL/);
    expect(production).not.toMatch(/QA_SUPABASE_/);
  });

  test('verification asks each project for the other channel and requires a refusal', () => {
    expect(verify).toMatch(/export function foreignChannel/);
    expect(verify).toMatch(/channel === 'production' \? 'staging' : 'production'/);
    expect(verify).toMatch(/crossing\.status === 403/);
    expect(verify).toMatch(/CHANNEL_NOT_SERVED/);
  });

  test('the active bundle must live under its own channel prefix', () => {
    expect(verify).toMatch(/storage\/v1\/object\/public\/\$\{BUCKET\}\/\$\{channel\}\//);
  });
});

describe('integrity, compatibility and rollback are enforced', () => {
  test('the downloaded artifact is re-hashed against the ledger', () => {
    expect(verify).toMatch(/createHash\('sha256'\)/);
    expect(verify).toMatch(/checksum === row\.checksum/);
    expect(verify).toMatch(/bytes\.length === Number\(row\.size_bytes\)/);
  });

  test('the manifest must offer the bundle, then answer UP_TO_DATE and NATIVE_TOO_OLD', () => {
    expect(verify).toMatch(/offered\.body\?\.update === true/);
    expect(verify).toMatch(/UP_TO_DATE/);
    expect(verify).toMatch(/NATIVE_TOO_OLD/);
  });

  test('a native bump is refused unless the new APK is already released', () => {
    expect(gate).toMatch(/NATIVE CHANGE REQUIRES A NEW APK/);
    expect(gate).toMatch(/apk-released/);
    expect(gate).toMatch(/nativeMin > Number\(previous\.native_min\)/);
  });

  test('a failed verification rolls the channel back to the previous bundle', () => {
    expect(gate).toMatch(/async function recover/);
    expect(gate).toMatch(/--rollback/);
    expect(gate).toMatch(/await recover\(/);
    const verifyIdx = gate.indexOf('await verifyChannel(');
    const recoverIdx = gate.indexOf('await recover(url, key, channel, previous, version, environment, args)', verifyIdx);
    expect(recoverIdx).toBeGreaterThan(verifyIdx);
  });

  test('the publisher still refuses a bundle that cannot check for its own updates', () => {
    expect(publisher).toMatch(/assertBundleCanUpdate\(files\)/);
  });
});

describe('the app announces and applies an available update', () => {
  test('an available offer becomes an announced, ready update', () => {
    expect(ota).toMatch(/status: 'idle' \| 'checking' \| 'ready' \| 'failed'/);
    expect(ota).toMatch(/AVAILABLE:/);
    expect(ota).toMatch(/setUpdateState\(\{ status: 'ready'/);
    expect(ota).toMatch(/export function subscribeToOtaUpdates/);
  });

  test('nothing is downloaded or installed until the person taps Update Now', () => {
    // Both `set()` and `next()` let the plugin reload, which replaces the prompt on screen.
    expect(ota).not.toMatch(/updater\.next\(/);
    const checkStart = ota.indexOf('export async function checkForUpdate(');
    const applyStart = ota.indexOf('export async function applyOtaUpdate');
    expect(checkStart).toBeGreaterThan(-1);
    expect(applyStart).toBeGreaterThan(checkStart);
    // The launch check only records the offer; the download lives in the apply path.
    expect(ota.slice(checkStart, applyStart)).not.toMatch(/updater\.download\(/);
    expect(ota.slice(applyStart)).toMatch(/CapacitorUpdater\.download\(offer\)/);
    expect(ota.slice(applyStart)).toMatch(/CapacitorUpdater\.set\(\{ id: bundle\.id \}\)/);
  });

  test('Update Now fetches and restarts onto the offered bundle', () => {
    expect(ota).toMatch(/export async function applyOtaUpdate/);
    expect(ota).toMatch(/CapacitorUpdater\.download\(offer\)/);
    expect(ota).toMatch(/CapacitorUpdater\.set\(\{ id: bundle\.id \}\)/);
  });

  test('the prompt shows the required sentence and calls the apply path', () => {
    expect(prompt).toMatch(/t\("ota\.updateAvailable"\)/);
    expect(prompt).toMatch(/applyOtaUpdate\(\)/);
    expect(prompt).toMatch(/data-testid="ota-update-now"/);
  });

  test('the notification and its action exist in both languages', () => {
    for (const key of ['ota.updateAvailable', 'ota.updateNow', 'ota.updating', 'ota.version']) {
      const occurrences = i18n.split(`"${key}"`).length - 1;
      expect(occurrences, `${key} must be translated in English and Urdu`).toBe(2);
    }
    expect(i18n).toMatch(/"ota\.updateAvailable":\s+"New update available\. Please update your app\."/);
  });

  test('Settings shows the bundle that is actually running', () => {
    expect(settings).toMatch(/runningBundleVersion\(\)/);
    expect(settings).toMatch(/settings\.versionFooter", \{ version: bundleVersion \?\? APP_VERSION \}/);
    expect(settings).toMatch(/checkForUpdateNow/);
  });
});
