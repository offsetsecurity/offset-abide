import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { db, pool } from "../src/db/pool.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

afterAll(async () => {
  if (process.env["E2E_DATABASE_URL"]) await pool.end();
});

maybe("the database's links between tables", () => {
  beforeAll(async () => {
    await migrate();
  });

  it("each have an index, so deleting or looking up a row does not read the whole table", () => {
    const tables = db.prepare("select name from sqlite_master where type = 'table' and name not like 'sqlite_%'").pluck().all() as string[];
    const missing: string[] = [];
    for (const table of tables) {
      const indexes = (db.prepare(`pragma index_list("${table}")`).all() as { name: string }[]).map(
        (i) => (db.prepare(`pragma index_info("${i.name}")`).all() as { seqno: number; name: string }[]).find((c) => c.seqno === 0)?.name,
      );
      for (const fk of db.prepare(`pragma foreign_key_list("${table}")`).all() as { from: string }[]) {
        if (!indexes.includes(fk.from)) missing.push(`${table}.${fk.from}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
