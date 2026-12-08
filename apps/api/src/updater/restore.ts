import { constants } from "node:fs";
import { copyFile, lstat, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { run } from "./common.js";

/**
 * Puts a backup back over the database after a failed update.
 *
 * The updater is root and these folders belong to the application, which can
 * leave links in them. So: with `owner` set, every file operation runs as that
 * account and can reach nothing the application could not reach itself; and a
 * link is removed, never written through.
 */
export async function restoreDatabase(
  data: string,
  backups: string,
  backup: string,
  owner?: { uid: number; gid: number },
): Promise<void> {
  const from = join(backups, backup);
  const info = await lstat(from).catch(() => null);
  if (!info?.isFile()) throw new Error(`the backup ${backup} is missing or is not a plain file`);

  const target = join(data, "offset.db");
  const copy = `${target}.restoring`;

  if (owner) {
    for (const [cmd, ...args] of [
      ["rm", "-f", "--", copy],
      ["cp", "--", from, copy],
      ["rm", "-f", "--", `${target}-wal`, `${target}-shm`],
      ["mv", "-f", "--", copy, target],
    ] as string[][]) {
      const r = await run(cmd!, args, owner);
      if (r.code !== 0) throw new Error(`restoring the database failed at ${cmd}: ${r.stderr.trim()}`);
    }
    return;
  }

  await rm(copy, { force: true });
  // Fails rather than follow anything that appears in the meantime.
  await copyFile(from, copy, constants.COPYFILE_EXCL);
  await rm(`${target}-wal`, { force: true });
  await rm(`${target}-shm`, { force: true });
  await rename(copy, target);
}
