/**
 * What may not arrive in typed text.
 *
 * Control characters and the marks that turn text back to front can make one
 * name read as another, and a line break in a name becomes an extra line in
 * the emails the server writes. Ordinary right-to-left text is not affected.
 */
const HIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u202A-\u202E\u2066-\u2069]/;

/** Fields that are one line by nature. */
const ONE_LINE = new Set([
  "name", "title", "username", "email", "owner", "approver", "acceptedBy", "collectedBy", "verifiedBy",
]);

/** A message naming the first field that breaks the rule, or null. */
export function badText(value: unknown, key = "", depth = 0): string | null {
  if (typeof value === "string") {
    if (HIDDEN.test(value)) return `"${key || "text"}" contains a hidden control character.`;
    if (ONE_LINE.has(key) && /[\r\n\u2028\u2029]/.test(value)) return `"${key}" must be a single line.`;
    return null;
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
