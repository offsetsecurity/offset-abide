import { describe, it, expect } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The list of everything inside a release, made by the release workflow. */
const script = fileURLToPath(new URL("../../../deploy/release/make-sbom.mjs", import.meta.url));

const lockfile = `lockfileVersion: '9.0'

importers:

  apps/web:
    dependencies:
      preact:
        specifier: ^10.24.3
        version: 10.29.8
    devDependencies:
      vite:
        specifier: ^5.0.0
        version: 5.4.0

packages:

  '@fastify/static@8.0.0':
    resolution: {integrity: sha512-${Buffer.from("made-up").toString("base64")}}
`;

const collected = {
  node: "24.0.0",
  openssl: "3.5.0",
  alpine: "3.25.0",
  npm: [{ name: "@fastify/static", version: "8.0.0", license: "MIT" }, { name: "unlicensed", version: "1.0.0", license: "" }],
  apk: [{ name: "musl", version: "1.2.6-r7", description: "the musl c library", license: "MIT" }],
};

function make(input: object) {
  const dir = mkdtempSync(join(tmpdir(), "sbom-"));
  try {
    writeFileSync(join(dir, "collected.json"), JSON.stringify(input));
    writeFileSync(join(dir, "pnpm-lock.yaml"), lockfile);
    execFileSync(
      process.execPath,
      [script, "--collected", join(dir, "collected.json"), "--lockfile", join(dir, "pnpm-lock.yaml"),
        "--version", "1.2.3", "--commit", "abc123", "--image", "ghcr.io/x/offset-abide", "--digest", "sha256:feed",
        "--out", join(dir, "sbom.json")],
      { stdio: "pipe" },
    );
    return JSON.parse(readFileSync(join(dir, "sbom.json"), "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("the release's SBOM", () => {
  it("names the build and everything in it", () => {
    const sbom = make(collected);
    expect(sbom.bomFormat).toBe("CycloneDX");
    expect(sbom.metadata.component.version).toBe("1.2.3");
    expect(JSON.stringify(sbom.metadata.component.properties)).toContain("sha256:feed");
    expect(JSON.stringify(sbom.metadata.component.properties)).toContain("abc123");
    const by = Object.fromEntries(sbom.components.map((c: { name: string }) => [c.name, c]));
    expect(Object.keys(by).sort()).toEqual(["@fastify/static", "Node.js", "musl", "preact", "unlicensed"]);
    expect(by["@fastify/static"].purl).toBe("pkg:npm/%40fastify/static@8.0.0");
    expect(by["@fastify/static"].hashes[0].content).toBe(Buffer.from("made-up").toString("hex"));
    // The browser libraries are listed at the version the lockfile really built.
    expect(by.preact.version).toBe("10.29.8");
    expect(by.unlicensed.licenses).toEqual([{ license: { name: "NOASSERTION" } }]);
  });

  it("fails rather than publish a list with nothing in it", () => {
    expect(() => make({ ...collected, npm: [] })).toThrow(/no packages/i);
    expect(() => make({ ...collected, apk: [] })).toThrow(/no packages/i);
  });
});
