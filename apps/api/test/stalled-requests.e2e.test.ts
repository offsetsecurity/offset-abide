import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { connect, type AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { migrate } from "../src/db/migrate.js";
import { pool } from "../src/db/pool.js";

const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

/** A request that stops arriving, or trickles, is closed; it used to be held for ever. */
maybe("requests that never finish arriving", { timeout: 30_000 }, () => {
  let idle: FastifyInstance;
  let trickle: FastifyInstance;

  beforeAll(async () => {
    await migrate();
    idle = await buildApp({ socketIdleTimeoutMs: 1_500 });
    trickle = await buildApp({ bodyTimeoutMs: 1_500 });
    await idle.listen({ port: 0, host: "127.0.0.1" });
    await trickle.listen({ port: 0, host: "127.0.0.1" });
  }, 60_000);

  afterAll(async () => {
    idle?.server.closeAllConnections();
    trickle?.server.closeAllConnections();
    await idle?.close();
    await trickle?.close();
    await pool.end();
  });

  const heldFor = (app: FastifyInstance, drip: boolean): Promise<number> =>
    new Promise((resolve) => {
      const started = Date.now();
      let timer: NodeJS.Timeout | undefined;
      const socket = connect((app.server.address() as AddressInfo).port, "127.0.0.1", () => {
        socket.write("POST /api/v1/auth/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{");
        if (drip) timer = setInterval(() => socket.write(" "), 200);
      });
      const done = () => {
        clearInterval(timer);
        clearTimeout(giveUp);
        socket.destroy();
        resolve(Date.now() - started);
      };
      const giveUp = setTimeout(done, 8_000);
      socket.on("data", () => undefined);
      socket.on("close", done);
      socket.on("error", () => undefined);
    });

  it("closes one that goes quiet", async () => {
    expect(await heldFor(idle, false)).toBeLessThan(6_000);
  });

  it("closes one that sends a byte now and then", async () => {
    expect(await heldFor(trickle, true)).toBeLessThan(6_000);
  });
});
