import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";
import { resetAddressLimits } from "../src/auth/address-limit.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;
const PASSWORD = "correct-horse-battery-staple";

/**
 * Five wrong passwords used to lock the account for everyone, so a stranger
 * could keep the only administrator out for as long as they cared to. The
 * lock now falls on the address doing the guessing.
 */
maybe("a stranger guessing at an account", { timeout: 60_000 }, () => {
  let app: FastifyInstance;
  const sign = (password: string, remoteAddress: string, username = "owner") =>
    app.inject({ method: "POST", url: "/api/v1/auth/login", remoteAddress, payload: { username, password } });

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users"]) await query(`delete from ${t}`);
    app = await buildApp();
    await app.ready();
    await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "owner", name: "Owner", email: "owner@example.test", password: PASSWORD } });
  }, 60_000);

  beforeEach(async () => {
    resetAddressLimits();
    await query("update users set failed_logins = 0, locked_until = null");
  });

  afterAll(async () => {
    resetAddressLimits();
    await app?.close();
  });

  it("is locked out themselves, and the owner is not", async () => {
    for (let i = 0; i < 5; i++) expect((await sign(`wrong-wrong-${i}`, "10.6.0.1")).statusCode).toBe(401);
    // Even the right password, from the address that was guessing.
    expect((await sign(PASSWORD, "10.6.0.1")).statusCode).toBe(401);
    expect((await sign(PASSWORD, "10.6.0.2")).statusCode).toBe(200);
  });

  it("with many addresses still meets a limit on the account", async () => {
    // Fifty failures: ten addresses, five each.
    for (let a = 1; a <= 10; a++) for (let i = 0; i < 5; i++) await sign(`wrong-wrong-${a}-${i}`, `10.7.0.${a}`);
    expect((await sign(PASSWORD, "10.7.1.1")).statusCode).toBe(401);
    const { rows } = await query<{ locked_until: string | null }>("select locked_until from users");
    expect(rows[0]!.locked_until).not.toBeNull();
  });

  it("starts counting again once an account lock has run out", async () => {
    await query("update users set failed_logins = 50, locked_until = '2020-01-01T00:00:00.000Z'");
    await sign("wrong-wrong-wrong", "10.8.0.1");
    expect((await sign(PASSWORD, "10.8.0.2")).statusCode).toBe(200);
  });

  it("is let back in by an administrator's unlock", async () => {
    const admin = await sign(PASSWORD, "10.9.0.9");
    const jar = ([] as string[]).concat(admin.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]!);
    const headers = { cookie: jar.join("; "), "x-csrf-token": jar.find((c) => c.startsWith("offset_csrf="))!.slice(12) };
    for (let i = 0; i < 5; i++) await sign(`wrong-wrong-${i}`, "10.9.0.1");
    const { rows } = await query<{ id: string }>("select id from users");
    await app.inject({ method: "POST", url: `/api/v1/users/${rows[0]!.id}/unlock`, headers, payload: {} });
    expect((await sign(PASSWORD, "10.9.0.1")).statusCode).toBe(200);
  });
});

maybe("an administrator looking at a person whose address is locked out", () => {
  it("is told, so the Unlock button is there to press", async () => {
    const { buildApp: build } = await import("../src/app.js");
    const { query: q } = await import("../src/db/pool.js");
    const { migrate: up } = await import("../src/db/migrate.js");
    resetAddressLimits();
    await up();
    for (const t of ["sessions", "users"]) await q(`delete from ${t}`);
    const app = await build();
    await app.ready();
    const boot = await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "boss", name: "Boss", email: "boss@example.test", password: PASSWORD } });
    const cookie = ([] as string[]).concat(boot.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; ");
    const listed = async () => (await app.inject({ method: "GET", url: "/api/v1/users", headers: { cookie } })).json().users[0];
    expect((await listed()).address_locked).toBe(0);
    for (let i = 0; i < 5; i++) {
      await app.inject({ method: "POST", url: "/api/v1/auth/login", remoteAddress: "10.11.0.1", payload: { username: "boss", password: `wrong-wrong-${i}` } });
    }
    expect((await listed()).address_locked).toBe(1);
    await app.close();
    resetAddressLimits();
  }, 60_000);
});

afterAll(async () => {
  if (process.env["E2E_DATABASE_URL"]) await pool.end();
});
