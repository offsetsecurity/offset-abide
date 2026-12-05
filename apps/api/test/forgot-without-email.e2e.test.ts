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
    await pool.end();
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
