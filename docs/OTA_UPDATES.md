# Updates without reinstalling — the OTA runbook

An APK is installed **once**. Everything that is not native — screens, copy, business rules, RPC
calls, fixes — arrives as a web bundle the app downloads in the background and applies on its next
launch. This document is how that is published, promoted, rolled back, and when it must not be used.

```
                    ┌──────────────── the APK (native) ────────────────┐
   install once  →  │ shell + plugins + the bundle it shipped with     │
                    └──────────────────────────────────────────────────┘
                                    ↑ replaced by
   published web bundle  ───────────┘   (zip + sha256, one per channel)
```

## 1. What ships over the air, and what needs a new APK

| Change | Delivery |
|---|---|
| Screen, layout, copy, Urdu, colour, flow | **OTA** |
| RPC call, validation, business rule in the client | **OTA** |
| Database migration / new RPC | Migration (gated batch) **and** an OTA bundle — the code that calls it must ship too |
| New Capacitor plugin | **APK** |
| Android permission, `AndroidManifest`, intent filter, deep link | **APK** |
| Bumping `@capacitor/*`, `@capgo/capacitor-updater`, any native dependency | **APK** |
| `google-services.json`, signing config, app id, icons, splash | **APK** |

The rule behind the table: a bundle may only call native code that every shell it can be installed
into already contains. That is what `native_min` enforces (§4).

**Bootstrap**: the first shell that can receive OTA is `versionCode 2` (`package.json` →
`nativeVersion`). A `versionCode 1` install cannot be updated over the air; it must be replaced with
the version-2 APK once.

## 2. Channels — one per environment, structurally separated

| Channel | Environment | Database | Who it serves |
|---|---|---|---|
| `dev` | development | local Docker stack | the developer's own device |
| `staging` | staging | `bpybjrjenwccowvtrevu` | the owner's verification |
| `production` | production | `gkswcfljxlutkfdvvqng` | shops |

Three locks keep them apart:

1. **The build decides.** `VITE_OTA_CHANNEL` is compiled in, and `channelForEnvironment` throws when it
   disagrees with `VITE_APP_ENV`. A mis-built APK fails the build, not a shopkeeper's phone.
2. **The deployment decides.** Each channel's ledger lives in that environment's own database. A
   staging phone cannot be offered a production bundle: the row does not exist in the project it can
   reach.
3. **The manifest decides.** `ota-manifest` serves only the channels in that project's
   `OTA_ALLOWED_CHANNELS` secret (`dev,staging` on the QA project, `production` on production) and
   answers `403 CHANNEL_NOT_SERVED` otherwise.

## 3. Publishing

```bash
# 1. build the web bundle for the environment (same VITE_* as the APK it updates)
VITE_APP_ENV=staging \
VITE_SUPABASE_URL=… VITE_SUPABASE_ANON_KEY=… VITE_SUPABASE_PROJECT_ID=bpybjrjenwccowvtrevu \
VITE_OTA_CHANNEL=staging \
VITE_OTA_MANIFEST_URL=https://bpybjrjenwccowvtrevu.supabase.co/functions/v1/ota-manifest \
npm run build

# 2. publish it (records sha256 + native floor; --activate offers it immediately)
node scripts/ota/publish.mjs --env staging --activate \
  --url https://bpybjrjenwccowvtrevu.supabase.co --key-file .cloud-attachments/qa-service-role.txt \
  --notes "fix: credit reminder wording"
```

The script zips `dist/`, refuses to leave `index.html` out, uploads to the `ota-bundles` bucket under
`<channel>/<version>.zip`, and writes one row in `ota_bundles`. `--dry-run` does everything except
write.

**It also refuses a bundle that cannot check for its own successor.** `VITE_OTA_MANIFEST_URL` is
folded into the JavaScript at build time; without it the update path is dead code, so the phone
never checks, never fails, and stays on that bundle forever. That is not hypothetical: 1.1.0–1.1.47
were published to staging from a build that did not set the variable, and the phone that took
1.1.29 (2026-11-25) could not see any later version. The publisher now fails before uploading, the
staging deploy greps `dist/assets` for the URL before it publishes, and
`tests/unit/otaBundleGuard.test.ts` fails if a publishing workflow stops setting it.

**A candidate is not live.** Without `--activate` the row is stored as `candidate`: you can publish,
inspect, and only then offer it.

### The deployment gate — publish, verify, roll back

A successful upload proves nothing about whether a phone can take the bundle. Both environment
deploys therefore publish through one command, `scripts/ota/gate.mjs`, and a deployment is not
complete unless it exits zero:

1. **Publish** (the same `publish.mjs` as above).
2. **Verify** (`scripts/ota/verify.mjs`): the ledger names this version as active on this channel and
   under this channel's own storage prefix; the whole object, re-downloaded, re-hashes to the
   recorded sha256 and byte count; `ota-manifest` offers it to an older install, answers
   `UP_TO_DATE` to an install already on it, and `NATIVE_TOO_OLD` to a shell below its floor.
3. **Prove isolation:** the same manifest is asked for the *other* environment's channel and must
   answer `403 CHANNEL_NOT_SERVED` — the staging project must refuse `production`, and production
   must refuse `staging`.
4. **Roll back on failure:** if any check fails, the channel is put back on the bundle it served
   before the run, and the workflow fails. A half-published channel is not left behind for phones to
   find.

A **native bump** is refused before publishing: if the new bundle needs a higher `versionCode` than
the active one, no installed APK can run it, the manifest would answer `NATIVE_TOO_OLD` forever, and
the gate says so — that is an APK release. `--apk-released` records that the new APK is out.

## 4. Version and compatibility

* `version` is `major.minor.patch[-prerelease]`, taken from `package.json` unless `--version` says
  otherwise. It is the *bundle* version, independent of the APK.
* `native_min` is the minimum `versionCode` that may install this bundle. It defaults to
  `package.json` → `nativeVersion` and is recorded per bundle.
* The manifest compares numerically (`1.10.0` is newer than `1.9.0`) and refuses a bundle to a shell
  below its `native_min` — the app answers `NATIVE_TOO_OLD` and stays on what it has.
* Bumping `nativeVersion` means: new APK, then publish bundles with the new floor. Old shells keep
  receiving only the bundles whose floor they meet.

## 5. Promotion — the same bytes, not a rebuild

```
dev  ──promote──▶  staging  ──promote──▶  production
```

```bash
node scripts/ota/promote.mjs \
  --from-environment staging --from-url … --from-key-file … \
  --to-environment production --to-url … --to-key-file … \
  --version 1.1.0 --confirm-production --activate
```

It downloads the staged zip, re-checks its sha256 against the ledger, uploads those exact bytes to the
next channel, records the same checksum, and refuses if a byte differs. **Nothing reaches production
that has not been exercised on staging**, and what reaches production is the file that was exercised.

A rebuild is never a promotion: minifiers and dependency updates produce a different zip, so a green
staging run would prove nothing about the production artifact.

## 6. Rollback

Three layers, fastest first:

1. **Automatic, per device.** An installed bundle must call `notifyAppReady()` within
   `appReadyTimeout` (15 s). A bundle that cannot boot does not get the call, and the shell restores
   the previous bundle by itself. This needs no operator and no connectivity.
2. **Channel rollback, seconds — and automatic when a deploy fails verification.** The OTA gate
   (`scripts/ota/gate.mjs`) runs `node scripts/ota/publish.mjs --env staging --rollback <previous>`
   itself when its checks fail, then exits non-zero, so the deployment is red *and* the channel is
   back on known-good code. The same command does it by hand. The previously active row becomes
   `superseded` and the named one becomes `active`; the partial unique index makes "two active
   bundles on one channel" impossible.
3. **APK fallback.** If a bad bundle is somehow kept, `resetWhenUpdate` plus reinstalling the APK
   returns the shell to the bundle it shipped with (`CapacitorUpdater.reset()` has the same effect
   for a support call).

Rollback does not delete the bad bundle: it stays in the ledger as `superseded`, which is the record
of what shipped and when.

## 7. Safety properties, and where they are enforced

| Property | Enforced by |
|---|---|
| One channel per build | `channelForEnvironment` (`src/lib/otaPolicy.ts`), unit-tested |
| No cross-environment delivery | separate projects + `OTA_ALLOWED_CHANNELS` (`supabase/functions/ota-manifest`) |
| Bundle cannot break a shell | `required_native` vs installed `versionCode` |
| Tampered download | sha256 in the ledger, verified by the plugin before install |
| Broken bundle | `notifyAppReady()` timeout → automatic rollback |
| Bundle can check for its own updates | build env (`VITE_OTA_CHANNEL`, `VITE_OTA_MANIFEST_URL`) + `dist` proof in `deploy-staging.yml` + `assertBundleCanUpdate` in `scripts/ota/publish.mjs`, guarded by `tests/unit/otaBundleGuard.test.ts` |
| Two active bundles | partial unique index `ota_bundles_one_active_per_channel` |
| Ledger not readable by clients | RLS on + every grant revoked from `anon`/`authenticated` (migration 0334) |
| Only the publisher writes | `service_role` only; the manifest is the single reader |
| A deployment cannot succeed with a broken OTA publish | `scripts/ota/gate.mjs` is the only publish path in `deploy-staging.yml` and `deploy-production.yml`; it verifies and rolls back, and its step has no `continue-on-error`, guarded by `tests/unit/otaDelivery.test.ts` |
| A native change cannot strand phones | the gate refuses a higher `native_min` than the active bundle unless the new APK is released (`--apk-released`) |
| Users are told an update is ready | `src/components/ui/UpdatePrompt.tsx` (message + **Update Now**), fed by `subscribeToOtaUpdates` in `src/lib/ota.ts` |

## 8. Operating notes

* **Publish before you promote a migration-dependent feature.** A bundle that calls a new RPC against
  a database without it fails on the first tap; the schema goes first, then the bundle.
* **Watch the first ten minutes.** `select channel, version, status, activated_at from ota_bundles
  where status = 'active';` plus the app's own error feed (`client_error_events`) is the fastest read
  on a bad release.
* **One version, one channel row.** Republishing the same version overwrites the bytes and the
  checksum; if you need a different artifact, publish a different version.
* **Never publish a build made with another environment's `VITE_SUPABASE_*`.** It would be a working
  app pointed at the wrong shop.
* **Production OTA is automatic.** A gated `main` deployment builds the production bundle and runs
  the same OTA gate; the dispatch `dry_run` remains decision-only, because it deploys nothing.
* **The prompt is the notification.** The app checks a few seconds after launch and shows "New
  update available. Please update your app." with **Update Now**. Nothing is downloaded or
  installed before that tap: `set()` reloads immediately and `next()` was observed reloading a few
  seconds later on a real device, either of which would replace the notice. The tap downloads,
  verifies the checksum, swaps the bundle and reloads; dismissing installs nothing and the next
  launch offers it again. Settings shows the running bundle version and offers a manual check.
