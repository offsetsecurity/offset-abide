import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

/**
 * The first-administrator route is open to anybody until an administrator
 * exists. Requests sent together used to pass the "is anyone there" count
 * before any of them had written, so each made an administrator.
 */
maybe("first run, five requests at the same moment", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp();
    await app.ready();
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it("makes one administrator", async () => {
    const answers = await Promise.all([1, 2, 3, 4, 5].map((n) =>
      app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
        payload: { username: `person${n}`, name: `Person ${n}`, email: `p${n}@example.test`, password: "correct-horse-battery-staple" } })));
    expect(answers.map((a) => a.statusCode).sort()).toEqual([201, 409, 409, 409, 409]);
    const { rows } = await query<{ n: number }>("select count(*) as n from users");
    expect(rows[0]!.n).toBe(1);
  });
});
