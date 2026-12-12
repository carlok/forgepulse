import { beforeAll, describe, expect, it } from 'vitest';
import { workSessions, type Commit, type Repo } from './activity';
import { forgotten, isUpkeep, memories, records, timeCapsules, unreleased, workedTogether } from './rediscover';

beforeAll(() => { process.env.TZ = 'Europe/Rome'; });

const now = Date.parse('2026-12-12T12:00:00Z');
let serial = 0;
function commit(time: string, over: Partial<Commit> = {}): Commit {
  return { repo: 'o/a', oid: String(serial++), time: Date.parse(time), added: 10, removed: 0, files: 1, merge: false, headline: 'Add a solver', who: 'me', assistant: null, ...over };
}
const repo = (name: string, over: Partial<Repo> = {}): Repo => ({ name, description: '', stars: 0, releases: [], traffic: [], ...over });

describe('upkeep', () => {
  it('tells keeping the lights on from moving forward', () => {
    const upkeep = ['chore: tidy', 'chore(deps): x', 'Bump vitest to 4', 'fix: bump devalue', 'Add MIT license', 'Update the README', 'Remove scheduled CI jobs', 'security: patch'];
    const work = ['feat: matrix', 'Add a solver', 'Find the bumper', 'Decide where to go', 'fix: crash on start'];
    expect(upkeep.filter((headline) => !isUpkeep(commit('2026-12-01T10:00:00Z', { headline })))).toEqual([]);
    expect(work.filter((headline) => isUpkeep(commit('2026-12-01T10:00:00Z', { headline })))).toEqual([]);
    expect(isUpkeep(commit('2026-12-01T10:00:00Z', { merge: true }))).toBe(true);
  });
});

describe('forgotten repositories', () => {
  const commits = [
    commit('2026-06-01T10:00:00Z'), commit('2026-06-01T11:00:00Z', { headline: 'Prove the bound' }),
    commit('2026-12-10T10:00:00Z', { headline: 'Bump lodash' }),
    commit('2026-12-11T10:00:00Z', { repo: 'o/live' }), commit('2026-12-11T12:30:00Z', { repo: 'o/bots', who: 'bot' })
  ];
  const all = memories(
    [repo('o/a', { traffic: [{ day: '2026-12-01', views: 4, clones: 0 }, { day: '2026-08-01', views: 90, clones: 0 }] }), repo('o/live'), repo('o/bots')],
    commits, workSessions(commits).slices, now
  );

  it('sees through a recent version bump', () => {
    const [found, ...rest] = forgotten(all);
    expect(rest).toEqual([]);
    expect(found).toMatchObject({ repo: 'o/a', quietDays: 194, views: 4, hours: 2 });
    expect(found.lastWork.headline).toBe('Prove the bound');
  });

  it('leaves out repositories that are nearly all upkeep', () => {
    const readme = Array.from({ length: 12 }, () => commit('2026-06-02T10:00:00Z', { headline: 'Update README.md' }));
    const profile = [commit('2026-06-01T10:00:00Z', { headline: 'Initial commit' }), ...readme];
    expect(forgotten(memories([repo('o/a')], profile, [], now))).toEqual([]);
  });

  it('leaves out repositories only bots have touched', () => {
    expect(all.map((memory) => memory.repo)).toEqual(['o/a', 'o/live']);
  });
});

describe('unreleased work', () => {
  const released = repo('o/a', { releases: [{ name: 'v2', day: '2026-10-01' }, { name: 'v1', day: '2026-09-01' }] });

  it('counts from the latest release, not the last one listed', () => {
    const commits = [commit('2026-09-15T10:00:00Z'), commit('2026-10-01T18:00:00Z'), commit('2026-10-02T10:00:00Z'), commit('2026-10-03T10:00:00Z', { headline: 'docs: x' })];
    expect(unreleased(released, commits)).toMatchObject({ release: 'v2', work: 1, upkeep: 1 });
  });

  it('stays silent without a release or without real work since', () => {
    expect(unreleased(repo('o/a'), [commit('2026-10-02T10:00:00Z')])).toBeNull();
    expect(unreleased(released, [commit('2026-10-02T10:00:00Z', { headline: 'Bump x' })])).toBeNull();
  });
});

describe('time capsules', () => {
  it('describes the same week in earlier months and skips empty ones', () => {
    const commits = [
      commit('2026-09-10T10:00:00Z', { repo: 'o/b' }), commit('2026-09-12T10:00:00Z', { headline: 'Big one', added: 900 }), commit('2026-09-12T11:00:00Z'),
      commit('2026-11-12T10:00:00Z', { headline: 'chore: x' })
    ];
    const capsules = timeCapsules(commits, workSessions(commits).slices, now);
    expect(capsules).toHaveLength(1);
    expect(capsules[0]).toMatchObject({ months: 3, commits: 3, repos: [['o/a', 2], ['o/b', 1]], highlight: { headline: 'Big one' } });
  });

  it('stays inside short months', () => {
    const commits = [commit('2027-02-28T10:00:00Z')];
    expect(timeCapsules(commits, [], Date.parse('2027-03-31T12:00:00Z'))).toHaveLength(1);
  });
});

describe('sessions', () => {
  it('pairs repositories from one sitting but ignores sweeps', () => {
    const at = (repos: string[]) => ({ start: 0, end: 0, hours: 1, repos: new Set(repos) });
    const pairs = workedTogether([at(['b', 'a']), at(['a', 'b', 'c']), at(['a', 'b', 'c', 'd', 'e', 'f', 'g'])]);
    expect(pairs[0]).toEqual({ a: 'a', b: 'b', sessions: 2 });
    expect(pairs).toHaveLength(3);
  });

  it('collects records, the small hours counting as the latest', () => {
    const commits = [
      commit('2026-01-10T10:00:00Z'), commit('2026-12-01T22:00:00Z'), commit('2026-12-01T22:10:00Z', { repo: 'o/b' }), commit('2026-12-03T01:30:00Z')
    ];
    const found = records(commits, workSessions(commits).sessions)!;
    expect(found.latest.time).toBe(commits[3].time);
    expect(found.widest.repos.size).toBe(2);
    expect(found.busiestHour.commits).toBe(2);
    expect(found.comeback).toMatchObject({ repo: 'o/a', days: 325 });
    expect(records([], [])).toBeNull();
  });
});
