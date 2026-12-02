import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Realtime only hands an UPDATE or a DELETE to another device when the table's replica identity is
 * FULL: with row-level security on, Realtime evaluates the policies against the whole old row, and
 * the default identity carries only the primary key in the WAL. The failure is silent — inserts
 * arrive, edits never do — which is exactly how a photo changed on the owner's phone stayed stale on
 * the employee's phone (owner report, 2026-11-25).
 *
 * This guard ties the two halves together: every table a store subscribes to must be given a FULL
 * replica identity in some migration. Adding a new feed without it fails here instead of going
 * quietly dead on every other phone.
 */

const ROOT = path.resolve(__dirname, "../..");
const STORES = path.join(ROOT, "src/stores");
const MIGRATIONS = path.join(ROOT, "supabase/migrations");

function subscribedTables(): string[] {
  const tables = new Set<string>();
  for (const file of readdirSync(STORES)) {
    if (!file.endsWith(".ts")) continue;
    const source = readFileSync(path.join(STORES, file), "utf8");
    for (const match of source.matchAll(/table:\s*"([a-z_]+)"/g)) tables.add(match[1]);
  }
  return [...tables].sort();
}

function migrationSource(): string {
  return readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith(".sql"))
    .map((file) => readFileSync(path.join(MIGRATIONS, file), "utf8"))
    .join("\n");
}

/**
 * The tables a migration marks FULL, read from the files that do it.
 *
 * The statement is built with `format()` so the migration can loop, which means the table name and
 * `REPLICA IDENTITY FULL` are not adjacent in the text: what ties them together is the table list
 * the loop iterates. Only that assignment is read — a name mentioned in a comment or in the
 * migration's own proof block is not coverage, and reading the whole file would have made this
 * guard pass while a table was missing from the loop (found by breaking it on purpose).
 */
function tablesMarkedFull(): string[] {
  const covered = new Set<string>();
  for (const file of readdirSync(MIGRATIONS)) {
    if (!file.endsWith(".sql")) continue;
    const source = readFileSync(path.join(MIGRATIONS, file), "utf8");
    if (!source.includes("REPLICA IDENTITY FULL")) continue;
    for (const list of source.matchAll(/v_tables\s*(?:constant\s*)?text\[\]\s*:=\s*ARRAY\[([\s\S]*?)\]/g)) {
      for (const match of list[1].matchAll(/'([a-z_]+)'/g)) covered.add(match[1]);
    }
  }
  return [...covered].sort();
}

describe("realtime replica identity", () => {
  const tables = subscribedTables();
  const sql = migrationSource();

  it("finds the feeds the app actually subscribes to", () => {
    // Non-vacuous: if the extraction broke, every assertion below would pass for free.
    expect(tables.length).toBeGreaterThanOrEqual(8);
    expect(tables).toContain("products");
    expect(tables).toContain("customers");
  });

  it("gives every subscribed table a FULL replica identity", () => {
    const covered = tablesMarkedFull();
    expect(covered.length).toBeGreaterThanOrEqual(8);
    const missing = tables.filter((table) => !covered.includes(table));
    expect(missing).toEqual([]);
  });

  it("publishes every subscribed table to the realtime feed", () => {
    const unpublishable = tables.filter((table) => {
      const literal = new RegExp(`'${table}'`);
      return !literal.test(sql);
    });
    expect(unpublishable).toEqual([]);
  });
});
