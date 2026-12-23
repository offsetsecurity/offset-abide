import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const compose = readFileSync(fileURLToPath(new URL("../../../deploy/docker/compose.yaml", import.meta.url)), "utf8");

describe("the Docker compose file", () => {
  it("limits the size of every container's log, so it cannot fill the disk", () => {
    expect(compose).toMatch(/x-logging: &logging\s+driver: json-file\s+options: \{ max-size: "\d+m", max-file: "\d+" \}/);
    const services = compose.split(/^services:\n/m)[1]!.split(/^\S/m)[0]!.match(/^ {2}[a-z]+:\s*$/gm) ?? [];
    expect(services.length).toBe(2);
    expect(compose.match(/^ {4}logging: \*logging\s*$/gm)?.length).toBe(services.length);
  });

  it("gives no container the Docker socket, and has no updater", () => {
    expect(compose).not.toMatch(/docker\.sock/);
    expect(compose).not.toMatch(/^ {2}updater:/m);
  });
});
