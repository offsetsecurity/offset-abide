import { safeFileName } from "../src/lib/files.js";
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

maybe("typed text", () => {
  beforeAll(start, 60_000);
  const add = (body: object) => send("POST", "/api/v1/evidence", body);
  it("joins a line break in a name into one line", async () => {
    const res = await add({ name: "Report\r\nBcc: someone@example.test" });
    expect(res.statusCode).toBe(201);
    expect(res.json().evidence.name).toBe("Report Bcc: someone@example.test");
  });
  it("takes the reversing mark out of a file name", () => {
    expect(safeFileName("invoice\u202Efdp.exe")).toBe("invoicefdp.exe");
  });
  it("refuses a NUL and a mark that reverses the text", async () => {
    expect((await add({ name: "a\u0000b" })).statusCode).toBe(400);
    expect((await add({ name: "invoice\u202Efdp.exe" })).statusCode).toBe(400);
  });
  it("keeps Arabic names", async () => {
    expect((await add({ name: "\u0633\u064a\u0627\u0633\u0629 \u0627\u0644\u0648\u0635\u0648\u0644" })).statusCode).toBe(201);
  });
});
