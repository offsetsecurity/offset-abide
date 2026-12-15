import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool } from "../src/db/pool.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;
let app: FastifyInstance;

afterAll(async () => {
  await app?.close();
  if (process.env["E2E_DATABASE_URL"]) await pool.end();
});

maybe("when the server's disk is full", () => {
  beforeAll(async () => {
    await migrate();
    app = await buildApp();
    const fail = (code: string, message: string) => async () => { throw Object.assign(new Error(message), { code }); };
    app.get("/__full-db", fail("SQLITE_FULL", "database or disk is full"));
    app.get("/__full-file", fail("ENOSPC", "ENOSPC: no space left on device, write"));
    app.get("/__other", fail("EOTHER", "something else broke"));
    await app.ready();
  }, 60_000);

  it("says so, instead of 'Something went wrong'", async () => {
    for (const url of ["/__full-db", "/__full-file"]) {
      const res = await app.inject({ url });
      expect(res.statusCode, url).toBe(507);
      expect(res.json().error).toMatch(/disk on the server is full.*free some space/i);
    }
  });

  it("leaves every other failure as it was", async () => {
    const res = await app.inject({ url: "/__other" });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "Something went wrong." });
  });
});
