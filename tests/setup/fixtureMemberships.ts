/**
 * A private fixture owns its membership, not only its `users` row.
 *
 * WHY THIS EXISTS (measured 2026-11-20, QA `bpybjrjenwccowvtrevu`)
 *   `employeePermissions`, `destructiveSafety` and `tenantIsolationOps` create their own users and then
 *   authenticate as them. The membership was left to `ensure_user_membership()` (0113), which is
 *   `AFTER INSERT` with `ON CONFLICT (user_id, tenant_id) DO NOTHING`: it creates the membership the
 *   first time the user row is new, and does nothing at all on every later run. So when a fixture user
 *   survived a run (a cleanup that could not delete it, a killed job) the suite's upsert "restored" the
 *   user row and the membership kept whatever state it had.
 *
 *   That state was often `'pending'`. `sync_membership_status()` (0129) returns a reactivated account
 *   to `'pending'` when it is not an original owner and has never signed in — and fixture users never
 *   sign in, they are impersonated through JWT claims, so `first_login_at`/`last_login_at` stay NULL
 *   forever. `membership_in_active_shop()` (0149) accepts only `status = 'active'`, so a pending
 *   membership resolves to no membership at all and every guarded RPC answers
 *   `NOT_AUTHORIZED: tenant access denied` — the message that reads like a product bug but was a
 *   fixture left behind by the previous run.
 *
 * WHAT IT DOES
 *   Mirrors `ensure_user_membership()` exactly (same role derivation, same system role template) and is
 *   idempotent: an existing membership is repaired to `'active'` instead of being skipped. An already
 *   assigned `role_id` and a deliberately non-empty `branch_scope` are preserved, so suites that attach
 *   a different role or scope keep doing so; an empty/NULL scope is filled with the fixture's branches.
 *
 *   It also records a first login for these impersonated identities. They never sign in through Auth,
 *   so without this `sync_membership_status()` (0129) returns a reactivated fixture to `'pending'` and
 *   the next RPC sees no active membership. The login marker is fixture bookkeeping, not a product
 *   assertion — suites that test the pending-invite path create their own users rather than calling this.
 *
 * USAGE — immediately after the suite's `INSERT INTO users …` upsert:
 *   await admin(ensureActiveFixtureMemberships(T.adminUser, T.employeeA));
 *   await client.query(ensureActiveFixtureMemberships(T.adminUser, T.employeeUser));
 */

const UUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * One statement that guarantees an ACTIVE membership for each id, for the shop on its user row.
 *
 * Single statement on purpose: it works through `pg` (`client.query(sql)`), through
 * `execSqlAsAdmin(sql)` and through any wrapper in between, and it cannot leave the fixture half
 * repaired if one id is missing (a missing user simply contributes no row).
 */
export function ensureActiveFixtureMemberships(...userIds: string[]): string {
  const ids = userIds.map((id) => String(id).toLowerCase());
  for (const id of ids) {
    if (!UUID.test(id)) {
      throw new Error(`ensureActiveFixtureMemberships: not a uuid: ${JSON.stringify(id)}`);
    }
  }
  if (ids.length === 0) throw new Error('ensureActiveFixtureMemberships: no user ids given');

  const list = ids.map((id) => `'${id}'`).join(', ');
  return `WITH signed_in AS (
         UPDATE users SET first_login_at = COALESCE(first_login_at, now())
          WHERE id IN (${list})
          RETURNING id
       )
       INSERT INTO memberships (user_id, tenant_id, role, status, branch_scope, role_id, access_kind)
SELECT u.id,
       u.shop_id,
       CASE WHEN u.is_original_owner THEN 'owner'::membership_role
            WHEN u.role = 'admin' THEN 'admin'::membership_role
            ELSE 'employee'::membership_role END,
       'active'::membership_status,
       CASE WHEN u.is_original_owner THEN NULL
            WHEN u.role = 'admin' THEN ARRAY(
              SELECT b.id FROM branches b
               WHERE b.tenant_id = u.shop_id AND b.is_active
               ORDER BY b.is_default DESC, b.created_at, b.id)
            ELSE ARRAY(
              SELECT b.id FROM branches b
               WHERE b.tenant_id = u.shop_id AND b.is_active
               ORDER BY b.is_default DESC, b.created_at, b.id
               LIMIT 1) END,
       (SELECT r.id FROM roles r
         WHERE r.tenant_id = u.shop_id
           AND r.is_system = true
           AND r.name = CASE WHEN u.is_original_owner THEN NULL
                             WHEN u.role = 'admin' THEN 'Store Manager'
                             ELSE 'Sales Employee' END
         LIMIT 1),
       'standard'
  FROM users u
 WHERE u.id IN (${list})
   AND u.shop_id IS NOT NULL
ON CONFLICT (user_id, tenant_id) DO UPDATE
   SET status = 'active'::membership_status,
       role = EXCLUDED.role,
       role_id = COALESCE(memberships.role_id, EXCLUDED.role_id),
       branch_scope = CASE
         WHEN EXCLUDED.role = 'owner' THEN NULL
         WHEN memberships.branch_scope IS NULL OR cardinality(memberships.branch_scope) = 0
           THEN EXCLUDED.branch_scope
         ELSE memberships.branch_scope END,
       access_kind = 'standard',
       updated_at = now()`;
}
