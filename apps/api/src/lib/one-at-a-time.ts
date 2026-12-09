/** Runs the work for one key in turn, never two at once. */
const queues = new Map<string, Promise<void>>();

export function oneAtATime(key: string, work: () => Promise<void>): Promise<void> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(work, work);
  queues.set(key, next);
  const tidy = () => {
    if (queues.get(key) === next) queues.delete(key);
  };
  // Both outcomes handled here. `.finally` alone would pass a failure on to a
  // promise nobody is waiting for, and Node stops the process for that.
  void next.then(tidy, tidy);
  return next;
}
