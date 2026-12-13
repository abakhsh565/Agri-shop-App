/**
 * paymentAllocationLockdown — a bill's due can only fall through a recorded payment.
 *
 * THE DEFECT THIS KEEPS FIXED. 0385 added `allocate_customer_payment()` and granted it to
 * `authenticated`, because that is who `record_customer_payment()` serves. The helper is SECURITY
 * DEFINER and lowers `sales.amount_due` for whatever customer and shop the caller names, so any
 * signed-in employee could call it from the client and clear a bill without a payment, without an
 * audit event, and without the customer's balance moving. 0386 takes the grant away from every
 * client role; the writer keeps working because the nested call runs as the function owner.
 *
 * The rules below are read from the whole ledger with `scripts/lib/rpc-contract.mjs`, so a later
 * migration that re-grants the helper (or a restated writer that stops calling it) fails here
 * instead of shipping.
 */

import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  ledgerFiles,
  scanLedger,
  effectiveContract,
  executableByRole,
} from '../../scripts/lib/rpc-contract.mjs';

const MIGRATIONS = path.resolve(process.cwd(), 'supabase/migrations');
const files = ledgerFiles(MIGRATIONS);
const { contract } = effectiveContract(scanLedger(files));

/** The latest statement that defines `name`, so the body read is the one in force. */
function latestDefinitionBody(name: string): string {
  let body = '';
  for (const file of files) {
    const sql = fs.readFileSync(file, 'utf8');
    const re = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+public\\.${name}\\s*\\(`, 'gi');
    for (const match of sql.matchAll(re)) body = sql.slice(match.index);
  }
  return body;
}

/**
 * Pure: reports what is wrong with the two facts, so a test can hand it a synthetic ledger and
 * watch it fail. Empty means the lockdown holds.
 */
export function allocationProblems(
  canAuthenticated: boolean,
  canAnon: boolean,
  writerCallsHelper: boolean,
): string[] {
  const problems: string[] = [];
  if (canAuthenticated) problems.push('allocate_customer_payment is executable by authenticated');
  if (canAnon) problems.push('allocate_customer_payment is executable by anon');
  if (!writerCallsHelper) problems.push('record_customer_payment no longer calls allocate_customer_payment');
  return problems;
}

describe('only the payment writer allocates a payment', () => {
  const entry = contract.get('allocate_customer_payment');

  it('the helper exists in the ledger', () => {
    expect(entry, 'allocate_customer_payment is not defined by any migration').toBeTruthy();
  });

  it('no client role can execute the helper directly', () => {
    expect(executableByRole(entry, 'authenticated').ok, executableByRole(entry, 'authenticated').why).toBe(false);
    expect(executableByRole(entry, 'anon').ok, executableByRole(entry, 'anon').why).toBe(false);
  });

  it('the writer still calls it, so payments keep naming their bills', () => {
    expect(latestDefinitionBody('record_customer_payment')).toContain('PERFORM allocate_customer_payment(');
  });

  it('the writer itself stays callable by authenticated', () => {
    expect(executableByRole(contract.get('record_customer_payment'), 'authenticated').ok).toBe(true);
  });
});

describe('the check fails when it should', () => {
  it('reports a re-granted helper and a writer that stopped calling it', () => {
    expect(allocationProblems(true, false, true)).toEqual([
      'allocate_customer_payment is executable by authenticated',
    ]);
    expect(allocationProblems(false, false, false)).toEqual([
      'record_customer_payment no longer calls allocate_customer_payment',
    ]);
    expect(allocationProblems(false, false, true)).toEqual([]);
  });
});
