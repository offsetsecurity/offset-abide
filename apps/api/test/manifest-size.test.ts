import { describe, it, expect } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fetchRelease } from "../src/update/release.js";

describe("an update answer that never ends", () => {
  it("is given up on as soon as it is too big", async () => {
    const server = createServer((_req, res) => {
      const more = () => { if (!res.destroyed) res.write(Buffer.alloc(64 * 1024), () => setTimeout(more, 5)); };
      more();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/release.json`;
    await expect(fetchRelease(url, { keys: [], allowHttp: true, timeoutMs: 4000 })).rejects.toThrow(/more than a manifest/);
    server.closeAllConnections();
    server.close();
  }, 15_000);
});
