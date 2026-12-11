import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { config } from "../config.js";
import { APP_VERSION } from "../version.js";
import { backupTo } from "./pool.js";

/**
 * The copy of the database taken before an upgrade changes it. Going back to
 * the old version means putting this file back.
 *
 * It is the database only, named so the Backups screen lists it with the other
 * copies taken before an update.
 */

/** Present from the moment the copy is made until the upgrade has finished. */
const MARKER = ".upgrade-in-progress.json";

interface Marker {
  copy: string;
  version: string;
  /** How many changes the database had when the copy was made. */
  applied: number;
}

const folder = (): string => resolve(config.BACKUP_DIR);

async function readMarker(): Promise<Marker | null> {
  try {
    return JSON.parse(await readFile(join(folder(), MARKER), "utf8")) as Marker;
  } catch {
    return null;
  }
}

/**
 * Copies the database, and returns the copy's name.
 *
 * A server that fails to upgrade is started again and again, so:
 *  - if some changes already went in, the database is no longer as it was, and
 *    the copy from before the first one is the one to keep: nothing is made;
 *  - if none did, the new copy replaces the last one, so they do not pile up.
 */
export async function copyBeforeUpgrade(applied: number): Promise<string | null> {
  // What this attempt has written, taken away again if it fails: a server that
  // restarts on a full disk would otherwise leave one more every time.
  const unfinished: string[] = [];
  try {
    const dir = folder();
    await mkdir(dir, { recursive: true });

    const last = await readMarker();
    const lastThere = last ? Boolean(await stat(join(dir, last.copy)).catch(() => null)) : false;
    if (last && lastThere && applied > last.applied) return null;

    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const name = `pre-update-before-upgrade-${APP_VERSION}-${stamp}.db`;
    const partial = join(dir, `.${name}.partial`);
    unfinished.push(partial);
    await backupTo(partial);
    await rename(partial, join(dir, name));
    unfinished.push(join(dir, name));
    await writeFile(join(dir, MARKER), JSON.stringify({ copy: name, version: APP_VERSION, applied } satisfies Marker));

    if (last && lastThere && last.applied === applied && last.copy !== name) {
      await rm(join(dir, last.copy), { force: true });
    }
    return name;
  } catch (err) {
    for (const path of unfinished) await rm(path, { force: true }).catch(() => undefined);
    throw new Error(
      `Could not make a copy of the database before upgrading it, so nothing was changed.\n` +
        `Check that ${folder()} can be written to and has room. (${(err as Error).message})`,
      { cause: err },
    );
  }
}

export async function upgradeFinished(): Promise<void> {
  await rm(join(folder(), MARKER), { force: true }).catch(() => undefined);
}
