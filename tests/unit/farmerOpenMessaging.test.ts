/**
 * farmerOpenMessaging — a farmer reaches a shop without a shop code.
 *
 * WHY THIS IS A GUARD. The owner reported (2026-11-28) that a farmer could not message a shop
 * until he had typed that shop's six-character code. `0338` had already added the no-code door
 * (`farmer_api_contact_shop`), but every farmer-side call needs a credential, and the only doors
 * issuing one demanded either the shop's code or an owner invitation — so the no-code door was
 * unreachable from a farmer's own phone. `0348` adds `farmer_api_start`, which asks for a name and
 * a phone and nothing else.
 *
 * The failure this guard exists for is quiet: a later "fix" that asks for a shop code again, or
 * that rotates an existing credential on a fresh registration, would leave every screen working
 * while re-introducing the exact restriction the owner asked to remove — and, in the second case,
 * letting anyone who knows a farmer's number replace his credential and read his whole history.
 * Both are asserted against the migration text, the way `farmerJoinContract` pins `0328`.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATIONS = path.resolve(process.cwd(), 'supabase/migrations');
const read = (file: string) => readFileSync(path.join(MIGRATIONS, file), 'utf8');

const START_FILE = '0348_a_farmer_needs_no_shop_code_to_say_hello.sql';
const sql = read(START_FILE);

/** The body of one `CREATE OR REPLACE FUNCTION public.<name>` … `$$;` block. */
function functionBody(source: string, name: string): string {
  const start = source.indexOf(`CREATE OR REPLACE FUNCTION public.${name}`);
  if (start < 0) throw new Error(`${name} is not defined in the migration`);
  const end = source.indexOf('$$;', start);
  if (end < 0) throw new Error(`${name} has no terminating $$;`);
  return source.slice(start, end);
}

describe('a farmer can get his credential with no shop code at all', () => {
  const body = functionBody(sql, 'farmer_api_start');

  it('takes a person, not a shop: phone, name, village only', () => {
    expect(body).toMatch(/p_phone\s+text/);
    expect(body).toMatch(/p_name\s+text/);
    expect(body).toMatch(/p_village\s+text DEFAULT NULL/);
    expect(body, 'a shop code parameter is the restriction this file removes').not.toMatch(/\bp_code\b/);
    expect(body, 'the door must not read the shop code table').not.toMatch(/marketplace_shop_join_codes/);
    // The only place the table may be named is the proof that the door does not read it.
    expect(sql).toMatch(/IF v_def LIKE '%marketplace_shop_join_codes%'/);
  });

  it('is an anonymous door, and only the farmer app may call it', () => {
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.farmer_api_start\(text, text, text\) TO anon/,
    );
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.farmer_api_start\(text, text, text\) FROM PUBLIC, authenticated/,
    );
    // The declaration block keeps the repository's ACL guard covering the newest door.
    expect(sql).toMatch(/'farmer_api_start'/);
    expect(sql).toMatch(/revoke all on function %s from public, authenticated/);
  });

  it('resolves the phone into the one identity 0325 defines', () => {
    expect(body).toMatch(/public\.farmer_phone_key\(p_phone\)/);
    expect(body).toMatch(/ON CONFLICT \(phone_key\) DO UPDATE/);
  });
});

describe('registering never takes over a conversation that already exists', () => {
  const body = functionBody(sql, 'farmer_api_start');

  it('mints a credential only when the farmer has no live one', () => {
    expect(body).toMatch(/revoked_at IS NULL/);
    expect(body).toMatch(/IF NOT v_has_token THEN/);
    const branch = body.indexOf('IF NOT v_has_token THEN');
    const mint = body.indexOf('encode(extensions.gen_random_bytes(32)');
    expect(mint).toBeGreaterThan(branch);
    expect(
      body.slice(branch, mint),
      'the mint must sit INSIDE the "no live credential" branch',
    ).not.toContain('END IF');
  });

  it('never retires a live credential, so a phone claim cannot displace the owner of a thread', () => {
    expect(body).not.toMatch(/SET revoked_at/);
    expect(body).not.toMatch(/UPDATE public\.marketplace_farmer_tokens/);
    expect(body).toMatch(/'already_connected', v_has_token/);
    expect(sql).toMatch(/IF v_def LIKE '%UPDATE public\.marketplace_farmer_tokens%'/);
  });

  it('a registration is not a connection: no link and no message is written', () => {
    expect(body).not.toContain('marketplace_farmer_links');
    expect(body).not.toContain('farmer_messages');
    expect(sql).toMatch(/IF v_def LIKE '%marketplace_farmer_links%'/);
  });

  it('publishes nothing but the farmer himself', () => {
    expect(body).toMatch(/'farmer_id', v_farmer\.id/);
    expect(body).toMatch(/'token', v_token/);
    for (const forbidden of ['shop_name', 'owner_id', 'join_code', 'phone_key', 'cost_price']) {
      expect(body, `farmer_api_start must not answer with ${forbidden}`).not.toMatch(
        new RegExp(`'${forbidden}'`),
      );
    }
  });
});

describe('the rest of the chain is still the no-code chain', () => {
  it('0338 keeps the conversation door open to a shop the farmer can see', () => {
    const contact = read('0338_a_conversation_belongs_to_a_branch.sql');
    const body = functionBody(contact, 'farmer_api_contact_shop');
    expect(contact).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.farmer_api_contact_shop\(text, uuid\) TO anon/,
    );
    // The requirement, stated as a property: no code is read in that door either.
    expect(body).not.toContain('marketplace_shop_join_codes');
    expect(body).not.toMatch(/\bp_code\b/);
  });

  it('text, voice and photos all take the shop the farmer is looking at', () => {
    const messaging = read('0325_a_farmer_can_talk_to_the_shop_that_lists_for_him.sql');
    const media = read('0336_a_voice_note_is_still_a_message.sql');
    expect(functionBody(messaging, 'farmer_api_send_message')).toMatch(/p_shop_id uuid/);
    expect(media).toMatch(
      /farmer_api_send_attachment\(\s*p_token|CREATE OR REPLACE FUNCTION public\.farmer_api_send_attachment\([\s\S]{0,200}p_shop_id/,
    );
  });
});
