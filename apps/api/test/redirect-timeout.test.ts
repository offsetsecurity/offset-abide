import { describe, it, expect } from "vitest";
import { connect, type AddressInfo } from "node:net";
import { dualServerFactory } from "../src/tls/server.js";

/**
 * Plain HTTP arriving on the HTTPS port goes to a server that never listens,
 * so Node never applies its request timeouts to it. A header line every few
 * seconds held the connection for ever.
 */
describe("a plain request that trickles in on the HTTPS port", () => {
  it("is closed", async () => {
    const server = dualServerFactory({} as never, { idleMs: 60_000, requestMs: 60_000, plainMs: 1_000 })(() => undefined);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const held = await new Promise<number>((resolve) => {
      const started = Date.now();
      let drip: NodeJS.Timeout | undefined;
      const socket = connect((server.address() as AddressInfo).port, "127.0.0.1", () => {
        socket.write("GET / HTTP/1.1\r\nHost: x\r\n");
        drip = setInterval(() => socket.write("X-More: 1\r\n"), 200);
      });
      const done = () => {
        clearInterval(drip);
        clearTimeout(giveUp);
        socket.destroy();
        resolve(Date.now() - started);
      };
      const giveUp = setTimeout(done, 5_000);
      socket.on("data", () => undefined);
      socket.on("close", done);
      socket.on("error", () => undefined);
    });
    server.close();
    expect(held).toBeLessThan(3_000);
  }, 15_000);
});
