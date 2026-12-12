import { describe, expect, it } from 'vitest';
import { loadSkip, saveSkip } from './preferences';

function memoryStorage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } };
}

describe.each(['archived', 'forks'] as const)('skip-%s preference', (filter) => {
  it('is on by default', () => {
    expect(loadSkip(filter, memoryStorage())).toBe(true);
    expect(loadSkip(filter, undefined)).toBe(true);
  });

  it('round-trips through storage', () => {
    const storage = memoryStorage();
    saveSkip(filter, false, storage);
    expect(loadSkip(filter, storage)).toBe(false);
    saveSkip(filter, true, storage);
    expect(loadSkip(filter, storage)).toBe(true);
  });

  it('survives storage that throws', () => {
    const broken = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
    expect(loadSkip(filter, broken)).toBe(true);
    expect(() => saveSkip(filter, false, broken)).not.toThrow();
  });
});

it('remembers the two filters separately', () => {
  const storage = memoryStorage();
  saveSkip('forks', false, storage);
  expect(loadSkip('archived', storage)).toBe(true);
  expect(loadSkip('forks', storage)).toBe(false);
});
