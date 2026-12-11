/**
 * True the first time a thing happens in ten minutes. For refusals: anybody
 * signed in could otherwise fill the audit trail by asking over and over.
 */
const seen = new Map<string, number>();
const TEN_MINUTES = 600_000;

export function firstLately(key: string, now = Date.now()): boolean {
  if (now - (seen.get(key) ?? 0) < TEN_MINUTES) return false;
  if (seen.size > 5_000) seen.clear();
  seen.set(key, now);
  return true;
}
