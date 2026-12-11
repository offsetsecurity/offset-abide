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

maybe("closing a finding", () => {
  beforeAll(start, 60_000);
  const done = { actionTaken: "Fixed.", verification: "Re-tested.", verifiedBy: "Internal audit" };
  it("needs the action, the check and who checked", async () => {
    const id = (await send("POST", "/api/v1/findings", { title: "T", description: "D" })).json().finding.id;
    const url = `/api/v1/findings/${id}`;
    expect((await send("PATCH", url, { status: "Closed" })).statusCode).toBe(400);
    expect((await send("PATCH", url, { status: "Closed", ...done })).statusCode).toBe(200);
    expect((await send("PATCH", url, { verifiedBy: "" })).statusCode).toBe(400);
  });
  it("cannot be skipped by creating it closed", async () => {
    expect((await send("POST", "/api/v1/findings", { title: "T", description: "D", status: "Closed" })).statusCode).toBe(400);
  });
});
