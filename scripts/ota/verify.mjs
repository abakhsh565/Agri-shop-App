#!/usr/bin/env node
/**
 * Verify that a channel serves exactly what its ledger says — and that the environment boundary holds.
 *
 * WHAT THIS IS. The second half of the deployment gate (`scripts/ota/gate.mjs`). Publishing a bundle
 * proves only that an upload returned 200. It does not prove that an installed app can *get* it, that
 * the bytes it will download are the bytes that were recorded, or that this project refuses the other
 * environment's channel. Each of those has a way of failing silently, so each is asserted here:
 *
 *   · the ledger has exactly one active bundle on this channel, and it is the version just published;
 *   · the active bundle lives under this channel's own storage prefix (`ota-bundles/<channel>/…`),
 *     so a staging row can never point at production code;
 *   · downloading the whole object reproduces the recorded sha256 and byte count — the plugin verifies
 *     this checksum before swapping the WebView, so a mismatch here would be a bundle every phone
 *     rejects (or, worse, one the ledger misdescribes);
 *   · `ota-manifest` offers it to an older install, answers `UP_TO_DATE` to an install already on it,
 *     answers `NATIVE_TOO_OLD` to a shell below `native_min`, and refuses the *other* environment's
 *     channel with 403 `CHANNEL_NOT_SERVED`.
 *
 * The last one is what "staging and production are isolated" means as a test rather than a promise:
 * the staging project must refuse `production`, and the production project must refuse `staging`.
 *
 * USAGE
 *   node scripts/ota/verify.mjs --env staging --version 1.1.48 --previous 1.1.47
 *   node scripts/ota/verify.mjs --env production --version 1.2.0 --previous 1.1.48
 *
 * ENVIRONMENT
 *   OTA_SUPABASE_URL / --url          the environment's own project URL
 *   OTA_SERVICE_ROLE_KEY / --key-file the service-role key (never printed)
 *   OTA_ANON_KEY / --anon-key         the anon key the app itself calls the manifest with
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

export const CHANNEL_BY_ENV = { development: 'dev', staging: 'staging', production: 'production' };
const BUCKET = 'ota-bundles';
const VERSION_PATTERN = /^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$/;
const CHECKSUM_PATTERN = /^[0-9a-f]{64}$/;

export class OtaGateError extends Error {}

const note = (message) => console.log(`[ota:verify] ${message}`);
const auth = (key) => ({ apikey: key, Authorization: `Bearer ${key}` });

function assert(condition, message) {
  if (!condition) throw new OtaGateError(message);
}

/** The one channel an environment may own. There is deliberately no override. */
export function channelFor(environment) {
  const channel = CHANNEL_BY_ENV[String(environment ?? '').trim().toLowerCase()];
  if (!channel) {
    throw new OtaGateError(
      `unknown environment "${environment}" — expected one of ${Object.keys(CHANNEL_BY_ENV).join(', ')}`,
    );
  }
  return channel;
}

/** The channel this project must refuse: the opposite environment, as far as a deploy is concerned. */
export function foreignChannel(channel) {
  return channel === 'production' ? 'staging' : 'production';
}

export async function readActiveBundle({ url, key, channel }) {
  const response = await fetch(
    `${url}/rest/v1/ota_bundles?channel=eq.${channel}&status=eq.active&select=*`,
    { headers: auth(key) },
  );
  if (!response.ok) {
    const body = (await response.text()).slice(0, 400);
    if (response.status === 404 || /ota_bundles/i.test(body) && /does not exist|not find/i.test(body)) {
      throw new OtaGateError(
        `the ${channel} bundle ledger does not exist in ${url} — apply migration 0334 to this environment ` +
          `before deploying, because an OTA-gated deployment cannot succeed without it (HTTP ${response.status}: ${body})`,
      );
    }
    throw new OtaGateError(`reading the ${channel} ledger failed — HTTP ${response.status}: ${body}`);
  }
  const rows = await response.json();
  return Array.isArray(rows) && rows.length ? rows[0] : null;
}

async function askManifest(manifestUrl, key, body) {
  const response = await fetch(manifestUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(key ? { apikey: key } : {}) },
    body: JSON.stringify(body),
  });
  let parsed = null;
  try {
    parsed = await response.json();
  } catch {
    parsed = null;
  }
  return { status: response.status, body: parsed };
}

/**
 * Everything the gate asserts about one channel, in the order that finds the cheapest failure first.
 * Returns the evidence the workflow prints, so the run summary is a measurement rather than a claim.
 */
export async function verifyChannel({
  environment,
  url,
  key,
  anonKey,
  version,
  manifestUrl,
  previousVersion = null,
}) {
  const channel = channelFor(environment);
  assert(VERSION_PATTERN.test(String(version)), `"${version}" is not a version`);

  const row = await readActiveBundle({ url, key, channel });
  assert(row, `the ${channel} channel has no active bundle after publishing ${version}`);
  assert(row.version === version, `the ${channel} channel serves ${row.version}, not ${version}`);
  assert(
    CHECKSUM_PATTERN.test(String(row.checksum)),
    `the ${channel} ledger records no sha256 for ${version}`,
  );
  assert(Number(row.size_bytes) > 0, `the ${channel} ledger records no size for ${version}`);
  assert(
    String(row.url).startsWith(`${url}/storage/v1/object/public/${BUCKET}/${channel}/`),
    `the active ${channel} bundle is not under this channel's own bucket prefix — ${row.url}`,
  );

  const download = await fetch(row.url);
  assert(download.ok, `the active ${channel} bundle is not downloadable — HTTP ${download.status}`);
  const bytes = Buffer.from(await download.arrayBuffer());
  const checksum = crypto.createHash('sha256').update(bytes).digest('hex');
  assert(
    checksum === row.checksum,
    `the downloaded bundle does not match the ledger (ledger ${row.checksum}, download ${checksum})`,
  );
  assert(
    bytes.length === Number(row.size_bytes),
    `the downloaded bundle is ${bytes.length} bytes, the ledger says ${row.size_bytes}`,
  );
  note(`artifact ${version} — ${bytes.length} bytes, sha256 ${checksum}`);

  const nativeMin = Number(row.native_min);
  assert(Number.isInteger(nativeMin) && nativeMin >= 1, 'the ledger records no native floor');
  const target = manifestUrl || `${url}/functions/v1/ota-manifest`;
  const manifestKey = anonKey || key;

  const offered = await askManifest(target, manifestKey, {
    channel,
    nativeVersion: nativeMin,
    current: previousVersion || '0.0.0',
    platform: 'android',
  });
  assert(
    offered.status === 200,
    `the ${channel} manifest answered HTTP ${offered.status} — ${JSON.stringify(offered.body).slice(0, 200)}`,
  );
  assert(
    offered.body?.update === true,
    `the ${channel} manifest does not offer ${version} to an older install — ${JSON.stringify(offered.body)}`,
  );
  assert(
    offered.body.version === version,
    `the ${channel} manifest offers ${offered.body.version}, not ${version}`,
  );
  assert(
    offered.body.checksum === row.checksum,
    `the manifest and the ledger disagree about the checksum for ${version}`,
  );
  assert(offered.body.url === row.url, `the manifest and the ledger disagree about the URL for ${version}`);
  note(`manifest offers ${version} to ${previousVersion || '0.0.0'} on ${channel}`);

  const upToDate = await askManifest(target, manifestKey, {
    channel,
    nativeVersion: nativeMin,
    current: version,
    platform: 'android',
  });
  assert(
    upToDate.body?.update === false && upToDate.body?.reason === 'UP_TO_DATE',
    `an install already on ${version} is not told UP_TO_DATE — ${JSON.stringify(upToDate.body)}`,
  );
  note(`manifest answers UP_TO_DATE to ${version}`);

  if (nativeMin > 1) {
    const tooOld = await askManifest(target, manifestKey, {
      channel,
      nativeVersion: nativeMin - 1,
      current: '0.0.0',
      platform: 'android',
    });
    assert(
      tooOld.body?.update === false && tooOld.body?.reason === 'NATIVE_TOO_OLD',
      `a shell below native ${nativeMin} is not refused with NATIVE_TOO_OLD — ${JSON.stringify(tooOld.body)}`,
    );
    note(`manifest refuses a versionCode ${nativeMin - 1} shell with NATIVE_TOO_OLD`);
  }

  const other = foreignChannel(channel);
  const crossing = await askManifest(target, manifestKey, {
    channel: other,
    nativeVersion: nativeMin,
    current: '0.0.0',
    platform: 'android',
  });
  assert(
    crossing.status === 403 && crossing.body?.error === 'CHANNEL_NOT_SERVED',
    `this ${environment} project served the "${other}" channel (HTTP ${crossing.status}). ` +
      `The environments are not isolated; check OTA_ALLOWED_CHANNELS on this project.`,
  );
  note(`this project refuses "${other}" with 403 CHANNEL_NOT_SERVED`);

  return {
    channel,
    version,
    checksum,
    sizeBytes: bytes.length,
    nativeMin,
    url: row.url,
    previousVersion: previousVersion || null,
    foreignChannel: other,
  };
}

function readServiceKey(args) {
  if (args['key-file']) {
    const file = String(args['key-file']);
    if (!fs.existsSync(file)) throw new OtaGateError(`--key-file ${file} does not exist`);
    return fs.readFileSync(file, 'utf8').trim();
  }
  return String(process.env.OTA_SERVICE_ROLE_KEY ?? '').trim();
}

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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const url = String(args.url ?? process.env.OTA_SUPABASE_URL ?? '').replace(/\/+$/, '');
  if (!/^https:\/\//.test(url)) throw new OtaGateError('set OTA_SUPABASE_URL (or --url) to an https project URL');
  const key = readServiceKey(args);
  if (!key) throw new OtaGateError('set OTA_SERVICE_ROLE_KEY or pass --key-file (never commit the key)');

  const evidence = await verifyChannel({
    environment: String(args.env ?? ''),
    url,
    key,
    anonKey: String(args['anon-key'] ?? process.env.OTA_ANON_KEY ?? '').trim() || null,
    version: String(args.version ?? ''),
    manifestUrl: String(args['manifest-url'] ?? '').trim() || null,
    previousVersion: args.previous ? String(args.previous) : null,
  });

  console.log(JSON.stringify(evidence));
  note(`✓ ${evidence.channel} ${evidence.version} verified end to end`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`[ota:verify] ${error?.message ?? error}`);
    process.exit(1);
  });
}
