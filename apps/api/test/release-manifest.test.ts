import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../../deploy/release/make-manifest.mjs", import.meta.url));

describe("the release list", () => {
  // 0.3.3 and earlier refuse the whole list, on every kind of install, if it
  // has a Docker entry without the two updater image fields. There is no
  // updater image any more, so the list has no Docker entry at all.
  it("has no Docker entry, so installed 0.3.3 copies can still read it", () => {
    const dir = mkdtempSync(join(tmpdir(), "offset-manifest-"));
    writeFileSync(join(dir, "offset-abide-1.2.3-linux-x64.tar.gz"), "linux");
    writeFileSync(join(dir, "OffsetAbide-1.2.3-setup.exe"), "windows");
    writeFileSync(join(dir, "images.json"), JSON.stringify({
      abide: { image: "ghcr.io/offsetsecurity/offset-abide", digest: `sha256:${"a".repeat(64)}` },
    }));
    const out = join(dir, "release.json");
    execFileSync(process.execPath, [
      script, "--version", "1.2.3", "--only", "abide", "--base-url", "https://x.example/v1.2.3",
      "--files", dir, "--images", join(dir, "images.json"), "--out", out,
    ]);
    const release = JSON.parse(readFileSync(out, "utf8"));
    expect(Object.keys(release.products.abide).sort()).toEqual(["linux", "windows"]);
  });
});
