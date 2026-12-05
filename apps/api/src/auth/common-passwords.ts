/**
 * Passwords that pass a length rule and are among the first anyone tries.
 *
 * Checked here, on the server, with no call to anything outside it. This is a
 * short list of the usual words and the shapes people build from them, not a
 * copy of every leaked password: it stops the first guesses, which the sign-in
 * limits then have to hold the rest of.
 */
const WORDS = [
  "password", "passw", "passwd", "passphrase", "pass", "welcome", "admin", "administrator", "root",
  "letmein", "iloveyou", "changeme", "secret", "login", "user", "guest", "test", "temp", "default",
  "qwerty", "monkey", "dragon", "football", "baseball", "sunshine", "princess", "master", "shadow",
  "superman", "batman", "trustno", "freedom", "whatever", "starwars", "hello", "summer", "winter",
  "spring", "autumn", "offset", "abide", "offsetabide", "offsetsecurity", "security", "compliance",
  "hipaa", "hospital", "clinic", "health", "company", "january", "february", "march", "april",
  "june", "july", "august", "september", "october", "november", "december",
];

const RUNS = [
  "abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm",
  "1qaz2wsx3edc4rfv5tgb6yhn7ujm", "1q2w3e4r5t6y7u8i9o0p",
];
const BACKWARDS = RUNS.map((r) => [...r].reverse().join(""));

const LEET: Record<string, string> = { "@": "a", "4": "a", "0": "o", "1": "i", "!": "i", "3": "e", "$": "s", "5": "s", "7": "t" };

const words = new Set(WORDS);

/** True when the whole text is one or more of the common words. */
function allWords(text: string, depth = 0): boolean {
  if (text === "") return depth > 0;
  if (depth > 3) return false;
  for (let n = text.length; n >= 4; n--) {
    if (words.has(text.slice(0, n)) && allWords(text.slice(n), depth + 1)) return true;
  }
  return false;
}

/** True when the whole text is stretches of at least three along a keyboard row or the alphabet. */
function allRuns(text: string): boolean {
  let at = 0;
  while (at < text.length) {
    // "qwertyuiop" then "as": a short tail after a long run is still a run.
    const rest = text.slice(at);
    if (at > 0 && rest.length < 3 && [...RUNS, ...BACKWARDS].some((r) => r.includes(rest))) return true;
    let best = 0;
    for (const run of [...RUNS, ...BACKWARDS]) {
      let n = 3;
      while (at + n <= text.length && run.includes(text.slice(at, at + n))) n++;
      best = Math.max(best, n - 1 >= 3 ? n - 1 : 0);
    }
    if (!best) return false;
    at += best;
  }
  return true;
}

export function isGuessable(password: string): boolean {
  const lower = password.toLowerCase();
  // Fewer than four different characters, or one short block over and over.
  if (new Set(lower).size < 4 || /^(.{1,6}?)\1+$/.test(lower)) return true;

  // "P@ssw0rd2026!" is "password" with decorations: take off the digits and
  // punctuation at either end, then read the look-alikes as letters.
  // Letters of any alphabet are letters: only digits and punctuation come off.
  const core = lower.replace(/^[^\p{L}\p{M}]+|[^\p{L}\p{M}]+$/gu, "");
  const plain = [...core].map((c) => LEET[c] ?? c).join("").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
  const letters = core.replace(/[^\p{L}\p{M}]/gu, "");
  if (allWords(plain) || (letters !== "" && allWords(letters))) return true;

  const compact = lower.replace(/[\s\-_.]/g, "");
  return allRuns(compact);
}
