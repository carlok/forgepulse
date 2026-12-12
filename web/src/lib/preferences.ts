export type SkipFilter = 'archived' | 'forks';

const STORAGE_KEYS: Record<SkipFilter, string> = {
  archived: 'forgepulse.skipArchived',
  forks: 'forgepulse.skipForks'
};

/** Both filters are on until the user unticks them; only an explicit choice is stored. */
export function loadSkip(filter: SkipFilter, storage: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): boolean {
  try {
    return storage?.getItem(STORAGE_KEYS[filter]) !== 'false';
  } catch {
    return true;
  }
}

export function saveSkip(filter: SkipFilter, value: boolean, storage: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(STORAGE_KEYS[filter], String(value));
  } catch {
    // Private windows or blocked storage: the choice just isn't remembered.
  }
}
