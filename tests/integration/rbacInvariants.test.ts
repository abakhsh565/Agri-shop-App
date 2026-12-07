/**
 * Structural invariants for the tenant / authorization foundation.
 *
 * These assertions do not test a feature — they fail when the ARCHITECTURE
 * regresses. Each one corresponds to a defect that was actually found in this
 * system, so a future change that reintroduces it fails here immediately:
 *
 *   A. A tenant-owned table with RLS enabled but zero policies silently denies
 *      every row to the app (reads return empty, writes fail) — this is how
 *      "shops", "business_settings" and the reminder tables were broken.
 *   B. A tenant/business write RPC executable by `anon`.
 *   C. An operational record with no branch ownership.
 *   D. A user with a shop but no membership (breaks tenant resolution).
 *   E. A protected write RPC with no authorization guard at all.
 *   F. A foreign key on `users(id)` that would refuse a fixture delete without being named in the
 *      e2e cleanup guard — which is how such a delete turns into a failing lane instead of a
 *      guarded one.
 *
 * Tables/functions that are intentionally internal or pre-auth are listed
 * explicitly; anything outside those lists must satisfy the invariant.
 */

import { describe, it, beforeAll, expect } from 'vitest';
import { execSqlAsAdmin } from '../setup/qa-client';
import { USER_DELETE_GUARDS } from '../e2e/cleanupOwnership';

async function sql<T = any>(query: string): Promise<T[]> {
  const res = await execSqlAsAdmin(query);
  return res.rows as T[];
}

/** Platform / Engineering-OS internals: never read by app users, by design. */
const INTERNAL_TABLES = [
  'agent_attempts', 'agent_tasks', 'engineering_memory', 'frontend_dependency_graph',
  'impact_analyses', 'impact_mappings', 'incident_rate_limits', 'incident_signatures',
  'incidents', 'known_resolutions', 'resolution_regression_tests',
  'activity_log', 'daily_cash_reconciliations', 'payments', 'shop_requests',
  // 0316: the demo-login switch is server-side state — RLS on, no policy on purpose, every client
  // grant revoked — so it is policy-free like the internal tables above, not app-facing.
  'login_bridge',
  // 0325–0329: the farmer conversation and the push pipeline. RLS is on and every client grant is
  // revoked (`0329`, `0330`), so these are policy-free on purpose: the shop app reads them only
  // through SECURITY DEFINER RPCs, the farmer app only with its credential, and the sender only
  // with the service role. Two of them must never be client-readable at all — `push_devices` holds
  // every install's address and `marketplace_farmer_tokens` holds the credentials themselves — so
  // the correct shape here is "no policy", not "a policy that happens to return nothing".
  'farmer_credit_requests', 'farmer_messages', 'farmer_notifications',
  'farmer_visit_events', 'farmer_visit_requests',
  'marketplace_farmer_links', 'marketplace_farmer_tokens', 'marketplace_farmers',
  'marketplace_shop_join_codes',
  'push_deliveries', 'push_devices',
  // 0334: the OTA bundle ledger. Server-only for the same reason as the push tables — RLS on, every
  // client grant revoked, read by `ota_manifest` with the service role and written by the publisher.
  // A client that could read it would see every version of every channel; a policy that returned
  // nothing would be a policy that says "denied" twice.
  'ota_bundles',
  // 0336: the voice/photo attachments. RLS is on and every client grant is revoked, because a farmer
  // has no JWT for storage RLS to read — one policy for signed-in users would expose every shop's
  // audio. Bytes are reachable only through `farmer-media` with the service role, metadata only
  // through SECURITY DEFINER readers, so the same rule as `push_devices` applies: the correct shape
  // is "no policy", not "a policy that happens to return nothing".
  'farmer_message_attachments',
  // 0349–0354: the reminder rules and the delivery pipeline. RLS is on and every client grant is
  // revoked (`0349`, `0354`) — the reminders screen and the delivery screen read them only through
  // SECURITY DEFINER RPCs (`get_reminder_rules`, `list_notification_deliveries`, …), and the
  // customer/farmer link is read only by `customer_farmer_link` / `farmer_customer_link`. So the
  // correct shape here is "no policy", exactly like the farmer and push tables above, not a policy
  // that happens to return nothing.
  'reminder_rules', 'reminder_rule_events', 'customer_farmer_links',
  'notification_deliveries', 'notification_delivery_settings',
];

/** Genuinely pre-auth or platform-internal RPCs. */
const ANON_ALLOWED_WRITES = [
  'insert_shop_request',   // public shop registration form
  'record_attempt', 'record_incident', 'record_memory', 'record_resolution',
];

/**
 * Write RPCs that authorize on the OWNER ROLE itself rather than through a permission helper.
 *
 * `0191`'s branch lifecycle API reads `membership_in_active_shop(NULL)` and refuses anyone whose
 * `role <> 'owner'`, because no branch-management permission exists to name (the discovery audit's
 * G12). That is a real guard in a shape this vocabulary does not contain — the guard has to be a role
 * comparison or the function could not require an owner.
 *
 * It is listed here by name rather than by widening the pattern above, because widening would also
 * accept a function that merely mentions a helper. And the exemption is not taken on trust: the next
 * test reads each function's source and proves both halves of the guard are present, so removing the
 * owner check fails here instead of passing quietly.
 */
const OWNER_ROLE_GATED_WRITES = [
  'archive_operating_branch',
  // 0349 / 0350: the reminder rule editor and the till count. Both resolve
  // `membership_in_active_shop(NULL)` and refuse a caller whose role is not the owner, inside a
  // `NOT_AUTHORIZED` refusal — the same shape, proven by the test below.
  'delete_reminder_rule', 'delete_cash_reconciliation',
];

/**
 * Write RPCs gated by a membership helper that is not one of the permission names above.
 *
 * `0354` added `delivery_membership()` — the delivery screen's own door: it resolves the caller's
 * membership in the session shop and raises `NOT_AUTHORIZED` when there is none, so an RPC that
 * starts with it cannot run for a stranger. It is named here rather than folded into the permission
 * regex because it is a different helper, and the second test reads the function's source to prove
 * the helper is called AND that the refusal is real, so deleting either half fails.
 */
const MEMBERSHIP_GATED_WRITES = ['approve_notification_delivery'];

/**
 * Write RPCs gated by `owner_membership_for_farmers()` and a role comparison.
 *
 * 0377 added the conversation close and the pending-request edit/withdraw calls. They do not use
 * `membership_in_active_shop` because this surface is the farmer inbox, whose door is
 * `owner_membership_for_farmers`; they then refuse every role outside owner/admin/co-owner. The
 * test below reads the live definitions and proves both halves, so this is a named shape rather
 * than a widened regex that would accept any function mentioning a helper.
 */
const FARMER_OWNER_GATED_WRITES = [
  'delete_farmer_chat',
  'delete_farmer_message',
  'delete_pending_farmer_request',
  'update_pending_farmer_request',
];

/** Tables that carry business operations and therefore need branch ownership. */
const BRANCH_OWNED = [
  'sales', 'purchases', 'returns', 'inventory_movements',
  'customer_payments', 'supplier_payments', 'stock_adjustments',
];

describe('Invariant A — no tenant table is RLS-enabled-with-zero-policies', () => {
  it('every app-facing table exposes at least one policy', async () => {
    const rows = await sql<{ relname: string }>(`
      SELECT c.relname
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relkind = 'r'
         AND c.relrowsecurity
         AND NOT EXISTS (SELECT 1 FROM pg_policies p
                          WHERE p.schemaname = 'public' AND p.tablename = c.relname)
       ORDER BY c.relname
    `);
    const offenders = rows.map((r) => r.relname).filter((t) => !INTERNAL_TABLES.includes(t));
    expect(offenders).toEqual([]);
  });
});

describe('Invariant B — no tenant write RPC is executable by anon', () => {
  it('only pre-auth/internal functions keep anon EXECUTE', async () => {
    const rows = await sql<{ proname: string }>(`
      SELECT p.proname
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.prokind = 'f'
         AND array_to_string(p.proacl, ',') ~ 'anon=X'
         AND p.proname ~ '^(create_|update_|delete_|record_|process_|void_|adjust_|archive_|restore_|deactivate_|activate_|approve_|reject_|upsert_|insert_)'
       ORDER BY p.proname
    `);
    const offenders = rows.map((r) => r.proname).filter((f) => !ANON_ALLOWED_WRITES.includes(f));
    expect(offenders).toEqual([]);
  });
});

describe('Invariant C — every operational record owns a branch', () => {
  // Structural on purpose: a row-level assertion would be measured while other
  // suites are mid-write in the same parallel run. Actual stamping behaviour is
  // proven functionally in branchScopeEnforcement.test.ts.
  it('branch-owning tables have the column and an enforcing trigger', async () => {
    for (const table of BRANCH_OWNED) {
      const col = await sql<{ c: number }>(`
        SELECT count(*)::int AS c FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = '${table}' AND column_name = 'branch_id'
      `);
      expect(col[0].c, `${table}.branch_id missing`).toBe(1);

      const trigger = await sql<{ c: number }>(`
        SELECT count(*)::int AS c FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = '${table}'
           AND t.tgname = 'enforce_branch_scope_trg' AND NOT t.tgisinternal
      `);
      expect(trigger[0].c, `${table} has no branch enforcement trigger`).toBe(1);
    }
  });
});

describe('Invariant D — User → Membership', () => {
  it('guarantees a membership for every user through the users trigger', async () => {
    const trigger = await sql<{ c: number }>(`
      SELECT count(*)::int AS c FROM pg_trigger t
       JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relname = 'users'
         AND t.tgname = 'ensure_user_membership_trg' AND NOT t.tgisinternal
    `);
    expect(trigger[0].c, 'users has no membership-ensuring trigger').toBe(1);
  });

  it('leaves no long-lived user with a shop but no membership', async () => {
    // Rows written by a suite in the same parallel run are excluded: a user row
    // inserted milliseconds ago is mid-setup, not an orphan. A real orphan is
    // still caught on the very next run.
    const rows = await sql<{ c: number }>(`
      SELECT count(*)::int AS c FROM users u
       WHERE u.shop_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)
         AND u.created_at < now() - interval '60 seconds'
    `);
    expect(rows[0].c).toBe(0);
  });
});

describe('Invariant F — every key that would refuse a fixture delete is named in the cleanup guard', () => {
  /**
   * WHY THIS IS A GUARD AND NOT A COMMENT. `tests/e2e/cleanupOwnership.ts` deletes a
   * lane-created `users` row under a guard, so that a fixture account the database still references
   * is preserved WITH its membership instead of being orphaned (the defect measured 2026-10-14: four
   * such rows in QA failed Invariant D below and `rbacEnforcement`). The guard is a hand-written list,
   * and a new NO ACTION/RESTRICT key on `users(id)` added by a migration would silently make that
   * delete fail inside an unrelated lane. So the list is checked against the live schema, in both
   * directions: a key missing from it fails here, and a name in it that no longer refuses fails too —
   * a guard that over-preserves keeps accounts (and memberships) alive for a reason that is not true.
   */
  it('matches the live NO ACTION/RESTRICT foreign keys on users(id) exactly', async () => {
    const rows = await sql<{ child: string; column: string }>(`
      SELECT tc.table_name AS child, kcu.column_name AS column
        FROM information_schema.table_constraints tc
        JOIN information_schema.key_column_usage kcu
          ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
        JOIN information_schema.constraint_column_usage ccu
          ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
        JOIN information_schema.referential_constraints rc
          ON rc.constraint_name = tc.constraint_name AND rc.constraint_schema = tc.table_schema
       WHERE tc.constraint_type = 'FOREIGN KEY'
         AND ccu.table_schema = 'public' AND ccu.table_name = 'users'
         AND rc.delete_rule IN ('NO ACTION', 'RESTRICT')
       ORDER BY tc.table_name, kcu.column_name
    `);
    const live = [...new Set(rows.map((r) => `${r.child}.${r.column}`))].sort();
    const guarded = USER_DELETE_GUARDS.map((r) => `${r.table}.${r.column}`).sort();
    expect(live.length, 'the live schema must still have such keys — otherwise this test is vacuous').toBeGreaterThan(0);
    expect(guarded, 'a key that would refuse the delete must be in the guard').toEqual(live);
  });
});

describe('Invariant E — protected writes resolve tenant context', () => {
  it('every business write RPC carries an authorization guard', async () => {
    const rows = await sql<{ proname: string; has_guard: boolean; self_guard: boolean }>(`
      SELECT p.proname,
             pg_get_functiondef(p.oid) ~ 'authorize_business_action|authorize_tenant_membership|has_effective_permission|has_permission|app_is_admin'
               AS has_guard,
             pg_get_functiondef(p.oid) ~ 'RAISE EXCEPTION ''NOT_AUTHENTICATED'''
               AS self_guard
        FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.prokind = 'f'
         AND p.proname ~ '^(create_|update_|delete_|record_|void_|adjust_|process_return|archive_|restore_|deactivate_|activate_|approve_|reject_)'
      ORDER BY p.proname
    `);
    // Trigger helpers and the Engineering-OS incident flow are internal, and
    // cash reconciliation is admin-gated (app_is_admin) rather than permission
    // gated — it is allowed to have no permission lookup.
    const INTERNAL_FUNCTIONS = [
      'update_incident_status', 'update_memberships_updated_at', 'update_updated_at_column',
      'record_cash_reconciliation_v1',
      // Platform onboarding approval: authorized against a founder/admin account
      // (and is_trusted_context) in migration 0121, not against a tenant permission.
      'approve_shop_request',
    ];
    // A self-service write — the caller acting on their OWN account — carries identity,
    // not tenant permission: `delete_my_account` removes only the shops the caller owns
    // or administers, so demanding a business permission would be wrong (an employee must
    // be able to close their own account). The comparable guard is an explicit entry-point
    // rejection of an absent actor. Deliberately narrow: it cannot exempt a function that
    // merely mentions the helper, and every other unguarded write RPC still fails.
    const SELF_SERVICE = /^(delete|update)_my_/;
    const unguarded = rows
      .filter((r) => !r.has_guard)
      .filter((r) => !(SELF_SERVICE.test(r.proname) && r.self_guard))
      .map((r) => r.proname)
      .filter((f) => !ANON_ALLOWED_WRITES.includes(f) && !INTERNAL_FUNCTIONS.includes(f))
      .filter((f) => !OWNER_ROLE_GATED_WRITES.includes(f))
      .filter((f) => !MEMBERSHIP_GATED_WRITES.includes(f))
      .filter((f) => !FARMER_OWNER_GATED_WRITES.includes(f));
    expect(unguarded).toEqual([]);
  });

  it('every membership-gated exemption calls its helper and refuses without a member', async () => {
    for (const name of MEMBERSHIP_GATED_WRITES) {
      const rows = await sql<{ def: string }>(`
        SELECT pg_get_functiondef(p.oid) AS def
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = '${name}'
      `);
      expect(rows.length, `${name} is exempted above, so it must still exist`).toBeGreaterThan(0);
      const definition = rows.map((r) => r.def).join('\n');
      expect(definition, `${name} must resolve membership, not trust an argument`).toMatch(
        /delivery_membership\(\)/,
      );
      expect(
        definition,
        `${name} must refuse a caller outside the shop with NOT_AUTHORIZED`,
      // `i`: SQL keywords are case-insensitive, and a forward file may write the guard in lower
      // case. A case-sensitive pattern would read a correct guard as no guard at all.
      ).toMatch(/RAISE EXCEPTION 'NOT_AUTHORIZED[^']*'/i);
    }
  });

  it('every owner-role exemption actually carries an owner check', async () => {
    for (const name of OWNER_ROLE_GATED_WRITES) {
      const rows = await sql<{ def: string }>(`
        SELECT pg_get_functiondef(p.oid) AS def
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = '${name}'
      `);
      expect(rows.length, `${name} is exempted above, so it must still exist`).toBeGreaterThan(0);
      const definition = rows.map((r) => r.def).join('\n');
      expect(
        definition,
        `${name} must resolve the caller's membership rather than trust an argument`,
      ).toMatch(/membership_in_active_shop/);
      // The load-bearing assertion, and deliberately narrower than "the word owner appears".
      // This file's own source was the counter-example: a definition that kept `role <> 'owner'`
      // ONLY inside the later staff-scope check still satisfied a loose `/role <> 'owner'/` while
      // having no authorization check left at all. So the role comparison has to sit INSIDE a
      // refusal that raises NOT_AUTHORIZED. Non-vacuity was proven by deleting that comparison from a
      // copy of the live definition and watching this assertion fail.
      // `gi`: the pattern describes structure, not typography. A forward file that writes
      // `if … raise exception … end if;` is the same guard as one in upper case, and reading only
      // upper case made 0382 fail this assertion with `expected 0 to be greater than 0` even
      // though the live definition carried the refusal.
      const refusals =
        definition.match(/IF[\s\S]*?RAISE EXCEPTION 'NOT_AUTHORIZED[^']*'[\s\S]*?END IF;/gi) ?? [];
      expect(refusals.length, `${name} must contain a NOT_AUTHORIZED refusal`).toBeGreaterThan(0);
      expect(
        refusals.some((block) => /role\s*(<>|!=)\s*'owner'/i.test(block)),
        `${name} must refuse a caller whose role is not the owner, inside the refusal itself`,
      ).toBe(true);
    }
  });

  it('every farmer-owner exemption resolves its membership and refuses a non-owner role', async () => {
    for (const name of FARMER_OWNER_GATED_WRITES) {
      const rows = await sql<{ def: string }>(`
        SELECT pg_get_functiondef(p.oid) AS def
          FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname = 'public' AND p.proname = '${name}'
      `);
      expect(rows.length, `${name} is exempted above, so it must still exist`).toBeGreaterThan(0);
      const definition = rows.map((r) => r.def).join('\n');
      expect(definition, `${name} must resolve the farmer inbox membership`).toMatch(
        /owner_membership_for_farmers\(\)/,
      );
      // `gi`: same reason as the owner-role test above — SQL keywords are case-insensitive, so a
      // correct guard written in lower case must satisfy the structural assertion. 0382 is that
      // exact case: the live body has `if … raise exception … end if;`, which the upper-case-only
      // pattern read as zero refusals on run 47709753404.
      const refusals =
        definition.match(/IF[\s\S]*?RAISE EXCEPTION 'NOT_AUTHORIZED[^']*'[\s\S]*?END IF;/gi) ?? [];
      expect(refusals.length, `${name} must contain a NOT_AUTHORIZED refusal`).toBeGreaterThan(0);
      expect(
        refusals.some((block) =>
          // 0379 compares `role::text`: the enum may not carry every label in the list, and a
          // literal cast would raise before the refusal. The role comparison still has to sit
          // inside the refusal itself.
          /role(?:::text)?\s+NOT\s+IN\s*\([^)]*'owner'[^)]*\)/i.test(block),
        ),
        `${name} must refuse a caller outside owner/admin/co-owner, inside the refusal itself`,
      ).toBe(true);
    }
  });
});
