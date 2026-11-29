#!/usr/bin/env node
/**
 * The OTA deployment gate — publish, verify, and roll back if verification fails.
 *
 * WHY A SINGLE COMMAND. `publish.mjs` can succeed while the thing it published is useless: an upload
 * can return 200 for bytes the manifest will never offer, an active row can point at the other
 * environment's bucket, or the edge function can be missing its channel. Those are exactly the states
 * that leave installed phones stranded. Splitting "publish" and "verify" across two YAML steps makes
 * the second optional in practice — a workflow edited later can drop it. One command that does both,
 * exits non-zero, and *undoes* the publish is the gate.
 *
 * WHAT IT REFUSES BEFORE PUBLISHING
 *   · a channel that disagrees with the environment (publish.mjs enforces it too);
 *   · a production publish without `--confirm-production`;
 *   · a native bump: if this bundle needs a higher `versionCode` than the bundle the channel already
 *     serves, no installed APK can install it — the manifest would answer NATIVE_TOO_OLD forever. That
 *     is an APK release, not an OTA release, and the gate says so instead of publishing nothing
 *     visible. Re-run with `--apk-released` once the new APK is distributed.
 *
 * WHAT IT DOES ON FAILURE
 *   Puts the channel back on the bundle it served before this run (`--rollback`). A failed
 *   verification therefore leaves phones on the last known-good bundle rather than on a half-published
 *   one. If there is no previous bundle, it says so plainly and exits non-zero.
 *
 * USAGE
 *   node scripts/ota/gate.mjs --env staging --version 1.1.49 --activate
 *   node scripts/ota/gate.mjs --env production --confirm-production --version 1.2.0 --activate
 *
 * ENVIRONMENT
 *   OTA_SUPABASE_URL, OTA_SERVICE_ROLE_KEY, OTA_ANON_KEY   this environment's own credentials.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  OtaGateError,
  channelFor,
  readActiveBundle,
  verifyChannel,
} from './verify.mjs';

const note = (message) => console.log(`[ota:gate] ${message}`);
const fail = (message) => {
  throw new OtaGateError(message);
};

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) args[key] = true;
    else {
      args[key] = next;
      index += 1;
    }
  }
  return args;
}

function packageJson() {
  return JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
}

function runPublisher(args) {
  const cli = path.join(process.cwd(), 'scripts/ota/publish.mjs');
  const result = spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit' });
  return result.status === 0;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const environment = String(args.env ?? '').trim().toLowerCase();
  const channel = channelFor(environment);

  const url = String(process.env.OTA_SUPABASE_URL ?? args.url ?? '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(url)) fail('set OTA_SUPABASE_URL to this environment\'s https project URL');
  const key = String(process.env.OTA_SERVICE_ROLE_KEY ?? '').trim();
  if (!key) fail('set OTA_SERVICE_ROLE_KEY — the gate cannot verify a ledger it cannot read');
  const anonKey = String(process.env.OTA_ANON_KEY ?? '').trim() || null;
  const manifestUrl = String(args['manifest-url'] ?? `${url}/functions/v1/ota-manifest`).trim();

  if (environment === 'production' && args['confirm-production'] !== true) {
    fail('publishing to production requires --confirm-production');
  }

  const version = String(args.version ?? packageJson().version);
  const nativeMin = Number(args['native-min'] ?? packageJson().nativeVersion ?? 1);
  if (!Number.isInteger(nativeMin) || nativeMin < 1) fail('the native floor must be a positive integer');

  /** The bundle this channel served before this run — read first, so it is known even if publish fails. */
  const previous = await readActiveBundle({ url, key, channel });
  if (previous) {
    note(`the ${channel} channel currently serves ${previous.version} (native_min ${previous.native_min})`);
  } else {
    note(`the ${channel} channel has no active bundle yet`);
  }

  /**
   * A NATIVE CHANGE IS A NEW APK, AND SAYING SO IS THE POINT.
   *
   * `native_min` is the shell's `versionCode`. Raising it above the active bundle's floor means the
   * bundle calls native code the installed APK does not have: `ota_manifest` answers NATIVE_TOO_OLD,
   * so publishing would look successful while reaching nobody. This repository bumps `nativeVersion`
   * in package.json (stamped into gradle by `scripts/ota/stamp-native-version.mjs`) exactly when the
   * native shell changes, so that bump is the signal.
   */
  if (previous && nativeMin > Number(previous.native_min) && args['apk-released'] !== true) {
    fail(
      `NATIVE CHANGE REQUIRES A NEW APK. This bundle declares native_min ${nativeMin}, but the bundle ` +
        `installed phones can run declares ${previous.native_min}; the manifest would answer ` +
        `NATIVE_TOO_OLD and offer nothing. Build and distribute an APK with versionCode ${nativeMin} ` +
        `(.github/workflows/build-apk.yml stamps it from package.json nativeVersion), then re-run this ` +
        `gate with --apk-released. Nothing was published.`,
    );
  }

  const publishArgs = [
    '--env',
    environment,
    '--version',
    version,
    '--native-min',
    String(nativeMin),
    '--activate',
  ];
  if (environment === 'production') publishArgs.push('--confirm-production');
  if (typeof args.notes === 'string') publishArgs.push('--notes', args.notes);

  note(`publishing ${version} to ${channel} (native_min ${nativeMin})`);
  if (!runPublisher(publishArgs)) {
    // publish.mjs exits non-zero before touching the active row in all but a handful of paths; if it
    // got far enough to supersede the old bundle, put it back.
    await recover(url, key, channel, previous, version, environment, args);
    fail('publishing failed — the deployment is not complete');
  }

  try {
    const evidence = await verifyChannel({
      environment,
      url,
      key,
      anonKey,
      version,
      manifestUrl,
      previousVersion: previous?.version ?? null,
    });
    note(`✓ ${channel} ${version} published and verified end to end`);
    console.log(
      `[ota:gate] evidence channel=${evidence.channel} version=${evidence.version} ` +
        `native_min=${evidence.nativeMin} bytes=${evidence.sizeBytes} sha256=${evidence.checksum} ` +
        `refused=${evidence.foreignChannel}`,
    );
    return;
  } catch (error) {
    note(`verification failed: ${error?.message ?? error}`);
    await recover(url, key, channel, previous, version, environment, args);
    throw error;
  }
}

/** Put the channel back on the bundle it served before this run, then report what happened. */
async function recover(url, key, channel, previous, attemptedVersion, environment, args) {
  if (args['no-rollback'] === true) {
    note('rollback skipped (--no-rollback); the channel may be left on the failed bundle');
    return;
  }

  let active = null;
  try {
    active = await readActiveBundle({ url, key, channel });
  } catch {
    active = null;
  }
  if (previous && active?.version === previous.version) {
    note(`the ${channel} channel still serves ${previous.version}; nothing to roll back`);
    return;
  }

  if (!previous) {
    note(
      `no previous bundle on ${channel} to roll back to — ${attemptedVersion} stays published. ` +
        'Fix the verification failure before the next deploy.',
    );
    return;
  }

  note(`rolling ${channel} back to ${previous.version}`);
  const rollbackArgs = ['--env', environment, '--rollback', previous.version];
  if (environment === 'production') rollbackArgs.push('--confirm-production');
  if (!runPublisher(rollbackArgs)) {
    note(`ROLLBACK FAILED — ${channel} may be serving ${attemptedVersion}. Run: node scripts/ota/publish.mjs --env ${environment} --rollback ${previous.version}`);
    return;
  }

  const restored = await readActiveBundle({ url, key, channel }).catch(() => null);
  if (restored?.version === previous.version) note(`✓ ${channel} is back on ${previous.version}`);
  else note(`ROLLBACK UNVERIFIED — check the ${channel} ledger before the next deploy`);
}

main().catch((error) => {
  console.error(`[ota:gate] ${error?.message ?? error}`);
  process.exit(1);
});
