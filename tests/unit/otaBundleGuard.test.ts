/**
 * otaBundleGuard — a published bundle must be able to ask for its own successor.
 *
 * WHY THIS EXISTS. `src/lib/ota.ts` folds `VITE_OTA_MANIFEST_URL` into the JavaScript at build
 * time. When the variable is missing, the whole update path is dead code: the check never runs, so
 * it never fails, and the first bundle a phone installs is also its last. That is exactly what
 * happened to 1.1.0–1.1.47 on the staging channel — the deploy built and published them without
 * the variable, so every install that took one could never be reached by the next one.
 *
 * The failure is invisible by construction (a bundle that does not check looks like a bundle that
 * is up to date), so it is asserted in three places instead of remembered:
 *
 *   1. Each workflow that publishes a bundle builds it with the channel and the manifest URL of
 *      its own environment.
 *   2. The staging deploy proves the built output actually carries the URL before publishing.
 *   3. The publisher refuses bytes that carry no manifest URL, whichever build produced them.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, test } from 'vitest';

const ROOT = process.cwd();
const workflow = (name: string) => readFileSync(join(ROOT, '.github/workflows', name), 'utf8');

/** One `- name:` step of a workflow, up to the next step — so a value cannot be in the wrong step. */
function step(yaml: string, name: string): string {
  const start = yaml.indexOf(`- name: ${name}`);
  if (start < 0) throw new Error(`no step named "${name}"`);
  const next = yaml.indexOf('\n      - name:', start);
  return yaml.slice(start, next < 0 ? yaml.length : next);
}

const MANIFEST = /VITE_OTA_MANIFEST_URL: .*\/functions\/v1\/ota-manifest/;

const staging = workflow('deploy-staging.yml');
const production = workflow('deploy-production.yml');
const apk = workflow('build-apk.yml');
const publisher = readFileSync(join(ROOT, 'scripts/ota/publish.mjs'), 'utf8');

describe('the build that is published carries its own channel and manifest', () => {
  test('the staging bundle is built for the staging channel', () => {
    const build = step(staging, 'Build the staging bundle (VITE_APP_ENV=staging)');
    expect(build).toMatch(/VITE_OTA_CHANNEL: staging/);
    expect(build).toMatch(MANIFEST);
  });

  test('the production OTA bundle is built for the production channel', () => {
    const build = step(production, 'Build the production web bundle (VITE_APP_ENV=production)');
    expect(build).toMatch(/VITE_OTA_CHANNEL: production/);
    expect(build).toMatch(MANIFEST);
  });

  test('the APK that installs the shell carries the same values', () => {
    const build = step(apk, 'Build Web App');
    expect(build).toMatch(/VITE_OTA_CHANNEL: staging/);
    expect(build).toMatch(MANIFEST);
  });
});

describe('the staging deploy proves the bundle can update before publishing it', () => {
  test('the built output is searched for the manifest URL', () => {
    expect(staging).toMatch(/grep -rqF "\$OTA_MANIFEST_URL" dist\/assets/);
    expect(staging).toMatch(/could never update/);
  });

  test('that proof runs after the build and before the publisher', () => {
    const check = staging.indexOf('The built bundle must be able to check for its own updates');
    const build = staging.indexOf('Build the staging bundle (VITE_APP_ENV=staging)');
    const publish = staging.indexOf('node scripts/ota/publish.mjs --env staging');
    expect(build).toBeGreaterThan(-1);
    expect(check).toBeGreaterThan(build);
    expect(publish).toBeGreaterThan(check);
  });
});

describe('the publisher refuses a bundle that cannot update', () => {
  test('it checks the zipped files for the manifest URL', () => {
    expect(publisher).toMatch(/function assertBundleCanUpdate\(files\)/);
    expect(publisher).toMatch(/\/functions\/v1\/ota-manifest/);
  });

  test('the check runs before any bytes are zipped or uploaded', () => {
    const check = publisher.indexOf('assertBundleCanUpdate(files)');
    const zip = publisher.indexOf('new ZipArchive(');
    expect(check).toBeGreaterThan(-1);
    expect(zip).toBeGreaterThan(check);
  });
});
