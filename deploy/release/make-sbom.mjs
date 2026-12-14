#!/usr/bin/env node
/**
 * Writes the release's SBOM (CycloneDX 1.6): every part inside the application
 * image.
 *
 *   node deploy/release/make-sbom.mjs \
 *     --collected collected.json  (what sbom-collect.cjs printed in the image)
 *     --lockfile pnpm-lock.yaml \
 *     --version 0.2.0 --commit <sha> \
 *     --image ghcr.io/offsetsecurity/offset-abide --digest sha256:... \
 *     --out offset-abide-0.2.0-sbom.cdx.json
 *
 * It lists what ships. It does not judge it: known vulnerabilities are checked
 * by the scans, and change after a release while this list does not.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];

const fail = (message) => {
  console.error(message);
  process.exit(1);
};
for (const required of ["collected", "lockfile", "version", "commit", "image", "digest", "out"]) {
  if (!args[required]) fail(`Missing --${required}`);
}

const collected = JSON.parse(readFileSync(args.collected, "utf8"));
const lock = readFileSync(args.lockfile, "utf8").replace(/\r\n/g, "\n");
if (!collected.npm?.length || !collected.apk?.length) fail("No packages were read from the image.");

const integrity = new Map();
for (const m of lock.matchAll(/^ {2}'?(@?[^@\s']+(?:\/[^@\s']+)?)@([^':\s]+)'?:\n {4}resolution: \{integrity: sha512-([A-Za-z0-9+/=]+)/gm)) {
  integrity.set(`${m[1]}@${m[2]}`, Buffer.from(m[3], "base64").toString("hex"));
}

/** The libraries built into the browser bundle, at the versions the lockfile gives. */
const webBlock = (lock.split("\n  apps/web:\n")[1] ?? "").split(/\n {4}devDependencies:|\n\n {2}\S|\npackages:/)[0];
const web = [...webBlock.matchAll(/^ {6}'?([^\s':]+)'?:\n {8}specifier: .*\n {8}version: ([0-9][\w.-]*)/gm)];
if (!web.length) fail("No packages found for apps/web in the lockfile.");

const purlNpm = (name, version) => `pkg:npm/${name.replace(/^@/, "%40")}@${version}`;
const licences = (value) => {
  if (!value) return [{ license: { name: "NOASSERTION" } }];
  return /^[A-Za-z0-9.+-]+$/.test(value) ? [{ license: { name: value } }] : [{ expression: value }];
};

const components = [
  {
    type: "platform", "bom-ref": `pkg:generic/nodejs@${collected.node}`, name: "Node.js", version: collected.node,
    purl: `pkg:generic/nodejs@${collected.node}`, licenses: licences("MIT"),
    properties: [{ name: "offset:bundled-openssl", value: collected.openssl }],
  },
  ...collected.npm.map((p) => ({
    type: "library", "bom-ref": purlNpm(p.name, p.version), name: p.name, version: p.version,
    purl: purlNpm(p.name, p.version), licenses: licences(p.license),
    ...(integrity.has(`${p.name}@${p.version}`) && { hashes: [{ alg: "SHA-512", content: integrity.get(`${p.name}@${p.version}`) }] }),
  })),
  ...collected.apk.map((p) => ({
    type: "library", "bom-ref": `pkg:apk/alpine/${p.name}@${p.version}`, name: p.name, version: p.version,
    ...(p.description && { description: p.description }),
    purl: `pkg:apk/alpine/${p.name}@${p.version}?distro=alpine-${collected.alpine}`, licenses: licences(p.license),
  })),
  ...web.map(([, name, version]) => ({
    type: "library", "bom-ref": `offset-web:${name}`, name, version, purl: purlNpm(name, version),
    properties: [{ name: "offset:layer", value: "compiled into the browser bundle" }],
  })),
];

const sbom = {
  bomFormat: "CycloneDX",
  specVersion: "1.6",
  serialNumber: `urn:uuid:${randomUUID()}`,
  version: 1,
  metadata: {
    timestamp: new Date().toISOString(),
    component: {
      type: "application", "bom-ref": `offset-abide@${args.version}`, name: "Offset Abide", version: args.version,
      supplier: { name: "Offset Security" }, licenses: licences("Apache-2.0"),
      properties: [
        { name: "offset:source-commit", value: args.commit },
        { name: "offset:image", value: `${args.image}@${args.digest}` },
        { name: "offset:scope", value: "Everything in the Docker application image. Not the Windows or Linux installers, the updater image, or development tools" },
      ],
    },
  },
  components,
};

writeFileSync(args.out, JSON.stringify(sbom, null, 2) + "\n");
console.log(`Wrote ${args.out}: ${components.length} components`);
