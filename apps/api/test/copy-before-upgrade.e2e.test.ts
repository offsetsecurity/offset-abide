import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";

/**
 * Going back from an update means putting the old database back, so there has
 * to be one: a copy is taken before the first change is made to it.
 *
 * An "older database" is made by undoing real changes and forgetting that they
 * were applied.
 */
const maybe = process.env["E2E_DATABASE_URL"] ? describe : describe.skip;

maybe("a copy of the database before an upgrade", () => {
  const root = mkdtempSync(join(tmpdir(), "offset-upgrade-"));
  const backups = join(root, "backups");
  let migrate: typeof import("../src/db/migrate.js").migrate;
  let db: import("better-sqlite3").Database;
  let end: () => Promise<void>;

  const copies = () => {
    try {
      return readdirSync(backups).filter((n) => n.endsWith(".db"));
    } catch {
      return [];
    }
  };
  const inside = <T>(name: string, read: (copy: import("better-sqlite3").Database) => T): T => {
    const copy = new Database(join(backups, name), { readonly: true });
    try {
      return read(copy);
    } finally {
      copy.close();
    }
  };
  const hasTable = (d: import("better-sqlite3").Database, name: string) =>
    Boolean(d.prepare("select 1 from sqlite_master where name = ?").get(name));
  const forget = (name: string) => db.prepare("delete from schema_migrations where name like ?").run(`${name}%`);
  const clear = () => rmSync(backups, { recursive: true, force: true });

  beforeAll(async () => {
    process.env["DATABASE_URL"] = `file:${join(root, "offset.db")}`;
    process.env["BACKUP_DIR"] = backups;
    ({ migrate } = await import("../src/db/migrate.js"));
    const pool = await import("../src/db/pool.js");
    db = pool.db;
    end = () => pool.pool.end();
  });
  afterAll(async () => {
    await end?.();
    rmSync(root, { recursive: true, force: true });
  });

  it("is not taken for a new, empty database", async () => {
    expect((await migrate()).applied.length).toBeGreaterThan(10);
    expect(copies()).toEqual([]);
  });

  it("is not taken when there is nothing to change", async () => {
    await migrate();
    expect(copies()).toEqual([]);
  });

  it("holds the database as it was, and shows on the Backups screen", async () => {
    db.exec("create table kept_for_the_test (words text); insert into kept_for_the_test values ('still here')");
    db.exec("drop table reminder_log");
    forget("0015");

    expect((await migrate()).applied).toEqual(["0015_reminder_log.sql"]);

    const [name, ...more] = copies();
    expect(more).toEqual([]);
    expect(name).toMatch(/^pre-update-before-upgrade-/);
    inside(name!, (copy) => {
      expect(hasTable(copy, "reminder_log")).toBe(false);
      expect(copy.prepare("select words from kept_for_the_test").get()).toEqual({ words: "still here" });
    });
    const { listBackups } = await import("../src/backup/service.js");
    expect((await listBackups()).map((b) => [b.name, b.kind])).toEqual([[name, "pre-update"]]);
  });

  it("stays one copy when a failing upgrade is started again and again", async () => {
    clear();
    forget("0015"); // the table is still there, so applying it fails
    for (let i = 0; i < 3; i++) await expect(migrate()).rejects.toThrow(/0015_reminder_log\.sql failed/);
    expect(copies()).toHaveLength(1);
  });

  it("keeps the copy from before the first change when an upgrade stops half way", async () => {
    clear();
    db.exec("alter table password_resets drop column kind");
    forget("0013"); // applies again, then 0015 fails
    await expect(migrate()).rejects.toThrow(/0015_reminder_log\.sql failed/);
    const first = copies();
    await expect(migrate()).rejects.toThrow(/0015_reminder_log\.sql failed/);
    // A newer release tried next finds the same half-changed database.
    const note = join(backups, ".upgrade-in-progress.json");
    writeFileSync(note, JSON.stringify({ ...JSON.parse(readFileSync(note, "utf8")), version: "0.0.1" }));
    await expect(migrate()).rejects.toThrow(/0015_reminder_log\.sql failed/);

    expect(copies()).toEqual(first);
    inside(first[0]!, (copy) => {
      const columns = (copy.prepare("pragma table_info(password_resets)").all() as { name: string }[]).map((c) => c.name);
      expect(columns).not.toContain("kind");
    });
  });

  it("is taken afresh for the next upgrade once one has finished", async () => {
    db.exec("drop table reminder_log");
    await migrate();
    const before = copies();
    db.exec("drop table reminder_log");
    forget("0015");
    await new Promise((r) => setTimeout(r, 5));
    await migrate();
    expect(copies()).toHaveLength(before.length + 1);
  });

  it("tells the worker to wait until every change is in", async () => {
    const { upgradePending } = await import("../src/db/migrate.js");
    expect(await upgradePending()).toBe(false);
    db.exec("drop table reminder_log");
    forget("0015");
    expect(await upgradePending()).toBe(true);
    await migrate();
    expect(await upgradePending()).toBe(false);
  });

  it("leaves nothing behind when the copy fails part way", async () => {
    clear();
    const { mkdirSync } = await import("node:fs");
    // A folder where the note about the copy is written, so writing it fails.
    mkdirSync(join(backups, ".upgrade-in-progress.json"), { recursive: true });
    db.exec("drop table reminder_log");
    forget("0015");

    for (let i = 0; i < 2; i++) await expect(migrate()).rejects.toThrow(/copy of the database/);
    expect(readdirSync(backups)).toEqual([".upgrade-in-progress.json"]);
    clear();
    await migrate();
  });

  it("stops the upgrade when the copy cannot be made", async () => {
    clear();
    writeFileSync(backups, "a file where the folder should be");
    db.exec("drop table reminder_log");
    forget("0015");

    await expect(migrate()).rejects.toThrow(/copy of the database/);
    expect(hasTable(db, "reminder_log")).toBe(false);
  });
});
