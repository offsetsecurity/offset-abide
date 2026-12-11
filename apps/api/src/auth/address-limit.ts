/**
 * Failed sign-ins per address.
 *
 * The per-account lockout (five wrong passwords, fifteen minutes) stops one
 * account being guessed at. It does nothing about one address trying a few
 * passwords against every account, and it hands that address a way to lock
 * everyone out on purpose. This counts failures by address as well: past the
 * limit, the address is refused before any account is looked at, so it can no
 * longer guess and no longer lock anybody out.
 *
 * Only failures count. An office behind one address signs in dozens of times
 * at nine in the morning, and none of that should use up anything. A success
 * does not clear the count either, or one working account would let an
 * address reset its own limit between guesses.
 *
 * In memory: the product runs as one process, and a restart clearing the
 * count is acceptable for a limit measured in minutes.
 */

export const ADDRESS_MAX_FAILED = 20;
export const ADDRESS_WINDOW_MINUTES = 15;
const WINDOW_MS = ADDRESS_WINDOW_MINUTES * 60_000;

interface Tally {
  count: number;
  since: number;
}

const tallies = new Map<string, Tally>();

/** The most addresses remembered at once. Past it the oldest are forgotten. */
export const MOST_REMEMBERED = 10_000;

function keepWithin(map: Map<string, Tally>, now: number): void {
  if (map.size < MOST_REMEMBERED) return;
  for (const [k, t] of map) if (now - t.since >= WINDOW_MS) map.delete(k);
  // All still fresh: make room by dropping those that arrived first.
  for (const k of map.keys()) {
    if (map.size < MOST_REMEMBERED) break;
    map.delete(k);
  }
}

/** For tests. */
export const rememberedAddresses = (): number => tallies.size;

function current(address: string, now: number): Tally | undefined {
  const t = tallies.get(address);
  if (t && now - t.since >= WINDOW_MS) {
    tallies.delete(address);
    return undefined;
  }
  return t;
}

/** True when this address has used up its failed sign-ins for now. */
export function addressBlocked(address: string, now = Date.now()): boolean {
  return (current(address, now)?.count ?? 0) >= ADDRESS_MAX_FAILED;
}

/**
 * Sign-ins being checked right now. A password check takes tens of
 * milliseconds, and an attempt is only known to have failed after it; counting
 * the ones still being checked stops a burst walking past every limit.
 */
const checking = new Map<string, number>();

export const beingChecked = (key: string): number => checking.get(key) ?? 0;

/** Counts one attempt against each key until the returned function is called. */
export function checkingStarted(...keys: string[]): () => void {
  for (const k of keys) checking.set(k, beingChecked(k) + 1);
  return () => {
    for (const k of keys) {
      const left = beingChecked(k) - 1;
      if (left > 0) checking.set(k, left);
      else checking.delete(k);
    }
  };
}

/** Failed and still-being-checked attempts together have used up the address's allowance. */
export function addressFull(address: string, now = Date.now()): boolean {
  return (current(address, now)?.count ?? 0) + beingChecked(`address:${address}`) >= ADDRESS_MAX_FAILED;
}

/** Counts one failure. Returns the count, so the caller can note the moment it reaches the limit. */
export function noteAddressFailure(address: string, now = Date.now()): number {
  if (!tallies.has(address)) keepWithin(tallies, now);
  const t = current(address, now) ?? { count: 0, since: now };
  t.count += 1;
  tallies.set(address, t);
  return t.count;
}

/** For tests. */
/**
 * Wrong passwords for one account from one address. The lock after five falls
 * here, on whoever is guessing, so a stranger cannot shut the account's owner
 * out. An address is the connection's own (or a trusted proxy's word for it),
 * not something the caller can write.
 */
const pairs = new Map<string, Tally>();
/** Wrong passwords from one address before it is locked out of the account. */
export const ADDRESS_ACCOUNT_MAX_FAILED = 5;
const pairKey = (userId: string, address: string): string => `${userId}|${address}`;

export function pairFailures(userId: string, address: string, now = Date.now()): number {
  const t = pairs.get(pairKey(userId, address));
  return t && now - t.since < WINDOW_MS ? t.count : 0;
}

export function notePairFailure(userId: string, address: string, now = Date.now()): number {
  if (!pairs.has(pairKey(userId, address))) keepWithin(pairs, now);
  const count = pairFailures(userId, address, now) + 1;
  // The window runs from the latest failure, so the fifth locks for a full one.
  pairs.set(pairKey(userId, address), { count, since: now });
  return count;
}

/** After an unlock, a new password, or a successful sign-in from that address. */
export function clearPairs(userId: string, address?: string): void {
  if (address !== undefined) {
    pairs.delete(pairKey(userId, address));
    return;
  }
  for (const k of pairs.keys()) if (k.startsWith(`${userId}|`)) pairs.delete(k);
}

/** Whether any address is locked out of this account just now, for the People screen. */
export function anyPairLocked(userId: string, atLeast: number, now = Date.now()): boolean {
  for (const [k, t] of pairs) {
    if (k.startsWith(`${userId}|`) && t.count >= atLeast && now - t.since < WINDOW_MS) return true;
  }
  return false;
}

export function resetAddressLimits(): void {
  pairs.clear();
  tallies.clear();
}
