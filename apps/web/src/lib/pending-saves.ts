/**
 * Saves still on their way to the API, per item. Editors save as they
 * unmount without waiting, so a view that loads the same item straight
 * after (the IDE switching tabs, or moving one to the other side) waits
 * here first; otherwise its GET can beat the PATCH and open the old
 * document and revision.
 */
const pending = new Map<string, Set<Promise<unknown>>>();

/** Registers a save for `id`; returns the same promise. */
export function trackSave<T>(id: string, save: Promise<T>): Promise<T> {
  let set = pending.get(id);
  if (!set) pending.set(id, (set = new Set()));
  set.add(save);
  const done = () => {
    set.delete(save);
    if (set.size === 0 && pending.get(id) === set) pending.delete(id);
  };
  save.then(done, done);
  return save;
}

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

/**
 * Resolves once no save for `id` (or, without one, for any item) is in
 * flight. Yields a tick between rounds, so a save started as another
 * finishes (an editor sending its next pending change) is waited for too.
 */
export async function savesSettled(id?: string): Promise<void> {
  const current = () =>
    id === undefined
      ? [...pending.values()].flatMap((s) => [...s])
      : [...(pending.get(id) ?? [])];
  await tick();
  for (let list = current(); list.length; list = current()) {
    await Promise.allSettled(list);
    await tick();
  }
}
