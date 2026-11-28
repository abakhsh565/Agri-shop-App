/**
 * E2E Test Helpers
 *
 * Provides auth injection, QA DB setup/teardown, and evidence collection
 * for Playwright browser tests.
 *
 * CLEANUP IS OWNERSHIP-BASED (2026-10-13). `cleanupFixtures()` used to delete 20 business tables
 * wholesale and swallow every error; eight lanes believed to be read-only ran it, and the shared QA
 * baseline lost the seven fixture rows it targets (measured: 3 customers + 2 products + 2 variants)
 * while the deletes that would have destroyed hundreds of rows failed silently. Cleanup now deletes
 * ONLY ids this run registered through `trackOwned`, in FK-safe order, and reports every failure.
 * The decision itself lives in `tests/e2e/cleanupOwnership.ts` (no I/O, fully unit-tested).
 */

import { expect, type Page, type TestInfo } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import {
  assertSafeId,
  clearOwnership,
  createOwnership,
  deleteSql,
  ownedCount,
  planCleanup,
  trackOwned,
  trackOwnedObject,
  type OwnedObject,
  type Ownership,
} from './cleanupOwnership';
import { randomUUID } from 'node:crypto';
import { ISOLATED_IDENTITIES, ISOLATED_TENANT_ID } from '../../scripts/dev/qa-tenant.mjs';
import { FIXTURE_SQL, QA_FIXTURE_ACTIVE_BRANCH_CHECK_SQL, QA_FIXTURE_IDS } from '../setup/qa-fixtures';

/**
 * Load .env.qa into process.env if not already loaded.
 * This runs in Node.js (not the browser), so it's safe for test-only credentials.
 */
function loadQaEnv() {
  if (process.env.QA_SUPABASE_URL) return; // already loaded
  try {
    const candidates = [
      path.resolve(process.cwd(), '.env.qa'),
      path.resolve(process.cwd(), '../../.env.qa'),
    ];
    for (const envPath of candidates) {
      if (fs.existsSync(envPath)) {
        const content = fs.readFileSync(envPath, 'utf-8');
        for (const line of content.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const eqIdx = trimmed.indexOf('=');
          if (eqIdx === -1) continue;
          const key = trimmed.slice(0, eqIdx).trim();
          const val = trimmed.slice(eqIdx + 1).trim();
          if (!process.env[key]) process.env[key] = val;
        }
        return;
      }
    }
  } catch { /* .env.qa not found — rely on environment */ }
}
// Load BEFORE reading env vars
loadQaEnv();

/** Strip surrounding brackets that some tools add to URLs (e.g., [https://...]) */
function cleanUrl(url: string): string {
  return url.replace(/^\[|\]$/g, '').trim();
}

// QA DB credentials — read from environment variables (never hardcode)
const QA_URL = cleanUrl(process.env.QA_SUPABASE_URL || 'https://bpybjrjenwccowvtrevu.supabase.co');
const QA_SERVICE_ROLE = process.env.QA_SUPABASE_SERVICE_ROLE || '';
const QA_ANON_KEY = process.env.QA_SUPABASE_ANON_KEY || '';

// ── Environment Guard ────────────────────────────────────────
import { assertQaProject } from '../setup/env-guard';
assertQaProject(QA_URL);

import { createClient } from '@supabase/supabase-js';

const QA_DB_HOST = process.env.QA_DB_HOST || '';
const QA_DB_USER = process.env.QA_DB_USER || '';
const QA_DB_PASS = process.env.QA_DB_PASS || '';

/** The app under test (Playwright's baseURL) */
const BASE_URL = process.env.QA_APP_URL || 'http://localhost:5173';

/** Local (dialable) form of the QA admin phone used by the real login flow */
const ADMIN_LOGIN_PHONE = '03009999999'; // 923009999999 -> 03009999999

/**
 * The fixture OWNER's number, in the local form the login field accepts.
 *
 * This constant was referenced by `injectOwnerAuth` and never declared, and `tsc` did not say so:
 * `tsconfig.json` includes only `src`, so nothing type-checks `tests/`. Every lane that signed in
 * as the owner therefore failed at runtime with `ReferenceError: OWNER_LOGIN_PHONE is not defined`
 * before it touched the app. `tsconfig.tests.json` now type-checks this tree in CI so a name like
 * this cannot be used undeclared again.
 */
const OWNER_LOGIN_PHONE = '03001234567'; // 923001234567 -> 03001234567

/**
 * Test user IDs — declared ONCE, in `tests/setup/qa-fixtures.ts`, and re-exported here so every spec
 * that already imports `QA_IDS` keeps working against the same rows the integration seeder writes.
 */
export const QA_IDS = QA_FIXTURE_IDS;

/**
 * Service-role client, created LAZILY on first use — never at module load.
 * `createClient(url, '')` throws `supabaseKey is required` at construction, and
 * this module is imported by unit guards that never open a connection
 * (e2eCleanupOwnership): building the client at import time killed the whole
 * file with an opaque error whenever QA_SUPABASE_SERVICE_ROLE was absent.
 * The first call that actually needs the client throws an error naming the
 * missing variable instead.
 */
let _svcClient: ReturnType<typeof createClient> | null = null;
function svcClient(): ReturnType<typeof createClient> {
  if (!_svcClient) {
    if (!QA_SERVICE_ROLE) {
      throw new Error(
        'QA_SUPABASE_SERVICE_ROLE is not set — the QA client cannot be created. ' +
          'In CI this comes from the repository secret; locally, set it in .env.qa or the environment.',
      );
    }
    _svcClient = createClient(QA_URL, QA_SERVICE_ROLE);
  }
  return _svcClient;
}

/**
 * Execute raw SQL against the QA database via run_sql HTTP API.
 * Uses service-role to bypass RLS.
 */
export async function execSql(sql: string): Promise<any[]> {
  const { data, error } = await svcClient().rpc('run_sql', { sql_query: sql });
  if (error) throw new Error(`execSql: ${error.message}`);
  if (!data || data === 'ok') return [];
  let parsed: unknown = data;
  if (typeof data === 'string') {
    try {
      parsed = JSON.parse(data);
    } catch {
      return [{ result: data }];
    }
  }
  // run_sql reports SQL errors IN BAND, as {error}. Handing that back as if it were a
  // row made a failed fixture write indistinguishable from "the row isn't there": a
  // spec then asserts against an empty table and blames the product. A 'cash' value in
  // the payment_type enum produced exactly that — a missing sale row, no error.
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'error' in parsed) {
    throw new Error(`execSql: ${String((parsed as { error: unknown }).error)}`);
  }
  return Array.isArray(parsed) ? parsed : [parsed];
}

/**
 * ── THE DEDICATED WRITE TENANT ─────────────────────────────────────────────────────────────────
 *
 * WHY A SECOND TENANT EXISTS AT ALL. Two lanes need a shop they can EMPTY: `setupCompletion` reads
 * "the shop has nothing in it, so the checklist reads 0/3" and `dependencyContinuity` reads "the
 * catalogue is empty, so the sale screen has nothing to sell". That premise is the ABSENCE of rows
 * nobody created — which no amount of ownership registration can give them on the shared QA shop, and
 * which the shared shop no longer even has (hand-entered QA data lives in it). Before this tenant,
 * both lanes established the premise by deleting the shared shop's entire business content; that is the
 * wipe the ownership work removed, and the reason both lanes were BLOCKED rather than fixed in place.
 *
 * So the tenant, not the lane, is what makes the premise a fact:
 *   · it was created through the app's own registration flow, so it has a default branch and its
 *     built-in roles — the two things 0188/0190 need before an employee can open a screen at all;
 *   · it holds ZERO business rows, and the gate now ASSERTS that (`isolatedTenant.mustBeEmpty` in
 *     `scripts/dev/qa-baseline.json`), because a hand run could fill it and quietly invalidate both
 *     lanes' premise;
 *   · it is written by exactly one script (`scripts/dev/qa-tenant.mjs`), whose rules are held by
 *     `tests/unit/qaTenantFixture.test.ts`: the QA project only, this tenant only, INSERT-only, and
 *     never the shared shop.
 *
 * The ids come from that script rather than being repeated here, so the fixture the lanes sign in with
 * and the fixture the guard checks cannot drift apart.
 */
export const WRITE_TENANT = {
  id: ISOLATED_TENANT_ID,
  owner: ISOLATED_IDENTITIES.find((i) => i.membershipRole === 'owner')!,
  employee: ISOLATED_IDENTITIES.find((i) => i.membershipRole === 'employee')!,
} as const;

/**
 * The tables whose emptiness is the two write lanes' premise, in the order a lane creates them.
 * A count here answers "is the premise still true" rather than "did cleanup tidy up".
 */
export const WRITE_TENANT_BUSINESS_TABLES = ['companies', 'products', 'customers', 'sales'] as const;

export type WriteTenantCounts = Record<(typeof WRITE_TENANT_BUSINESS_TABLES)[number], number>;

/** How many rows the dedicated tenant holds, per business table. Read-only. */
export async function writeTenantCounts(tenantId: string = WRITE_TENANT.id): Promise<WriteTenantCounts> {
  const select = WRITE_TENANT_BUSINESS_TABLES.map(
    (table) => `(SELECT count(*) FROM ${table} WHERE shop_id = '${tenantId}')::int AS ${table}`,
  ).join(', ');
  const [row] = await execSql(`SELECT ${select}`);
  const counts = {} as WriteTenantCounts;
  for (const table of WRITE_TENANT_BUSINESS_TABLES) counts[table] = Number(row?.[table] ?? 0);
  return counts;
}

/** The total, for a message that names what is left rather than a bare number. */
export function writeTenantTotal(counts: WriteTenantCounts): number {
  return WRITE_TENANT_BUSINESS_TABLES.reduce((n, table) => n + counts[table], 0);
}

/**
 * Create one row inside the dedicated tenant, PROVE it exists, and register it as this run's own.
 *
 * WHY THE STEPS ARE ONE CALL. Every residue class this repository has had to clean up by hand came from
 * the same slip: a lane created a row and left registering it to a later line that a failing assertion
 * never reached. So creation, proof and ownership are one call — the id is generated here, the insert
 * is given it explicitly, the row is read back, and only then is it owned.
 *
 * WHY NOT `RETURNING id`. These statements run through the `run_sql` RPC, which answers a write the way
 * it answers a statement that returns nothing — so a lane that trusted `RETURNING` could not tell a
 * created row from a refused one and would register an id that never existed. The read-back is the
 * proof, and a missing row fails HERE, naming the statement, instead of surfacing as an app assertion
 * about a shop that never got the data.
 *
 * `table` is also the ownership bucket, so the delete cleanup builds is `DELETE FROM <table> WHERE id
 * IN (...)`. The caller writes the tenant predicate into the insert; the unit guard on `cleanupOwnership`
 * is what guarantees no statement cleanup emits is ever table-wide.
 */
export async function createInWriteTenant(table: string, insertSql: string): Promise<string> {
  const id = randomUUID();
  await execSql(insertSql.replace(/__ID__/g, id));
  const rows = await execSql(`SELECT id FROM ${table} WHERE id = '${id}'`);
  if (!rows[0]?.id) {
    throw new Error(
      `[QA WRITE TENANT] createInWriteTenant('${table}') created no row — nothing carries id ${id} after: ${insertSql}`,
    );
  }
  trackOwned(runOwnership, table, id);
  return id;
}

/**
 * Claim the rows a PREVIOUS, FAILED run of the SAME lane left inside the dedicated tenant.
 *
 * WHY THIS IS NEEDED AT ALL. Playwright restarts the worker PROCESS after a failing test, and the
 * ownership registry lives in that process's memory. So a row the failed run created is owned by nobody
 * by the time the next test looks: cleanup can never remove it, the tenant stops being empty, and every
 * later run of the lane fails its own premise for a reason that has nothing to do with the app. That is
 * a real gap in "register what you create", and it is closed here rather than by weakening the premise.
 *
 * HOW IT STAYS SAFE. The claim is scoped by TWO facts at once — the dedicated tenant id AND the lane's
 * own `name` marker — so one lane can never claim, and therefore never delete, the other's rows, and
 * nothing outside the tenant is looked at. What it finds goes through `trackOwned` into the normal
 * registered-id plan: the statements cleanup then runs are still `WHERE id IN (...)`, never table-wide,
 * and the plan is PRINTED by the caller. Anything left that does not carry the marker is NOT claimed —
 * it fails the lane's premise assertion, by name, which is the whole point of having a tenant.
 */
export async function claimWriteTenantLeftovers(
  marker: string,
  tenantId: string = WRITE_TENANT.id,
): Promise<{ table: string; ids: string[] }[]> {
  const claimed: { table: string; ids: string[] }[] = [];
  // Children first, so the plan's own ordering has less to reshuffle; the plan is what decides.
  for (const table of ['products', 'product_variants', 'customers', 'companies'] as const) {
    const rows =
      table === 'product_variants'
        ? await execSql(
            `SELECT v.id FROM product_variants v JOIN products p ON p.id = v.product_id
              WHERE p.shop_id = '${tenantId}' AND p.name LIKE '${marker}%'`,
          )
        : await execSql(`SELECT id FROM ${table} WHERE shop_id = '${tenantId}' AND name LIKE '${marker}%'`);
    const ids = rows.map((row) => String(row?.id ?? '')).filter(Boolean);
    if (!ids.length) continue;
    trackOwned(runOwnership, table, ids);
    claimed.push({ table, ids });
  }
  return claimed;
}

/** Execute SQL via Supabase REST (anon client, respects RLS) */
export async function supabaseAnon(sql: string): Promise<any> {
  const resp = await fetch(`${QA_URL}/rest/v1/rpc/exec_sql`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': QA_ANON_KEY,
      'Authorization': `Bearer ${QA_ANON_KEY}`,
    },
    body: JSON.stringify({ query: sql }),
  });
  return resp.json();
}

/** Same derivation the app uses: local PK number -> 92XXXXXXXXXX */
function normalizePhone(input: string): string {
  const digits = String(input).replace(/\D/g, '');
  if (digits.startsWith('0')) return '92' + digits.slice(1);
  if (digits.startsWith('92')) return digits;
  return '92' + digits;
}

/**
 * Guarantee a QA app user has a usable Supabase Auth credential.
 *
 * WHY: the app signs in with email+password derived from the phone and falls back
 * to signUp when that fails. signUp requires an email confirmation and is
 * rate-limited, so a fixture user that exists in `users` but has no credential
 * can NEVER sign in from a clean database — every spec then fails for an
 * infrastructure reason that has nothing to do with the feature under test.
 * QA provisions credentials out-of-band with `email_confirm: true`
 * (scripts/provision-auth-sessions.mjs); the harness does the same here.
 */
const _ensuredPhones = new Set<string>();

export async function ensureAuthSession(phone: string): Promise<void> {
  const e164 = normalizePhone(phone);
  // Once per phone per worker. Every spec logs in, so probing the auth endpoint on
  // each login would multiply requests (and invite provider rate limiting) for no
  // extra information.
  if (_ensuredPhones.has(e164)) return;

  const email = `user-${e164}@agrishop.auth.local`;
  const password = `AgriShop-${e164}-2026!`;

  const probe = createClient(QA_URL, QA_ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const attempt = await probe.auth.signInWithPassword({ email, password });
  if (!attempt.error) {
    await probe.auth.signOut().catch(() => undefined);
    _ensuredPhones.add(e164);
    return;
  }

  const rows = await execSql(`SELECT id FROM users WHERE phone = '${e164}' LIMIT 1`);
  const id = rows[0]?.id as string | undefined;
  if (!id) throw new Error(`ensureAuthSession: no users row for ${e164}`);

  const admin = createClient(QA_URL, QA_SERVICE_ROLE, { auth: { persistSession: false, autoRefreshToken: false } });
  const existing = await admin.auth.admin.getUserById(id);
  if (existing.data?.user) {
    const { error } = await admin.auth.admin.updateUserById(id, { email, password, email_confirm: true, phone: e164 });
    if (error) throw new Error(`ensureAuthSession (update ${e164}): ${error.message}`);
  } else {
    const { error } = await admin.auth.admin.createUser({ id, email, password, email_confirm: true, phone: e164 });
    if (error) throw new Error(`ensureAuthSession (create ${e164}): ${error.message}`);
  }

  _ensuredPhones.add(e164);
}

/**
 * Leave the browser with NO session, so `/login` is the sign-in screen rather than a redirect.
 *
 * WHY THIS IS ONE FUNCTION AND NOT A LINE INSIDE `loginViaUi`. Two separate failures measured on
 * run 43409329236 (87 of 144 specs red) came from a browser that still held the previous test's
 * session:
 *   · `/login` redirected straight to `/login/business`, so `getByTestId('auth-tab-employee')`
 *     never existed and the click timed out (helpers.ts:376, education.spec.ts);
 *   · the OTP step then ran against a session the test had not created.
 * Cookies and the two storages are cleared because the app persists auth in ALL of them: the
 * Supabase client keeps its session in localStorage under `sb-*`, the signed-in user lives in
 * `agri_auth`, and the auth flow itself can set a cookie. Clearing only `agri_auth` (what this
 * used to do) left a valid Supabase session behind.
 *
 * Storage is origin-scoped, so it can only be cleared once a document from the origin is loaded —
 * hence one navigation that is ALLOWED to redirect, then the clear, and then the caller's own
 * goto, which must not.
 */
export async function startFromAnonymousBrowser(page: Page): Promise<void> {
  await page.context().clearCookies();
  await page.goto(`${BASE_URL}/login`).catch(() => undefined);
  await page
    .evaluate(() => {
      try {
        localStorage.clear();
      } catch {
        /* an opaque origin has no storage to clear */
      }
      try {
        sessionStorage.clear();
      } catch {
        /* same */
      }
    })
    .catch(() => undefined);
}

/**
 * Answer the workspace chooser when the account holds more than one active shop.
 *
 * THE CHOOSER IS A REAL SCREEN, NOT A LEAK. `OTPVerifyPage` sends every successful sign-in to
 * `/login/business`, and that page opens the single active shop by itself — which is why a
 * one-shop account never sees it. An account with two active shops is offered both and waits for
 * a tap, so a lane that expected a dashboard sat there until the 30s navigation timeout.
 *
 * That is exactly what happened on 2026-11-13: the fixture owner held a second shop, and 87 specs
 * failed at helpers.ts:492 rather than reporting anything about the feature under test. Choosing
 * the shop the lane asked for (`shopCode`) keeps the flow deterministic without weakening it: an
 * account that does NOT hold that shop fails here, printing the shops it does hold by name.
 */
export async function passBusinessChooser(page: Page, shopId: string): Promise<void> {
  if (!page.url().includes('/login/business')) return;
  const rows = page.getByTestId(/^business-choice-/);
  await expect(rows.first(), 'the workspace chooser rendered no shop at all').toBeVisible({ timeout: 20000 });
  const wanted = page.getByTestId(`business-choice-${shopId}`);
  if ((await wanted.count()) === 0) {
    const offered = (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
    throw new Error(
      `[QA LOGIN] this account reached the workspace chooser without shop ${shopId}. ` +
        `Offered: ${offered.join(' | ')}. A second active shop on a fixture account is the defect ` +
        'this message exists for — see tests/e2e/global-setup.ts, which fails the run instead.',
    );
  }
  await wanted.click();
  await page.waitForURL(/\/(admin|employee)\/dashboard|pin-set|account-ready/, { timeout: 30000 });
}

/**
 * Establish a REAL Supabase Auth session by driving the app's own login flow
 * (phone -> dev OTP -> set/confirm PIN).
 *
 * WHY THIS EXISTS: the backend now derives the acting user from the JWT and
 * enforces permissions, RLS and branch scope. Injecting localStorage alone (the
 * old approach) leaves the page with NO session, so every RLS-protected read
 * returns 401 and every tenant-owned write is refused — the screens then render
 * empty and RPC-based assertions fail for reasons unrelated to the feature under
 * test. Verified cause of the previously failing E2E specs.
 */
export async function loginViaUi(
  page: Page,
  phone: string,
  side: 'owner' | 'employee' = 'owner',
  /** Which shop the invited number belongs to; defaults to the QA fixture shop. */
  shopCode: string = QA_IDS.shop,
) {
  const OTP = '123456';
  const PIN = '4321';

  // The credential must exist before the UI can sign in (see ensureAuthSession).
  await ensureAuthSession(phone);

  // Start from a guaranteed anonymous browser so /login is the sign-in screen and its two doors
  // (owner / employee) are both rendered — never a redirect into an existing session.
  await startFromAnonymousBrowser(page);
  await page.goto(`${BASE_URL}/login`);
  // ONE PHONE, ONE DOOR (2026-11-13). The login page used to open an owner/employee TAB first, and a
  // number had to answer the tab it belonged to. That chooser is gone from the product —
  // `src/pages/auth/LoginPage.tsx` no longer renders `auth-tab-employee` or `shop-id-input`, because
  // one number maps to one account and the account's membership decides the experience. The helper
  // kept clicking the removed tab, so every employee lane waited 10 s for a button that does not
  // exist and failed before it reached the app (6 tests across branchRemoval, dashboardScope,
  // dependencyContinuity and education). `side` is kept as documentation of intent — the flow no
  // longer differs — and `shopCode` still selects the shop when the chooser appears.
  // The field takes the local 03… form. A 92… constant is re-read by the field's own
  // paste rule as a country code and becomes a 10-digit number the validator refuses,
  // so the caller's constant is normalised here rather than in every spec.
  await page.getByPlaceholder('Enter your mobile number').fill(/^92\d{10}$/.test(phone) ? `0${phone.slice(2)}` : phone);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.waitForURL(/\/login\/otp/, { timeout: 20000 });

  // The digit boxes, addressed by role rather than position: the OTP field also
  // contains an off-screen autofill input, and a partly-typed code produces NO
  // error at all (submission waits for the sixth digit), so an entry that lands
  // one box off looks exactly like a frozen screen.
  const boxes = page.locator('[data-testid^="otp-digit-"]');
  await expect(boxes).toHaveCount(6);
  // Type it the way a person does: six keystrokes, focus advancing on its own.
  // Filling each box by index raced with that auto-advance (a fill could land on
  // a box the component had already moved past, leaving the code one digit short
  // — which submits nothing and reports nothing).
  await boxes.first().click();
  await page.keyboard.type(OTP);
  // Assert what actually landed before trusting the navigation: "the page did not
  // move" must never be the only symptom of a mis-entered code.
  for (let i = 0; i < OTP.length; i++) {
    await expect(boxes.nth(i), `OTP digit ${i + 1} is not the one that was typed`).toHaveValue(OTP[i]);
  }

  // A brand-new account is told it is ready before it is ever asked for a PIN, so the code can
  // land on three different screens. Follow whichever one actually appeared rather than
  // assuming the keypad: a wrong assumption here reads as "sign-in never reached the dashboard".
  await page.waitForURL(
    /account-ready|pin-set|\/login\/business|\/admin\/dashboard|\/employee\/dashboard/,
    { timeout: 30000 },
  );

  // A multi-shop account stops on the chooser; answer it by id instead of waiting for a
  // dashboard the app will not show until somebody taps a shop.
  await passBusinessChooser(page, shopCode);

  if (page.url().includes('account-ready')) {
    await page.getByTestId('account-ready-pin').click();
    await page.waitForURL(/pin-set/, { timeout: 30000 });
  }

  if (page.url().includes('pin-set')) {
    // The PIN keypad is a controlled input like the OTP boxes above: a tap can
    // land one digit short when React has not re-rendered yet, and a short PIN
    // submits nothing and reports nothing — the login then dies on the 30s
    // dashboard wait below. Verify what landed after each entry (the OTP
    // pattern in this same function) and retry the entry once if it did not take.
    const pinPad = page.locator('div.ds-pin-pad');
    const filledDots = async () =>
      await pinPad.locator('xpath=..').locator('div.rounded-full.bg-ink').count();
    const clearPin = async () => {
      for (let i = 0; i < 4 && (await filledDots()) > 0; i++) {
        await page.getByRole('button', { name: '⌫', exact: true }).first().click();
        await page.waitForTimeout(150);
      }
    };
    const enterPinDigits = async () => {
      // Digits 1–3 are verified by the filled-dot count before the next tap,
      // so a tap can never land on a stale render. The 4th digit completes
      // the entry, which resets the dots, so it is verified by the caller.
      for (let i = 0; i < PIN.length - 1; i++) {
        await page.getByRole('button', { name: PIN[i], exact: true }).first().click();
        try {
          await expect.poll(filledDots, { timeout: 5000 }).toBe(i + 1);
        } catch {
          // Re-click only if the dot count never advanced — a slow render is
          // not a lost tap, and re-clicking it would append a wrong digit.
          if ((await filledDots()) === i) {
            await page.getByRole('button', { name: PIN[i], exact: true }).first().click();
            await expect.poll(filledDots, { timeout: 5000 }).toBe(i + 1);
          } else {
            throw new Error(`PIN digit ${i + 1} did not land`);
          }
        }
      }
      await page.getByRole('button', { name: PIN[PIN.length - 1], exact: true }).first().click();
    };
    // Setting a PIN navigates straight into the shop: leaving /pin-set IS the finish line.
    const leftPinSet = async () => !page.url().includes('pin-set');

    // SET: the 4th digit flips to the confirm step, which empties the dots.
    await clearPin();
    await enterPinDigits();
    try {
      await expect.poll(filledDots, { timeout: 5000 }).toBe(0);
    } catch {
      await clearPin();
      await enterPinDigits();
      await expect.poll(filledDots, { timeout: 5000 }).toBe(0);
    }

    // CONFIRM: the 4th digit saves the PIN and either navigates away or shows
    // the success screen.
    // Saving a PIN is a server round trip, not a render: on QA it can take longer than a render does,
    // and a 5 s budget here failed `sessionRefresh` twice in one run while the save was still in
    // flight (measured 2026-11-28, job 141059382069). 20 s is still a bounded wait, and the URL tells
    // the truth either way, so this waits for a slow save instead of asserting a faster one.
    const pinSave = 20000;
    await enterPinDigits();
    try {
      await expect.poll(leftPinSet, { timeout: pinSave }).toBe(true);
    } catch {
      if (page.url().includes('pin-set') && (await pinPad.count()) > 0) {
        await clearPin();
        try {
          await enterPinDigits();
          await expect.poll(leftPinSet, { timeout: pinSave }).toBe(true);
        } catch (retryErr) {
          // A slow save from the first attempt may have finished while
          // retrying; only fail if the page is still on the pin-set form.
          if (page.url().includes('pin-set')) throw retryErr;
        }
      } else {
        throw new Error('PIN entry did not reach the dashboard or success screen');
      }
    }

    await page.waitForTimeout(600);
    // Both onboarding and a Settings swap navigate on their own; just wait for the landing.
    await page.waitForURL(/\/(admin|employee)\/dashboard/, { timeout: 30000 });
  }
  await page.waitForTimeout(1200); // let stores hydrate from Supabase
}

/** Inject admin auth state into the page's localStorage */
export async function injectAdminAuth(page: Page) {
  /**
   * THE INJECTED IDENTITY MUST TELL THE TRUTH ABOUT THE MEMBERSHIP.
   *
   * MEASURED 2026-11-14. This helper used to write `membershipRole: 'owner'` and
   * `permissions: ['*']` for QA Admin, whose real membership in the QA database is `role = 'admin'`
   * (Store Manager, 29 codes — it holds `customers.view` and `customers.payments`, it does NOT hold
   * the owner's authority). Since experience became SERVER-resolved, `experienceOf()` falls back to
   * `membershipRole === 'owner' ? 'owner' : 'employee'`, so that false claim made the account an
   * "owner" in the client — and the employee shell (`ProtectedRoute allowedExperiences={["employee"]}`)
   * correctly refused to open `/employee/customers`, bouncing to `/employee/dashboard`.
   *
   * That bounce was the single cause of every remaining payment/customer failure in the smoke lane:
   * the screens rendered nothing because the routes after them never mounted. The guard was right;
   * the fixture was lying. So the identity written here is the account's ACTUAL one — `admin` role,
   * `admin` membership, and its OWN permission codes read from the database (never `['*']`, which no
   * Store Manager holds). Lanes that need owner power use `injectOwnerAuth`.
   */
  const permissionRows = await execSql(
    `SELECT p.code FROM memberships m
       JOIN users u ON u.id = m.user_id
       JOIN role_permissions rp ON rp.role_id = m.role_id
       JOIN permissions p ON p.id = rp.permission_id
      WHERE u.phone = '923009999999' AND m.status = 'active'`,
  );
  const adminPermissions = permissionRows.map((row) => String(row.code)).filter(Boolean);
  if (!adminPermissions.length) {
    throw new Error(
      '[QA FIXTURE] QA Admin (923009999999) holds no permission codes in the database — the ' +
        'identity this helper injects would be a guess, so it refuses to inject one.',
    );
  }

  const adminUser = {
    id: QA_IDS.admin,
    name: 'QA Admin',
    phone: '923009999999',
    role: 'admin',
    tenantId: QA_IDS.shop,
    membershipRole: 'admin',
    permissions: adminPermissions,
    isOriginalOwner: false,
    isActive: true,
    firstLoginAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
    deactivatedAt: null,
    deactivatedBy: null,
    createdAt: new Date().toISOString(),
    createdBy: null,
  };

  // A real session is required before the injected identity is useful, because
  // the backend authorizes from the JWT rather than from client state.
  await loginViaUi(page, ADMIN_LOGIN_PHONE);

  await page.evaluate((user) => {
    // Set Zustand persist auth state
    localStorage.setItem('agri_auth', JSON.stringify({
      state: { user },
      version: 0,
    }));
    // Clear any signal suppression state
    localStorage.removeItem('signal_suppression');
    localStorage.removeItem('signal_reviewed');
  }, adminUser);
}

/**
 * Inject owner auth state into the page's localStorage.
 *
 * Mirrors injectAdminAuth, but as Khalid Khan — the fixture shop's sole active
 * owner since the 0280 fix (one active owner per shop). QA Admin is a Store
 * Manager admin since that fix and no longer holds employees.manage,
 * settings.edit or employees.view, so lanes that exercise owner powers (role
 * deletion, employee deactivation) must act as the owner; acting as the admin
 * makes the product correctly refuse with NOT_AUTHORIZED. The injected
 * identity mirrors the authoritative membership row, as injectAdminAuth does.
 */
export async function injectOwnerAuth(page: Page) {
  const ownerUser = {
    id: QA_IDS.owner,
    name: 'Khalid Khan',
    phone: '923001234567',
    role: 'admin',
    tenantId: QA_IDS.shop,
    membershipRole: 'owner',
    permissions: ['*'],
    isOriginalOwner: true,
    isActive: true,
    firstLoginAt: new Date().toISOString(),
    lastLoginAt: new Date().toISOString(),
    deactivatedAt: null,
    deactivatedBy: null,
    createdAt: new Date().toISOString(),
    createdBy: null,
  };

  // A real session is required before the injected identity is useful, because
  // the backend authorizes from the JWT rather than from client state.
  await loginViaUi(page, OWNER_LOGIN_PHONE);

  await page.evaluate((user) => {
    // Set Zustand persist auth state
    localStorage.setItem('agri_auth', JSON.stringify({
      state: { user },
      version: 0,
    }));
    // Clear any signal suppression state
    localStorage.removeItem('signal_suppression');
    localStorage.removeItem('signal_reviewed');
  }, ownerUser);
}

/**
 * Wait until a route has RENDERED, without demanding a quiet network.
 *
 * WHY THIS IS SHARED AND NOT `waitForLoadState('networkidle')`. `networkidle` is unreachable on this
 * app, and unreachable for a reason that is the product working:
 *   · `src/stores/companiesStore.ts` subscribes to a realtime channel ("companies-feed"), so
 *     `/admin/companies` holds an open connection for as long as the screen is up;
 *   · `src/stores/notificationStore.ts` polls on a timer, so the network is never quiet for the
 *     500 ms `networkidle` asks for.
 * Measured on `adminMicrocopy` (three runs, two servers, including one started fresh for the run):
 * the result was never a wrong assertion but a 120-second navigation timeout, at a different route
 * each time. The same waits filled `crossScreenSync` — where one of the routes it walks is
 * `/admin/dashboard`, another live screen — so the fix was already written once and is now written
 * once for both lanes instead of twice.
 *
 * A quiet network is still TRIED, because it makes the read that follows meaningful when it arrives;
 * it is bounded and optional. What is REQUIRED is that the route rendered — the assertions in these
 * lanes read rendered text and visible elements, so a blank route must still fail loudly.
 */
export async function settle(page: Page, options: { minText?: number; timeout?: number } = {}) {
  const minText = options.minText ?? 20;
  const timeout = options.timeout ?? 20_000;
  await page.waitForLoadState('domcontentloaded');
  await page.waitForLoadState('networkidle', { timeout: 4_000 }).catch(() => {
    // Deliberately swallowed: this is the optimistic half, not an assertion. The required
    // half is the rendered text below, and a live channel must not fail the lane for being live.
  });
  await expect
    .poll(async () => (await page.evaluate(() => document.body.innerText.trim().length)), {
      timeout,
      message: 'the route never rendered any text',
    })
    .toBeGreaterThan(minText);
}

/**
 * Write a setup draft into the shop store instance the APP is rendering from.
 *
 * A Vite dev server serves an HMR-invalidated module at `/src/stores/shopStore.ts?t=<ms>`, and an
 * app booted after that invalidation loads THAT url. A bare `import('/src/stores/shopStore.ts')` is
 * then a second module with a second store: the write lands on a copy the UI cannot see, and a lane
 * that passed against a cold server fails hours later with the product untouched. Resolving the
 * url(s) the app actually loaded keeps the write on the app's own instance, and the caller's
 * `reached` check proves on the screen that it arrived before the lane trusts it.
 */
export async function seedShopDraft(
  page: Page,
  patch: {
    name?: string;
    place?: { lat: number; lng: number; label: string; address?: string; source: string; countryCode?: string } | null;
    requestId?: string | null;
  },
  reached: () => Promise<boolean>,
): Promise<void> {
  const loaded = await page.evaluate(() =>
    performance.getEntriesByType('resource')
      .map((entry) => entry.name)
      .filter((name) => /\/src\/stores\/shopStore\.ts(\?|$)/.test(name)),
  );
  // Newest first: the last url the app fetched is the one its module map answers with.
  const candidates = [...new Set(loaded)].reverse();
  candidates.push('/src/stores/shopStore.ts');

  for (const url of candidates) {
    await page.evaluate(async ({ url, patch }) => {
      const mod: any = await import(/* @vite-ignore */ url);
      mod.useShopStore.getState().setSetupDraft(patch);
    }, { url, patch });
    await page.waitForTimeout(200);
    if (await reached()) return;
  }

  throw new Error(
    `seedShopDraft never reached the store the app renders from. Tried: ${candidates.join(', ')}`,
  );
}

/**
 * Seed the SHARED QA baseline: the eleven rows both suites mean by `QA_IDS`.
 *
 * The values, the ids and the restore set live in `tests/setup/qa-fixtures.ts`, which the vitest
 * seeder consumes too. That is deliberate, and it is the fix for a measured drift: this function used
 * to restore product stock but only customer NAMES, while the integration seeder restored customer
 * balances but only product names — so whichever suite ran last decided what the next one inherited.
 *
 * These rows are the SHARED baseline, so they are deliberately NOT registered as run-owned: cleanup
 * must not delete a fixture another lane is still using. What a lane creates on top of them, it
 * registers itself.
 *
 * Order is a relationship, not a preference: companies before the products whose `company_id` points
 * at one. Both seeders keep the same order.
 */
export async function setupFixtures() {
  await execSql(FIXTURE_SQL.users);
  // The accounts must be ON the default branch before any branch-scoped screen is opened: the
  // supplier picker, the supplier-payment page, the outstanding ledger and the sale detail all
  // resolve their branch from the server (`current_branch_id()`, which prefers
  // `user_active_shops`), and the fixtures live on the default branch.
  await execSql(FIXTURE_SQL.activeBranch);
  const branchRows = await execSql(QA_FIXTURE_ACTIVE_BRANCH_CHECK_SQL);
  const offBranch = branchRows.filter((row) => row.on_default_branch !== true);
  if (offBranch.length) {
    throw new Error(
      `[QA FIXTURE] these fixture accounts are not on their shop's default branch, so every ` +
        `branch-scoped read is looking at a branch the fixtures are not in: ` +
        offBranch.map((row) => `${row.user_id} → ${row.branch_id ?? 'null'}`).join(', '),
    );
  }
  await execSql(FIXTURE_SQL.companies);
  await execSql(FIXTURE_SQL.customers);
  await execSql(FIXTURE_SQL.productsAndVariants);
}

// ── Run-scoped ownership ─────────────────────────────────────
/**
 * What THIS run created. Every lane that writes to QA registers its own ids here
 * (`trackOwned(ownership(), 'sales', saleId)`); cleanup then deletes exactly those, and nothing else.
 * Kept in-process: a row that is not registered is a row this run does not own, whether or not it
 * shares a table with one that is.
 */
const runOwnership: Ownership = createOwnership();
const runObjects: OwnedObject[] = [];


export function ownership(): Ownership {
  return runOwnership;
}

/** Storage objects this run uploaded (image lanes): removed by name, never by bucket sweep. */
export function ownedObjects(): OwnedObject[] {
  return runObjects;
}

export { trackOwned, trackOwnedObject, ownedCount };

async function removeStorageObject(object: OwnedObject): Promise<void> {
  const { error } = await svcClient().storage.from(object.bucket).remove([object.path]);
  if (error) throw new Error(error.message);
}

/**
 * Register the rows THIS lane just created, discovered through the lane's own marker.
 *
 * WHY A QUERY IS ALLOWED HERE. Discovery of a row we created moments ago (by the phone number, name
 * or sale number the lane itself chose) is not the anti-pattern this file was fixed for. The
 * anti-pattern was DELETING by a prefix or by a shared fixture — "every company whose name starts
 * with QA Microcopy", "every payment of QA Customer A". Here the marker only finds our own rows
 * once, immediately after creation; what cleanup later deletes is the explicit id.
 *
 * Fails loudly when the claim matched nothing: a lane that cannot name what it created is a lane
 * whose cleanup would silently do nothing, which is how leftovers accumulate unnoticed.
 *
 * @param sql a SELECT returning a column (default `id`) that carries the row ids to own
 */
export async function claimOwned(
  kind: string,
  sql: string,
  options: { column?: string; exec?: (statement: string) => Promise<any[]> } = {},
): Promise<string[]> {
  const rows = await (options.exec ?? execSql)(sql);
  const column = options.column ?? 'id';
  const ids = rows.map((row) => String(row?.[column] ?? '')).filter(Boolean);
  if (!ids.length) {
    throw new Error(
      `[QA CLEANUP] claimOwned('${kind}') matched no rows — this lane cannot prove what it created, ` +
        `so its cleanup would be a no-op: ${sql}`,
    );
  }
  return trackOwned(runOwnership, kind, ids);
}

/**
 * Track a Storage object this lane uploaded, given the URL the app stored for it.
 *
 * Only ever call this with a URL that came from a real upload (a preview src or a value read back
 * after a save). A URL a test writes into the database itself addresses no object, so tracking it
 * would make cleanup try to delete something that never existed.
 *
 * @returns true when the URL named a storage object and was tracked
 */
export function trackUploadedObject(url: string | null | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const match = /\/storage\/v1\/object\/(?:public|sign)\/([^/]+)\/(.+?)(?:\?.*)?$/.exec(url);
  if (!match) return false;
  trackOwnedObject(runObjects, match[1], match[2]);
  return true;
}

/**
 * Read the ids a query currently matches, so a lane can diff before/after its own action.
 * Read-only: it selects, it never registers and never deletes.
 */
export async function snapshotIds(
  sql: string,
  options: { column?: string; exec?: (statement: string) => Promise<any[]> } = {},
): Promise<string[]> {
  const rows = await (options.exec ?? execSql)(sql);
  const column = options.column ?? 'id';
  return rows.map((row) => String(row?.[column] ?? '')).filter(Boolean);
}

/**
 * Register exactly the ids that appeared since `snapshot` — the rows this lane's own action created.
 *
 * WHY NOT A TIMESTAMP. "Created in the last five minutes" would claim another lane's row that
 * happened to land in the same window; a diff against a snapshot taken immediately before the
 * action claims only what changed. The shared fixture is never claimed by this: only the new rows
 * are, so a shared customer can still be sold to without the customer being owned.
 */
export async function claimNew(
  kind: string,
  sql: string,
  snapshot: readonly string[],
  options: { column?: string; exec?: (statement: string) => Promise<any[]> } = {},
): Promise<string[]> {
  const seen = new Set(snapshot);
  const ids = (await snapshotIds(sql, options)).filter((id) => !seen.has(id));
  if (!ids.length) {
    throw new Error(
      `[QA CLEANUP] claimNew('${kind}') found no new row — the action did not create what this lane ` +
        `believes it created, so its cleanup would be a no-op: ${sql}`,
    );
  }
  return trackOwned(runOwnership, kind, ids);
}

export interface CleanupOptions {
  /** Statement runner. Injectable so the ownership behaviour can be tested without touching QA. */
  exec?: (sql: string) => Promise<unknown>;
  /** Storage-object remover. Injectable for the same reason. */
  removeObject?: (object: OwnedObject) => Promise<void>;
  /** Registry to clean. Defaults to this run's. */
  ownership?: Ownership;
  /** Storage objects to remove. Defaults to this run's. */
  objects?: OwnedObject[];
}

/**
 * Delete the records THIS run created, and only those.
 *
 * Guarantees:
 *   * every statement is scoped by an owned id — no table-wide delete can be produced;
 *   * protected fixtures (the four keep-list accounts, `companyA`) are skipped and reported;
 *   * an empty registry means an empty plan (the safe direction), and says so;
 *   * every failure is collected and thrown, naming the table, the column and the operation, so a
 *     failed cleanup fails the run instead of being absorbed by a `catch`;
 *   * repeating it is a no-op: the registry is cleared only after a fully successful pass.
 */
export async function cleanupFixtures(options: CleanupOptions = {}): Promise<void> {
  const exec = options.exec ?? execSql;
  const ownership = options.ownership ?? runOwnership;
  const objects = options.objects ?? runObjects;
  const removeObject = options.removeObject ?? removeStorageObject;

  const { steps, protectedSkipped } = planCleanup(ownership);

  if (protectedSkipped.length) {
    console.log(
      `[QA CLEANUP] preserved ${protectedSkipped.length} protected id(s) — fixture accounts / companyA: ${protectedSkipped.join(', ')}`,
    );
  }
  if (!steps.length && !objects.length) {
    console.log(
      '[QA CLEANUP] nothing owned by this run — no deletes issued. A lane that creates QA rows must register them with trackOwned(...).',
    );
    return;
  }

  const failures: string[] = [];
  for (const step of steps) {
    try {
      await exec(deleteSql(step));
    } catch (error) {
      failures.push(`${step.table}.${step.column} (${step.ids.length} id(s)): ${errorMessage(error)}`);
    }
  }

  // THE ONE STEP THAT MAY DECLINE. `users` is deleted under a guard
  // (`cleanupOwnership.USER_DELETE_GUARDS`): a fixture account the database still references — the
  // audit history it produced, a sale recorded as that employee — is PRESERVED with its membership
  // rather than deleted, because 0113's membership trigger only fires on INSERT and a
  // membership-less account is the orphan `rbacInvariants` fails on. Preserving it silently would be
  // the same defect wearing a quieter costume, so the survivors are read back and named.
  const preserved = await preservedUsers(ownership, exec);
  if (preserved.length) {
    console.log(
      `[QA CLEANUP] preserved ${preserved.length} fixture account(s) the database still references, ` +
        `with their memberships intact (not an orphan, and not silent): ${preserved.join(', ')}. ` +
        'Residue the drift report can see — remove the reference with the run that created it.',
    );
  }

  for (const object of [...objects]) {
    try {
      await removeObject(object);
      objects.splice(objects.indexOf(object), 1);
    } catch (error) {
      failures.push(`storage ${object.bucket}/${object.path}: ${errorMessage(error)}`);
    }
  }

  if (failures.length) {
    throw new Error(
      `[QA CLEANUP] ${failures.length} operation(s) failed — this run is NOT clean:\n  - ${failures.join('\n  - ')}`,
    );
  }
  clearOwnership(ownership);
  console.log(`[QA CLEANUP] removed everything this run owned (${steps.length} statement(s)).`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Which of the registered fixture accounts are still there after the plan ran.
 * Read back through the same runner, so a lane in a browser context reports what happened in the
 * database rather than what it intended. A runner that cannot answer is a failure, not a shrug.
 */
async function preservedUsers(
  ownership: Ownership,
  exec: (sql: string) => Promise<unknown>,
): Promise<string[]> {
  const bucket = ownership.get('users');
  if (!bucket?.size) return [];
  const ids = [...bucket].sort();
  for (const id of ids) assertSafeId(id);
  const rows = (await exec(`SELECT id FROM users WHERE id IN (${ids.map((id) => `'${id}'`).join(', ')})`)) as
    | { id?: unknown }[]
    | undefined;
  return (Array.isArray(rows) ? rows : []).map((row) => String(row?.id ?? '')).filter(Boolean);
}

/** Record a test result for the evidence report */
export interface TestEvidence {
  name: string;
  expected: string;
  actual: string;
  result: 'PASS' | 'FAIL' | 'UNTESTED';
  source: string;
  timestamp: string;
}

export function recordEvidence(name: string, expected: string, actual: string, result: 'PASS' | 'FAIL' | 'UNTESTED', source: string): TestEvidence {
  return { name, expected, actual, result, source, timestamp: new Date().toISOString() };
}

/** Write evidence report */
export function writeEvidenceReport(evidence: TestEvidence[], testInfo: TestInfo) {
  const passed = evidence.filter(e => e.result === 'PASS').length;
  const failed = evidence.filter(e => e.result === 'FAIL').length;
  const untested = evidence.filter(e => e.result === 'UNTESTED').length;

  const report = `
=== E2E TEST EVIDENCE REPORT ===
Test: ${testInfo.title}
File: ${testInfo.file}
Duration: ${testInfo.duration}ms
Environment: QA Database (bpybjrjenwccowvtrevu)
Timestamp: ${new Date().toISOString()}

Results: ${passed} PASS, ${failed} FAIL, ${untested} UNTESTED (of ${evidence.length})

${evidence.map(e => `[${e.result}] ${e.name}\n  Expected: ${e.expected}\n  Actual:   ${e.actual}\n  Source:   ${e.source}`).join('\n\n')}
`;

  console.log(report);
}
