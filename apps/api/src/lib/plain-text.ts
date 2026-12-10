/**
 * What may not arrive in typed text.
 *
 * Control characters and the marks that turn text back to front can make one
 * name read as another, and are refused. A line break in a name would become
 * an extra line in the emails the server writes, so in a one-line field it is
 * turned into a space; refusing it would stop old records being saved.
 * Ordinary right-to-left text is not affected.
 */
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;

/** Fields that are one line by nature. */
const ONE_LINE = new Set([
  "name", "title", "username", "email", "owner", "approver", "acceptedBy", "collectedBy", "verifiedBy",
]);

const BREAKS = /\s*[\r\n\u2028\u2029]+\s*/g;

/** Joins the lines of every one-line field, in place. */
export function oneLine(value: unknown, key = "", depth = 0): void {
  if (!value || typeof value !== "object" || depth > 8) return;
  const holder = value as Record<string, unknown>;
  for (const [k, v] of Object.entries(holder)) {
    const name = Array.isArray(value) ? key : k;
    if (typeof v === "string") {
      if (ONE_LINE.has(name)) holder[k] = v.replace(BREAKS, " ");
    } else oneLine(v, name, depth + 1);
  }
}

/** A message naming the first field that breaks the rule, or null. */
export function badText(value: unknown, key = "", depth = 0): string | null {
  if (typeof value === "string") {
    return HIDDEN.test(value) ? `"${key || "text"}" contains a hidden control character.` : null;
  }
  if (!value || typeof value !== "object" || depth > 8) return null;
  for (const [k, v] of Object.entries(value)) {
    // A password is never shown anywhere, and may be anything.
    if (/password/i.test(k)) continue;
    const found = badText(v, Array.isArray(value) ? key : k, depth + 1);
    if (found) return found;
  }
  return null;
}
