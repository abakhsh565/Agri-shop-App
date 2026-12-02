#!/usr/bin/env node
/**
 * The next OTA version this channel can accept.
 *
 * WHY. The deploy workflow used to derive `major.minor.<CI run number>`. A run number is not
 * monotonic with what a channel already serves: a promotion that reuses a lower run number is
 * refused as a downgrade, and the deployment stops at the OTA gate after its migrations have
 * already been applied. The version therefore has to be read from the channel, not guessed from
 * CI. `.github/workflows/deploy-staging.yml` calls this before the gate.
 *
 * It prints the package's major.minor with a patch strictly above both the served bundle and the
 * run number, so an install is always offered the new bundle.
 *
 * Usage: OTA_SUPABASE_URL=… OTA_SERVICE_ROLE_KEY=… node scripts/ota/next-version.mjs --env staging
 */
import fs from "node:fs";
import { channelFor, readActiveBundle } from "./verify.mjs";

const args = process.argv.slice(2);
const envIndex = args.indexOf("--env");
const environment = envIndex === -1 ? "staging" : args[envIndex + 1];
const url = process.env.OTA_SUPABASE_URL;
const key = process.env.OTA_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("[ota:version] OTA_SUPABASE_URL and OTA_SERVICE_ROLE_KEY are required");
  process.exit(1);
}

const pkg = JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8"));
const [pkgMajor, pkgMinor] = String(pkg.version).split(".").map(Number);
const runNumber = Number(process.env.GITHUB_RUN_NUMBER || 0);

const channel = channelFor(environment);
const previous = await readActiveBundle({ url, key, channel });
const [prevMajor, prevMinor, prevPatch] = (previous?.version ?? "0.0.0").split(".").map(Number);

// A channel may already be on a newer major.minor than this checkout. Serving a lower one would
// be invisible to installed phones, so the channel's own line wins and the patch moves past it.
const [major, minor] =
  prevMajor > pkgMajor || (prevMajor === pkgMajor && prevMinor > pkgMinor)
    ? [prevMajor, prevMinor]
    : [pkgMajor, pkgMinor];
const patch = Math.max(runNumber, prevPatch + 1);
process.stdout.write(`${major}.${minor}.${patch}`);
