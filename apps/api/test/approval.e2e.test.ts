import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { FastifyInstance, InjectOptions } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool, query } from "../src/db/pool.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

/**
 * "Approved" and "Accepted" say that somebody with the authority decided. A
 * contributor could write either one in anybody's name, so only an
 * administrator records them now.
 */
maybe("who may record an approval or an accepted risk", () => {
  let app: FastifyInstance;
  const sessions: Record<string, { cookie: string; "x-csrf-token": string }> = {};
  const send = (who: string, method: InjectOptions["method"], url: string, payload?: object) =>
    app.inject({ method: method!, url, headers: sessions[who]!, ...(payload ? { payload } : {}) });
  const keep = (who: string, res: { headers: Record<string, unknown> }) => {
    const jar = ([] as string[]).concat((res.headers["set-cookie"] as string[]) ?? []).map((c) => c.split(";")[0]!);
    sessions[who] = { cookie: jar.join("; "), "x-csrf-token": jar.find((c) => c.startsWith("offset_csrf="))!.slice(12) };
  };

  beforeAll(async () => {
    await migrate();
    for (const t of ["audit_log", "sessions", "users", "policies", "risks"]) await query(`delete from ${t}`);
    app = await buildApp();
    await app.ready();
    keep("admin", await app.inject({ method: "POST", url: "/api/v1/auth/bootstrap",
      payload: { username: "owner", name: "Owner", email: "owner@example.test", password: "correct-horse-battery-staple" } }));
    await send("admin", "POST", "/api/v1/users", { username: "sam", name: "Sam", email: "sam@example.test", role: "contributor", password: "a-long-enough-password-1" });
    keep("sam", await app.inject({ method: "POST", url: "/api/v1/auth/login", payload: { username: "sam", password: "a-long-enough-password-1" } }));
  }, 60_000);

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  it("stops a contributor creating an approved policy or naming an approver", async () => {
    expect((await send("sam", "POST", "/api/v1/policies", { name: "A", status: "Approved", approver: "Owner" })).statusCode).toBe(403);
    expect((await send("sam", "POST", "/api/v1/policies", { name: "B", approver: "Owner" })).statusCode).toBe(403);
  });

  it("lets a contributor draft, and an administrator approve", async () => {
    const made = await send("sam", "POST", "/api/v1/policies", { name: "C", version: "1.0" });
    expect(made.statusCode).toBe(201);
    const id = made.json().policy.id as string;
    expect((await send("sam", "PATCH", `/api/v1/policies/${id}`, { status: "Approved" })).statusCode).toBe(403);
    expect((await send("admin", "PATCH", `/api/v1/policies/${id}`, { status: "Approved", approver: "The Board", approvalDate: "2026-12-01" })).statusCode).toBe(200);
    // The contributor may still keep it up to date, sending back what is there already.
    expect((await send("sam", "PATCH", `/api/v1/policies/${id}`, { notes: "typo fixed", status: "Approved", approver: "The Board", approvalDate: "2026-12-01" })).statusCode).toBe(200);
    // A new version is not the approved one.
    expect((await send("sam", "PATCH", `/api/v1/policies/${id}`, { version: "2.0" })).statusCode).toBe(403);
    expect((await send("sam", "PATCH", `/api/v1/policies/${id}`, { version: "2.0", status: "Draft" })).statusCode).toBe(200);
  });

  it("stops a contributor accepting a risk, and lets an administrator", async () => {
    expect((await send("sam", "POST", "/api/v1/risks", { title: "R0", likelihood: 5, impact: 5, status: "Accepted", acceptedBy: "Owner" })).statusCode).toBe(403);
    const id = (await send("sam", "POST", "/api/v1/risks", { title: "R1", likelihood: 5, impact: 5 })).json().risk.id as string;
    expect((await send("sam", "PATCH", `/api/v1/risks/${id}`, { status: "Accepted", acceptedBy: "Owner" })).statusCode).toBe(403);
    expect((await send("admin", "PATCH", `/api/v1/risks/${id}`, { status: "Accepted", acceptedBy: "Owner", acceptedDate: "2026-12-01" })).statusCode).toBe(200);
    expect((await send("sam", "PATCH", `/api/v1/risks/${id}`, { description: "more detail", status: "Accepted", acceptedBy: "Owner", acceptedDate: "2026-12-01" })).statusCode).toBe(200);
    expect((await send("sam", "PATCH", `/api/v1/risks/${id}`, { acceptedBy: "Somebody Else" })).statusCode).toBe(403);
  });

  it("never leaves an accepted risk with nobody named", async () => {
    const id = (await send("admin", "POST", "/api/v1/risks", { title: "R2", likelihood: 2, impact: 2, status: "Accepted", acceptedBy: "Owner" })).json().risk.id as string;
    expect((await send("admin", "PATCH", `/api/v1/risks/${id}`, { acceptedBy: null })).statusCode).toBe(400);
    expect((await send("admin", "PATCH", `/api/v1/risks/${id}`, { acceptedBy: "" })).statusCode).toBe(400);
    // Moving it away from Accepted may clear the name.
    expect((await send("admin", "PATCH", `/api/v1/risks/${id}`, { status: "Open", acceptedBy: null })).statusCode).toBe(200);
  });
});

maybe("a contributor and a decision already recorded", () => {
  it("cannot be blanked while it still stands", async () => {
    const { checkPolicyApproval, checkRiskAcceptance } = await import("../src/auth/approval.js");
    const policy = { status: "Approved", approver: "The Board", approval_date: "2026-12-01", version: "1.0" };
    const risk = { status: "Accepted", accepted_by: "Owner", accepted_date: "2026-12-01" };
    for (const body of [{ approver: "" }, { approvalDate: null }]) {
      expect(() => checkPolicyApproval("contributor", body, policy)).toThrow(/Only an administrator/);
    }
    for (const body of [{ acceptedBy: "" }, { acceptedDate: null }]) {
      expect(() => checkRiskAcceptance("contributor", body, risk)).toThrow(/Only an administrator/);
    }
    // Withdrawing the whole thing may clear it.
    expect(() => checkPolicyApproval("contributor", { status: "Draft", approver: "", approvalDate: null }, policy)).not.toThrow();
    expect(() => checkRiskAcceptance("contributor", { status: "Open", acceptedBy: null, acceptedDate: null }, risk)).not.toThrow();
  });
});
