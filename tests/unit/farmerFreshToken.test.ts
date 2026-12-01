/**
 * farmerFreshToken — a returning farmer is never locked out, and no door asks for a shop code.
 *
 * WHY THIS IS A GUARD. The owner's phone test (2026-12-01) found the exact failure `0348` chose to
 * accept: a farmer who had used the app before reinstalled it, and `farmer_api_start` answered
 * `token: null` because a live credential still existed server-side — so the one thing he needed
 * was the one thing the door refused to give. A later "cleanup" that restores the no-rotation rule
 * would quietly bring that block back, and no screen would show it.
 *
 * The opposite mistake is pinned too: if a future file stops retiring the previous credential, a
 * stolen copy of an old key would keep working forever. `0358` rotates, so the old key must die in
 * the same call.
 *
 * This file supersedes the rotation half of `farmerOpenMessaging.test.ts`, which still pins `0348`
 * to the decision that was in force when it was written. Both are true of their own migration.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const MIGRATIONS = path.resolve(process.cwd(), "supabase/migrations");
const FILE = "0358_a_farmer_gets_a_fresh_key_and_needs_no_code.sql";
const sql = readFileSync(path.join(MIGRATIONS, FILE), "utf8");

function functionBody(source: string, name: string): string {
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
  if (start < 0) throw new Error(`${name} is not defined in ${FILE}`);
  const end = source.indexOf("$$;", start);
  if (end < 0) throw new Error(`${name} has no terminating $$;`);
  return source.slice(start, end);
}

describe("a returning farmer always leaves with a working key", () => {
  const body = functionBody(sql, "farmer_api_start");

  it("retires the live credential and mints a new one on every start", () => {
    expect(body).toMatch(/UPDATE public\.marketplace_farmer_tokens\s+SET revoked_at = now\(\)/);
    const revoke = body.indexOf("SET revoked_at = now()");
    const mint = body.indexOf("encode(extensions.gen_random_bytes(32)");
    expect(mint).toBeGreaterThan(revoke);
    expect(body).toMatch(/'token', v_token/);
  });

  it("does not gate the mint behind 'he already has one'", () => {
    expect(body).not.toMatch(/IF NOT v_has_token THEN/);
    expect(body).not.toMatch(/IF NOT v_had_token THEN/);
  });

  it("leaves a trail when it rotates a credential that already existed", () => {
    expect(body).toMatch(/IF v_had_token THEN/);
    expect(body).toMatch(/farmer_token_rotated/);
  });

  it("still asks only for a person", () => {
    expect(body).toMatch(/p_phone\s+text/);
    expect(body).toMatch(/p_name\s+text/);
    expect(body).not.toMatch(/\bp_code\b/);
    expect(body).not.toMatch(/marketplace_shop_join_codes/);
  });
});

describe("no door needs a shop code", () => {
  const join = functionBody(sql, "farmer_api_join_shop");

  it("treats the code as optional and still links when one is given", () => {
    expect(join).toMatch(/IF NULLIF\(btrim\(COALESCE\(p_code, ''\)\), ''\) IS NOT NULL THEN/);
    expect(join).toMatch(/marketplace_farmer_links/);
  });

  it("registers and links nothing when the code is absent", () => {
    const link = join.indexOf("INSERT INTO public.marketplace_farmer_links");
    const guard = join.indexOf("IF v_shop IS NOT NULL THEN");
    expect(guard).toBeGreaterThan(-1);
    expect(link).toBeGreaterThan(guard);
  });

  it("hands that phone a fresh key too", () => {
    expect(join).toMatch(/SET revoked_at = now\(\)/);
    expect(join).toMatch(/'token_rotated', true/);
  });
});
