import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";
import { issueTemporaryPassword } from "../src/auth/temporary.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

/**
 * With email off, the way back in is a temporary password printed at the server
 * console. A stranger pressing "Forgot password?" used to replace it with one
 * that could not be sent to anybody.
 */
maybe("Forgot password when email cannot be sent", { timeout: 60_000 }, () => {
  let app: FastifyInstance;
  const PASSWORD = "correct-horse-battery-staple";

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "password_resets", "sessions", "users", "settings"]) await query(`delete from ${t}`);
    app = await buildApp();
    await app.ready();
    await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "owner", name: "Owner", email: "owner@example.test", password: PASSWORD } });
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  const forgotThenSignIn = async (remoteAddress: string): Promise<number> => {
    // A clean slate, so the hourly limit is not what spares the console password.
    await query("delete from password_resets");
    const { rows } = await query<{ id: string }>("select id from users where username = 'owner'");
    const fromTheConsole = await issueTemporaryPassword(rows[0]!.id, null);
    await app.inject({ method: "POST", url: "/api/v1/auth/forgot", remoteAddress, payload: { identifier: "owner" } });
    await new Promise((r) => setTimeout(r, 2500));
    return (await app.inject({ method: "POST", url: "/api/v1/auth/login", remoteAddress, payload: { username: "owner", password: fromTheConsole } })).statusCode;
  };

  it("leaves the console password working when email is off", async () => {
    expect(await forgotThenSignIn("10.5.0.1")).toBe(200);
  });

  it("leaves it working when the mail server does not answer", async () => {
    await query(
      `insert into settings (key, value) values ('smtp', $1) on conflict(key) do update set value = excluded.value`,
      [JSON.stringify({ provider: "custom", enabled: true, host: "127.0.0.1", port: 1, secure: false, username: "", passwordEnc: "", fromAddress: "abide@example.test", fromName: "Abide", rejectUnauthorized: false })],
    );
    expect(await forgotThenSignIn("10.5.0.2")).toBe(200);
  });
});

maybe("Forgot password while a console password is waiting and email works", { timeout: 60_000 }, () => {
  it("leaves the console password working", async () => {
    const { SMTPServer } = await import("smtp-server");
    const server = new SMTPServer({ authOptional: true, onData(stream, _s, done) { stream.on("data", () => undefined); stream.on("end", () => done()); } });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.server.address() as import("node:net").AddressInfo).port;
    const { buildApp: build } = await import("../src/app.js");
    const { query: q } = await import("../src/db/pool.js");
    await q("delete from password_resets");
    await q(
      `insert into settings (key, value) values ('smtp', $1) on conflict(key) do update set value = excluded.value`,
      [JSON.stringify({ provider: "custom", enabled: true, host: "127.0.0.1", port, secure: false, username: "", passwordEnc: "", fromAddress: "abide@example.test", fromName: "Abide", rejectUnauthorized: false })],
    );
    const app = await build();
    await app.ready();
    const { rows } = await q<{ id: string }>("select id from users where username = 'owner'");
    const { issueTemporaryPassword: issue } = await import("../src/auth/temporary.js");
    const fromTheConsole = await issue(rows[0]!.id, null);
    await app.inject({ method: "POST", url: "/api/v1/auth/forgot", remoteAddress: "10.5.0.3", payload: { identifier: "owner" } });
    await new Promise((r) => setTimeout(r, 2500));
    const res = await app.inject({ method: "POST", url: "/api/v1/auth/login", remoteAddress: "10.5.0.3", payload: { username: "owner", password: fromTheConsole } });
    expect(res.statusCode).toBe(200);
    await app.close();
    await new Promise<void>((r) => server.close(() => r()));
  });
});

afterAll(async () => {
  if (process.env["E2E_DATABASE_URL"]) await pool.end();
});
