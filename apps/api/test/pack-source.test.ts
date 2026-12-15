import { describe, it, expect } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The pack's JSON files are made from its source files. If someone edits the
 * JSON by hand, the next build quietly puts the old words back.
 */
const pack = fileURLToPath(new URL("../../../packs/abide", import.meta.url));

describe("the Abide pack", () => {
  it("is exactly what its source files build", () => {
    const dir = mkdtempSync(join(tmpdir(), "pack-"));
    try {
      cpSync(join(pack, "source"), join(dir, "source"), { recursive: true });
      execFileSync(process.execPath, [join(dir, "source", "build.mjs")], { stdio: "pipe" });
      for (const file of ["controls.json", "guide.json", "themes.json"]) {
        expect(JSON.parse(readFileSync(join(dir, file), "utf8")), file).toEqual(JSON.parse(readFileSync(join(pack, file), "utf8")));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
