import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";
import { issueTemporaryPassword } from "../src/auth/temporary.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

/**
 * A temporary password may only be used to choose a new one. The guard used to
 * read the address as typed, while the router decodes it first, so writing
 * "/api/" as "/%61pi/" walked straight past it (security check, Dec 2026).
 */
maybe("a temporary-password session, however the address is written", () => {
  let app: FastifyInstance;
  let cookie = "";

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "password_resets", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp();
    await app.ready();
    await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "owner", name: "Owner", email: "owner@example.test", password: "correct-horse-battery-staple" } });
    const { rows } = await query<{ id: string }>("select id from users where username = 'owner'");
    const temporary = await issueTemporaryPassword(rows[0]!.id, null);
    const login = await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { username: "owner", password: temporary } });
    cookie = ([] as string[]).concat(login.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; ");
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it.each(["/api/v1/users", "/%61pi/v1/users", "/a%70i/v1/users", "/%61%70%69/v1/users"])("is refused at %s", async (url) => {
    const res = await app.inject({ method: "GET", url, headers: { cookie } });
    expect(res.statusCode).toBe(403);
  });

  it("can still see who it is", async () => {
    expect((await app.inject({ method: "GET", url: "/api/v1/auth/me", headers: { cookie } })).statusCode).toBe(200);
  });
});
