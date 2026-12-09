import { describe, it, expect } from "vitest";
import { oneAtATime } from "../src/lib/one-at-a-time.js";

describe("queued work that fails", () => {
  it("tells its caller and leaves nothing unhandled", async () => {
    const loose: unknown[] = [];
    const note = (reason: unknown) => loose.push(reason);
    process.on("unhandledRejection", note);
    await expect(oneAtATime("k", async () => { throw new Error("database is locked"); })).rejects.toThrow("locked");
    await new Promise((r) => setTimeout(r, 50));
    process.off("unhandledRejection", note);
    expect(loose).toEqual([]);
  });
});
