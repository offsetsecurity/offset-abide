// Runs INSIDE the built image and prints what is in it, for make-sbom.mjs:
//
//   docker run --rm -i --network none --entrypoint node IMAGE - < sbom-collect.cjs
//
// Read from the image itself, not from the lockfile, so it lists what ships.
// This file is piped to `node -` inside the image, so it must be a plain
// CommonJS script: `require` is the only way it can load a module.
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("fs");
const path = require("path");

const npm = new Map();
const store = "/app/node_modules/.pnpm";
for (const dir of fs.readdirSync(store)) {
  const modules = path.join(store, dir, "node_modules");
  if (!fs.existsSync(modules)) continue;
  for (const first of fs.readdirSync(modules)) {
    const names = first.startsWith("@") ? fs.readdirSync(path.join(modules, first)).map((n) => `${first}/${n}`) : [first];
    for (const name of names) {
      const at = path.join(modules, name);
      // A link points at another package's own folder, which is read there.
      if (fs.lstatSync(at).isSymbolicLink() || !fs.existsSync(path.join(at, "package.json"))) continue;
      const pkg = JSON.parse(fs.readFileSync(path.join(at, "package.json"), "utf8"));
      if (!pkg.name || !pkg.version) continue;
      const license = typeof pkg.license === "string" ? pkg.license : (pkg.license?.type ?? (pkg.licenses ?? []).map((l) => l.type).join(" OR "));
      npm.set(`${pkg.name}@${pkg.version}`, { name: pkg.name, version: pkg.version, license: license || "" });
    }
  }
}

const apk = [];
for (const block of fs.readFileSync("/lib/apk/db/installed", "utf8").split("\n\n")) {
  const get = (key) => (block.split("\n").find((l) => l.startsWith(`${key}:`)) ?? "").slice(2);
  if (get("P")) apk.push({ name: get("P"), version: get("V"), description: get("T"), license: get("L") });
}

console.log(JSON.stringify({
  node: process.versions.node,
  openssl: process.versions.openssl,
  alpine: fs.readFileSync("/etc/alpine-release", "utf8").trim(),
  npm: [...npm.values()].sort((a, b) => `${a.name}@${a.version}`.localeCompare(`${b.name}@${b.version}`)),
  apk,
}));
