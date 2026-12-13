/**
 * A removed employee may not be left with a shop but no membership.
 *
 * WHY THIS GUARD EXISTS. 0366 deletes the membership, then tries to delete the account; when a
 * sale or an audit row still names the person, the account is closed instead. It kept
 * `users.shop_id`, so that person owned a shop whose membership was gone — the exact state
 * `rbacInvariants` Invariant D and `rbacEnforcement` refuse. Measured on staging 2026-12-07: one
 * such removal turned the next QA run red and would have done so on every run after it.
 *
 * The invariant is a data property, so the real proof is the QA suite after the migration applies.
 * This guard is the tripwire for the code: it fails if the kept-for-history branch stops clearing
 * `shop_id`, and it proves itself non-vacuous by asserting the same check rejects 0366's body.
 */
import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const read = (file: string) => fs.readFileSync(path.join(ROOT, 'supabase/migrations', file), 'utf8');

/** The UPDATE that runs when a foreign key refuses the account delete. */
function keptAccountUpdate(sql: string): string {
  const start = sql.search(/exception\s+when\s+foreign_key_violation\s+then/i);
  expect(start, 'no foreign_key_violation handler — the closed-account path moved').toBeGreaterThan(-1);
  const rest = sql.slice(start);
  const update = rest.match(/update\s+public\.users[\s\S]*?;/i);
  expect(update, 'the handler does not update the account row').not.toBeNull();
  return update![0];
}

describe('a removed employee is never left owned by a shop it has no membership in', () => {
  it('the current definition detaches the kept-for-history account from its shop', () => {
    const migration = read('0383_a_removed_employee_belongs_to_no_shop.sql');
    const update = keptAccountUpdate(migration);
    expect(update, 'the closed account must be inactive').toMatch(/is_active\s*=\s*false/i);
    expect(
      update,
      'the closed account must not claim a shop it no longer belongs to',
    ).toMatch(/shop_id\s*=\s*null/i);
  });

  it('the guard is not vacuous: 0366’s body is rejected by the same check', () => {
    const before = read('0366_an_employee_can_be_removed_for_good.sql');
    const update = keptAccountUpdate(before);
    expect(update, '0366 closed the account without detaching it').not.toMatch(/shop_id\s*=\s*null/i);
  });
});
