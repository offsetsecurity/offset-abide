import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";
import { resetAddressLimits } from "../src/auth/address-limit.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

/**
 * The limits were read before the password check and written after it, so
 * guesses sent all at once were all checked and barely counted.
 */
maybe("guesses sent at the same moment", { timeout: 60_000 }, () => {
  let app: FastifyInstance;
  const guess = (username: string, password: string, remoteAddress: string) =>
    app.inject({ method: "POST", url: "/api/v1/auth/login", remoteAddress, payload: { username, password } });
  const messages = async () =>
    (await query<{ entity_id: string }>("select entity_id from audit_log where action = 'Login failed'")).rows.map((r) => r.entity_id);

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp();
    await app.ready();
    await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "owner", name: "Owner", email: "owner@example.test", password: "correct-horse-battery-staple" } });
  }, 60_000);

  beforeEach(async () => {
    resetAddressLimits();
    await query("delete from audit_log");
    await query("update users set failed_logins = 0, locked_until = null");
  });

  afterAll(async () => {
    resetAddressLimits();
    await app?.close();
    await pool.end();
  });

  it("checks no more than five of forty for one account from one address, and counts them", async () => {
    const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => guess("owner", `wrong-wrong-${i}`, "10.2.0.1")));
    expect(answers.filter((a) => a.statusCode === 200)).toHaveLength(0);
    expect((await messages()).filter((m) => m.includes("bad password"))).toHaveLength(5);
    const { rows } = await query<{ failed_logins: number; locked_until: string | null }>("select failed_logins, locked_until from users");
    expect(rows[0]!.failed_logins).toBe(5);
    expect(rows[0]!.locked_until).toBeNull();
  });

  it("checks no more than twenty from one address", async () => {
    const answers = await Promise.all(Array.from({ length: 40 }, (_, i) => guess(`nobody${i}`, "wrong-wrong-wrong", "10.3.0.1")));
    expect(answers.filter((a) => a.statusCode === 401)).toHaveLength(20);
    expect(answers.filter((a) => a.statusCode === 429)).toHaveLength(20);
  });

  it("still signs the right person in", async () => {
    expect((await guess("owner", "correct-horse-battery-staple", "10.4.0.1")).statusCode).toBe(200);
  });
});
