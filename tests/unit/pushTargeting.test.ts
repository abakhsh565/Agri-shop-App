/**
 * Push reaches the account it names — and a test backend reaches no phone at all.
 *
 * THE DEFECT THIS KEEPS FIXED. Owner-reported 2026-12-01: the phone in his hand rang whenever
 * GitHub ran the QA/E2E lanes against staging. Nothing in the pipeline was a broadcast: there is
 * no FCM topic and no all-devices call, and `0329` makes a token belong to exactly one account.
 * The leak was environmental — a staging backend using production's Firebase project, plus a real
 * installation whose token had been moved onto the test account by signing in on that phone — so
 * every event the suites generated was, correctly, delivered to that installation.
 *
 * WHAT IS ASSERTED
 *   1. One recipient per delivery, one query, filtered by that recipient. A future "just send it
 *      to everyone on this shop" shortcut fails here.
 *   2. No FCM topic or multicast endpoint: those are the only ways to bypass the device query.
 *   3. The sender suppresses delivery on a backend that is not production, and records the row as
 *      skipped (not sent, not failed) so the queue cannot lie or retry forever.
 *   4. The migration that adds that state also stops the cron tick from counting suppressed rows.
 */
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

const SENDER = read("supabase/functions/send-push/index.ts");
const DEVICES = read("supabase/migrations/0329_a_notification_reaches_a_pocket.sql");
const SUPPRESSION = read("supabase/migrations/0362_a_test_build_does_not_ring_a_real_phone.sql");

describe("push targets one recipient, never a crowd", () => {
  it("resolves devices by the delivery's own user or farmer", () => {
    const deviceRead = SENDER.slice(SENDER.indexOf('.from("push_devices")'));
    expect(deviceRead).toContain('.eq(first.user_id ? "user_id" : "farmer_id"');
    expect(deviceRead.slice(0, 200)).toContain('.is("revoked_at", null)');
  });

  it("has no topic or multicast path that could skip the device query", () => {
    expect(SENDER).not.toContain("/topics/");
    expect(SENDER).not.toMatch(/sendMulticast|sendEachForMulticast|sendAll/);
  });

  it("stores one owner per token, with a check that it cannot be both", () => {
    expect(DEVICES).toContain("token        text NOT NULL UNIQUE");
    expect(DEVICES).toContain("CHECK ((user_id IS NOT NULL) <> (farmer_id IS NOT NULL))");
  });
});

describe("a test backend does not ring a real phone", () => {
  it("recognises production by the project it runs against", () => {
    expect(SENDER).toContain('const PRODUCTION_PROJECT_REF = "gkswcfljxlutkfdvvqng"');
    expect(SENDER).toContain('Deno.env.get("SUPABASE_URL")');
    expect(SENDER).toContain('Deno.env.get("PUSH_ALLOW_NON_PRODUCTION")');
  });

  it("settles suppressed rows instead of claiming or retrying them", () => {
    expect(SENDER).toContain("skipped_at: new Date().toISOString()");
    expect(SENDER).toContain('skip_reason: "not sent: this backend is not production"');
    expect(SENDER).toContain('.is("skipped_at", null)');
    // Suppression happens before the senders are built: a configured key is not permission.
    expect(SENDER.indexOf("backendIsProduction() && !allowNonProductionPush()")).toBeLessThan(
      SENDER.indexOf("const senders = new Map"),
    );
  });

  it("keeps suppressed rows out of the dispatcher's wake-up", () => {
    expect(SUPPRESSION).toContain("skipped_at  timestamptz");
    expect(SUPPRESSION).toContain("skip_reason text");
    expect(SUPPRESSION).toContain("WHERE sent_at IS NULL AND skipped_at IS NULL");
    const tick = SUPPRESSION.slice(SUPPRESSION.indexOf("push_dispatch_tick"));
    expect(tick).toContain("skipped_at IS NULL");
    expect(tick).toContain("attempts < 5");
  });
});
