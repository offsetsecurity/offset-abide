/**
 * What may not arrive in typed text.
 *
 * Control characters and the marks that turn text back to front can make one
 * name read as another, and are refused. A line break in a name would become
 * an extra line in the emails the server writes, so in a one-line field it is
 * turned into a space; refusing it would stop old records being saved.
 * Ordinary right-to-left text is not affected.
 */
// eslint-disable-next-line no-control-regex -- control characters are what this is looking for
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;

/** Fields that are one line by nature. */
const ONE_LINE = new Set([
  "name", "title", "username", "email", "owner", "approver", "acceptedBy", "collectedBy", "verifiedBy",
]);

const BREAKS = /\s*[\r\n\u2028\u2029]+\s*/g;

/** Joins the lines of every one-line field, in place. */
export function oneLine(value: unknown, key = "", depth = 0): void {
  if (!value || typeof value !== "object" || depth > 8) return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      if (typeof v !== "string") oneLine(v, key, depth + 1);
      else if (ONE_LINE.has(key)) value[i] = v.replace(BREAKS, " ");
    });
    return;
  }
  const holder = value as Record<string, unknown>;
  // Only names from our own list are written to, never a name the sender chose.
  for (const field of ONE_LINE) {
    const v = Object.hasOwn(holder, field) ? holder[field] : undefined;
    if (typeof v === "string") holder[field] = v.replace(BREAKS, " ");
  }
  for (const [k, v] of Object.entries(holder)) oneLine(v, k, depth + 1);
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
