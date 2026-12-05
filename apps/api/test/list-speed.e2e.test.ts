import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query, withTransaction } from "../src/db/pool.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

/**
 * today() was worked out afresh for every row, several times a row, and each
 * time built a date formatter: 5,000 evidence rows took seconds, during which
 * the server answered nobody else.
 */
maybe("the evidence list with 5,000 rows", { timeout: 120_000 }, () => {
  let app: FastifyInstance;
  let cookie = "";

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users", "evidence"]) await query(`delete from ${t}`);
    app = await buildApp();
    await app.ready();
    const boot = await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "owner", name: "Owner", email: "owner@example.test", password: "correct-horse-battery-staple" } });
    cookie = ([] as string[]).concat(boot.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; ");
    await withTransaction(async (tx) => {
      for (let i = 0; i < 5000; i++) {
        await tx.query("insert into evidence (id, name, collected_date) values ($1, $2, '2026-01-01')", [randomUUID(), `Evidence ${i}`]);
      }
    });
  }, 90_000);

  afterAll(async () => {
    await query("delete from evidence");
    await app?.close();
    await pool.end();
  });

  it("answers quickly", async () => {
    const started = performance.now();
    const res = await app.inject({ method: "GET", url: "/api/v1/evidence", headers: { cookie } });
    const took = performance.now() - started;
    expect(res.statusCode).toBe(200);
    expect(res.json().evidence).toHaveLength(5000);
    console.log(`evidence list: ${Math.round(took)} ms`);
    expect(took).toBeLessThan(1200);
  });
});
