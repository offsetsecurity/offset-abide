import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { restoreDatabase } from "../src/updater/restore.js";

/**
 * A failed update puts the database back, as root, in folders the application
 * can write to. Links left there used to be followed, so code inside the
 * application could choose which file on the host root wrote over.
 */
describe("the updater putting the database back", () => {
  let root = "";
  const at = (...p: string[]) => join(root, ...p);
  const canLink = async (target: string, link: string): Promise<boolean> =>
    symlink(target, link).then(() => true, () => false);

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "offset-restore-"));
    for (const d of ["data", "backups", "host"]) await mkdir(at(d));
    await writeFile(at("data", "offset.db"), "NEW AND BROKEN");
    await writeFile(at("backups", "pre-update-1.db"), "THE BACKUP");
    await writeFile(at("host", "compose.yaml"), "ORIGINAL");
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("restores the backup", async () => {
    await restoreDatabase(at("data"), at("backups"), "pre-update-1.db");
    expect(await readFile(at("data", "offset.db"), "utf8")).toBe("THE BACKUP");
  });

  it("does not write through a link left where the copy goes", async (context) => {
    if (!(await canLink(at("host", "compose.yaml"), at("data", "offset.db.restoring")))) context.skip();
    await restoreDatabase(at("data"), at("backups"), "pre-update-1.db");
    expect(await readFile(at("host", "compose.yaml"), "utf8")).toBe("ORIGINAL");
    expect(await readFile(at("data", "offset.db"), "utf8")).toBe("THE BACKUP");
  });

  it("refuses a backup that is a link", async (context) => {
    if (!(await canLink(at("host", "compose.yaml"), at("backups", "pre-update-2.db")))) context.skip();
    await expect(restoreDatabase(at("data"), at("backups"), "pre-update-2.db")).rejects.toThrow(/not a plain file/);
    expect(await readFile(at("data", "offset.db"), "utf8")).toBe("NEW AND BROKEN");
  });

  it("refuses a backup that is not there", async () => {
    await expect(restoreDatabase(at("data"), at("backups"), "pre-update-9.db")).rejects.toThrow(/not a plain file/);
  });
});
