import { verifyPassword } from "../src/auth/password.js";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;
const PASSWORD = "correct-horse-battery-staple";

let app: FastifyInstance;
type Who = { cookie: string; "x-csrf-token": string };
const jarOf = (res: { headers: Record<string, unknown> }): Who => {
  const jar = ([] as string[]).concat((res.headers["set-cookie"] as string[]) ?? []).map((c) => c.split(";")[0]!);
  return { cookie: jar.join("; "), "x-csrf-token": jar.find((c) => c.startsWith("offset_csrf="))?.slice(12) ?? "" };
};
let admin: Who;
async function start(): Promise<void> {
  await migrate();
  for (const t of ["audit_log", "password_resets", "sessions", "users", "settings"]) await query(`delete from ${t}`);
  app = await buildApp();
  await app.ready();
  admin = jarOf(await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
    payload: { username: "owner", name: "Owner", email: "owner@example.test", password: PASSWORD } }));
}
const send = (method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: object, who: Who = admin) =>
  app.inject({ method, url, headers: who, ...(payload ? { payload } : {}) });
async function person(username: string, role: string): Promise<Who> {
  await send("POST", "/api/v1/users", { username, name: username, email: `${username}@example.test`, role, password: PASSWORD });
  return jarOf(await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { username, password: PASSWORD } }));
}
afterAll(async () => {
  await app?.close();
  if (process.env["E2E_DATABASE_URL"]) await pool.end();
});

vi.mock("../src/auth/password.js", async (original) => {
  const m = await original<typeof import("../src/auth/password.js")>();
  return { ...m, verifyPassword: vi.fn(m.verifyPassword) };
});

maybe("refusing a shut account", { timeout: 60_000 }, () => {
  beforeAll(start, 60_000);
  const attempt = (username: string) =>
    app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { username, password: "wrong-wrong-wrong" } });

  it("checks the password for a locked account", async () => {
    await query("update users set locked_until = '2999-01-01T00:00:00.000Z'");
    vi.mocked(verifyPassword).mockClear();
    expect((await attempt("owner")).statusCode).toBe(401);
    expect(verifyPassword).toHaveBeenCalled();
  });

  it("checks the password for a disabled account", async () => {
    await person("gone", "readonly");
    await query("update users set disabled = 1 where username = 'gone'");
    vi.mocked(verifyPassword).mockClear();
    expect((await attempt("gone")).statusCode).toBe(401);
    expect(verifyPassword).toHaveBeenCalled();
  });
});
