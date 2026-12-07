/**
 * farmerMessageIdempotency — a retried send is the same message.
 *
 * WHY THIS IS A GUARD. "The message appeared twice" is the failure a rural connection produces
 * most often: the row commits, the reply is lost, the phone retries. Nothing on the screen errors,
 * so the only way this stays fixed is a database constraint — which a later "cleanup" migration can
 * quietly drop without breaking any screen.
 *
 * The three properties asserted here are the whole mechanism:
 *   1. one nullable `client_id` and a partial unique index over it, so a duplicate cannot be stored;
 *   2. both senders take the caller's key and answer the first row instead of inserting again;
 *   3. the farmer's door is still reachable by `anon` and the owner's is still not.
 */

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  path.resolve(process.cwd(), 'supabase/migrations/0372_a_message_is_sent_once.sql'),
  'utf8',
);

function bodyOf(name: string, args: string): string {
  const start = sql.indexOf(`FUNCTION public.${name}(${args}`);
  expect(start, `${name}(${args}) is not defined`).toBeGreaterThan(-1);
  const end = sql.indexOf('$$;', start);
  expect(end, `${name} has no closing delimiter`).toBeGreaterThan(start);
  return sql.slice(start, end);
}

describe('a message is stored once per client key', () => {
  it('adds a nullable client_id, so history needs no backfill', () => {
    expect(sql).toMatch(/ADD COLUMN IF NOT EXISTS client_id uuid/);
  });

  it('makes the duplicate impossible in the schema, not in the caller', () => {
    expect(sql).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS farmer_messages_client_id_key[\s\S]*?\(shop_id, farmer_id, direction, client_id\)[\s\S]*?WHERE client_id IS NOT NULL/,
    );
  });
});

describe('both senders answer a retry with the first row', () => {
  it('takes the key on the owner side and reports the duplicate', () => {
    const body = bodyOf('send_farmer_message', '');
    expect(body).toMatch(/p_client_id\s+uuid DEFAULT NULL/);
    expect(body).toMatch(/'duplicate', true/);
    expect(body).toMatch(/client_id/);
  });

  it('takes the key on the farmer side and reports the duplicate', () => {
    const body = bodyOf('farmer_api_send_message', '');
    expect(body).toMatch(/p_client_id\s+uuid DEFAULT NULL/);
    expect(body).toMatch(/'duplicate', true/);
  });

  it('drops the old signatures instead of overloading them', () => {
    // Two callable functions with overlapping defaults is how PostgREST starts answering PGRST203
    // to a message the app sent correctly.
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS public\.send_farmer_message\(uuid, text, text\)/);
    expect(sql).toMatch(/DROP FUNCTION IF EXISTS public\.farmer_api_send_message\(text, text, uuid\)/);
  });
});

describe('the doors keep their audience', () => {
  it('leaves the farmer door with anon and without authenticated', () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.farmer_api_send_message\(text, text, uuid, uuid\) FROM PUBLIC, authenticated/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.farmer_api_send_message\(text, text, uuid, uuid\) TO anon/,
    );
  });

  it('leaves the owner door with authenticated and without anon', () => {
    expect(sql).toMatch(
      /REVOKE ALL ON FUNCTION public\.send_farmer_message\(uuid, text, text, uuid\) FROM PUBLIC, anon/,
    );
    expect(sql).toMatch(
      /GRANT EXECUTE ON FUNCTION public\.send_farmer_message\(uuid, text, text, uuid\) TO authenticated/,
    );
  });
});
