import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { HttpError } from "./errors.js";

/**
 * Refuses a stored file whose contents are no longer what was uploaded.
 * Evidence that has been changed is worse than evidence that is missing.
 */
export async function assertUnchanged(path: string, sha256: string | null): Promise<void> {
  if (!sha256) return;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  if (hash.digest("hex") !== sha256) {
    throw new HttpError(409, "This file has changed since it was uploaded, so it has not been sent. Restore it from a backup or upload it again.");
  }
}
