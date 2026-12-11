import { describe, it, expect, afterAll, beforeAll } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;
const FUTURE = "999_from_a_newer_version.sql";
const forget = () => query("delete from schema_migrations where name = $1", [FUTURE]);

afterAll(async () => {
  if (process.env["E2E_DATABASE_URL"]) {
    await forget();
    await pool.end();
  }
});

maybe("a database made by a newer version", () => {
  beforeAll(async () => {
    await migrate();
    await query("insert into schema_migrations (name, sha256) values ($1, $2)", [FUTURE, "0".repeat(64)]);
  });

  it("is refused, saying to update this server first", async () => {
    await expect(migrate()).rejects.toThrow(/newer version.*Update this server first/s);
  });

  it("opens again once the program knows every change in it", async () => {
    await forget();
    await expect(migrate()).resolves.toMatchObject({ applied: [] });
  });
});
