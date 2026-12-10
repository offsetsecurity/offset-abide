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

const upload = (id: string, text: string) =>
  app.inject({ method: "POST", url: `/api/v1/evidence/${id}/file`,
    headers: { ...admin, "content-type": "multipart/form-data; boundary=XX" },
    payload: `--XX\r\ncontent-disposition: form-data; name="file"; filename="a.txt"\r\ncontent-type: text/plain\r\n\r\n${text}\r\n--XX--\r\n` });

maybe("the audit trail", { timeout: 60_000 }, () => {
  beforeAll(start, 60_000);
  const count = async (action: string) =>
    (await query<{ n: number }>("select count(*) as n from audit_log where action = $1", [action])).rows[0]!.n;

  it("records a download of an evidence file", async () => {
    const id = (await send("POST", "/api/v1/evidence", { name: "Proof" })).json().evidence.id;
    expect((await upload(id, "hello")).statusCode).toBe(201);
    expect((await send("GET", `/api/v1/evidence/${id}/file`)).statusCode).toBe(200);
    expect(await count("Evidence file downloaded")).toBe(1);
  });

  it("records a refused request", async () => {
    const reader = await person("reader", "readonly");
    expect((await send("GET", "/api/v1/users", undefined, reader)).statusCode).toBe(403);
    // Asking again does not add a second line.
    expect((await send("GET", "/api/v1/users", undefined, reader)).statusCode).toBe(403);
    await new Promise((r) => setTimeout(r, 200));
    expect(await count("Request refused")).toBe(1);
  });
});
