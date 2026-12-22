import { beforeAll, describe, expect, it } from 'vitest';
import {
  biggestDays, box, bucketed, commitsCsv, bucketsBetween, commitSizes, fromSymlog, growthByAge, sessionLengths, symlog, workWeekday, hourRate, weekdayCounts, codeCandles, consistency, dayKey, DAY, daysBetween, density, hourDensity, HOUR,
  longestGap, longestStreak, matrixRows, mostConsistent, notableDays, parseActivity, quantileSteps, repoStats,
  sortMatrix, status, sum, summarise,
  weekHours, workSessions, type Commit
} from './activity';

beforeAll(() => { process.env.TZ = 'Europe/Rome'; });

let serial = 0;
function commit(time: string, over: Partial<Commit> = {}): Commit {
  return { repo: 'o/a', oid: String(serial++), time: Date.parse(time), added: 0, removed: 0, files: 1, merge: false, headline: '', who: 'me', assistant: null, ...over };
}

describe('parseActivity', () => {
  it('orders commits across repositories and separates work done with an assistant', () => {
    const row = (authored_at: string, actor: 'me' | 'agent' | 'bot', ai_assistant: string | null) =>
      ({ oid: authored_at, authored_at, additions: 1, deletions: 0, changed_files: 1, is_merge: false, headline: '', actor, ai_assistant });
    const repository = (name: string, commits: ReturnType<typeof row>[]) =>
      ({ name, description: '', stars: 0, created_at: '', releases: [], traffic: [], commits });
    const { commits } = parseActivity({ repositories: [
      repository('o/a', [row('2026-12-01T10:00:00Z', 'me', null), row('2026-12-03T10:00:00Z', 'me', 'Claude')]),
      repository('o/b', [row('2026-12-02T10:00:00Z', 'agent', 'Cursor'), row('2026-12-04T10:00:00Z', 'bot', null)])
    ] });
    expect(commits.map((item) => item.who)).toEqual(['me', 'agent', 'ai', 'bot']);
  });
});

describe('calendar', () => {
  it('uses the local day, not the UTC one', () => {
    expect(dayKey(Date.parse('2026-12-01T23:30:00Z'))).toBe('2026-12-02');
  });

  it('keeps weeks on Monday midnight across a daylight-saving change', () => {
    const weeks = bucketsBetween(Date.parse('2026-10-20T12:00:00Z'), Date.parse('2026-11-03T12:00:00Z'), 'week');
    expect(weeks.map(dayKey)).toEqual(['2026-10-19', '2026-10-26', '2026-11-02']);
    expect(weeks.every((week) => new Date(week).getHours() === 0)).toBe(true);
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
  });

  it('starts quarters in January, April, July and October', () => {
    const quarters = bucketsBetween(Date.parse('2026-02-10T12:00:00Z'), Date.parse('2026-12-10T12:00:00Z'), 'quarter');
    expect(quarters.map(dayKey)).toEqual(['2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01']);
  });

  it('sums into aligned buckets', () => {
    const items = [commit('2026-12-01T10:00:00Z'), commit('2026-12-09T10:00:00Z'), commit('2026-12-10T10:00:00Z')];
    const weeks = bucketsBetween(items[0].time, items[2].time, 'week');
    expect(bucketed(items, weeks, 'week', (item) => item.time, () => 1)).toEqual([1, 2]);
  });
});

describe('matrix', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');
  const commits = [
    commit('2026-06-01T10:00:00Z', { repo: 'o/old' }), commit('2026-06-02T10:00:00Z', { repo: 'o/old' }), commit('2026-06-02T11:00:00Z', { repo: 'o/old' }),
    commit('2026-08-01T10:00:00Z', { repo: 'o/back' }), commit('2026-12-10T10:00:00Z', { repo: 'o/back' }),
    commit('2026-12-11T10:00:00Z', { repo: 'o/new' })
  ].sort((a, b) => a.time - b.time);
  const buckets = bucketsBetween(commits[0].time, now, 'month');
  const rows = matrixRows(commits, buckets, 'month', 'commits', now);

  it('places every commit in exactly one cell, with its dates', () => {
    expect(sum(rows.flatMap((row) => row.cells.map((cell) => cell.value)))).toBe(commits.length);
    const june = rows.find((row) => row.repo === 'o/old')!.cells[0];
    expect([...june.days]).toEqual([['2026-06-01', 1], ['2026-06-02', 2]]);
  });

  it('keeps a repository that was silent for the whole range as an empty row', () => {
    const december = matrixRows(commits, bucketsBetween(now, now, 'month'), 'month', 'commits', now);
    expect(december).toHaveLength(3);
    expect(december.find((row) => row.repo === 'o/old')).toMatchObject({ total: 0, commits: 0 });
  });

  it('sorts by last activity, total, recent activity and longest inactivity', () => {
    const order = (sort: Parameters<typeof sortMatrix>[1]) => sortMatrix(rows, sort).map((row) => row.repo.slice(2));
    expect(order('last')).toEqual(['new', 'back', 'old']);
    expect(order('total')).toEqual(['old', 'back', 'new']);
    expect(order('recent')).toEqual(['new', 'back', 'old']);
    expect(order('idle')).toEqual(['old', 'back', 'new']);
  });

  it('spreads colour steps by rank so one huge value does not flatten the rest', () => {
    expect(quantileSteps([0, 1, 2, 3, 4, 1000])).toEqual([2, 3, 4, 204, 1000].filter((limit, index, all) => all.indexOf(limit) === index));
    expect(quantileSteps([0, 0])).toEqual([]);
    expect(quantileSteps([1, 1, 1])).toEqual([1]);
  });
});

describe('distributions', () => {
  it('smooths without gaining or losing commits', () => {
    const from = Date.parse('2026-01-01T00:00:00Z');
    const curve = density([from + 100 * DAY, from + 101 * DAY, from + 150 * DAY], from, from + 300 * DAY, 601, 7 * DAY);
    const area = sum(curve.map(([, perWeek]) => perWeek)) * 0.5 / 7;
    expect(area).toBeCloseTo(3, 2);
  });

  it('wraps the 24-hour curve at midnight and adds up to 100%', () => {
    const curve = hourDensity([Date.parse('2026-12-01T22:50:00Z')]); // 23:50 in Rome
    const at = (hour: number) => curve.find(([position]) => position === hour)![1];
    expect(at(24.25)).toBeGreaterThan(10);
    expect(at(4)).toBeCloseTo(at(28), 6);
    expect(sum(curve.slice(0, 96).map(([, share]) => share)) / 4).toBeCloseTo(100, 1);
  });

  it('scales the 24-hour curve to events a day, so rarer days stay smaller', () => {
    const at = (day: string) => Date.parse(`2026-12-0${day}T09:00:00Z`);
    const area = (days: number) => sum(hourRate([at('1'), at('2'), at('3'), at('3')], days).slice(0, 96).map(([, rate]) => rate)) / 4;
    expect(area(5)).toBeCloseTo(0.8, 2);
    expect(area(0)).toBe(0);
  });

  it('counts the days of each weekday in a range, both ends included', () => {
    expect(weekdayCounts(Date.parse('2026-12-07T10:00:00Z'), Date.parse('2026-12-20T10:00:00Z'))).toEqual([2, 2, 2, 2, 2, 2, 2]);
    expect(weekdayCounts(Date.parse('2026-12-19T23:30:00Z'), Date.parse('2026-12-21T08:00:00Z'))).toEqual([1, 0, 0, 0, 0, 0, 1]);
  });

  it('counts weekday hours in local time', () => {
    const grid = weekHours([Date.parse('2026-12-06T23:30:00Z'), Date.parse('2026-12-07T08:00:00Z')]);
    expect(grid[6][0]).toBe(1); // Monday 00:30 in Rome is still Sunday's night
    expect(grid[0][9]).toBe(1);
  });

  it('summarises values as a five-number box', () => {
    expect(box([5, 1, 3, 2, 4])[2]).toBe(3);
    expect(box([7])).toEqual([7, 7, 7, 7, 7]);
  });
});

describe('streaks, gaps and status', () => {
  it('finds the longest run of days, ignoring repeats', () => {
    expect(longestStreak(['2026-12-01', '2026-12-02', '2026-12-02', '2026-12-03', '2026-12-09'])).toEqual({ days: 3, from: '2026-12-01', to: '2026-12-03' });
    expect(longestStreak([])).toBeNull();
  });

  it('measures quiet days, including the stretch up to today', () => {
    expect(longestGap(['2026-12-01', '2026-12-05'], '2026-12-06')?.days).toBe(3);
    expect(longestGap(['2026-12-01'], '2026-12-06')?.days).toBe(5);
    expect(longestGap(['2026-12-05', '2026-12-06'], '2026-12-06')).toBeNull();
  });

  it('grades consistency and status', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    expect(consistency([commit('2026-11-30T10:00:00Z'), commit('2026-12-15T10:00:00Z')], now)).toBeCloseTo(2 / 3);
    expect([status(now - DAY, now), status(now - 90 * DAY, now), status(now - 400 * DAY, now)]).toEqual(['active', 'quiet', 'dormant']);
  });

  it('picks out unusually busy days', () => {
    const commits = [1, 2, 3, 4, 5, 6].map((day) => commit(`2026-12-0${day}T10:00:00Z`));
    for (let extra = 0; extra < 9; extra++) commits.push(commit('2026-12-06T11:00:00Z'));
    expect(notableDays(commits)).toEqual([{ day: '2026-12-06', commits: 10 }]);
  });
});

describe('working time', () => {
  it('gives a repository only its own share of a mixed session', () => {
    const { slices } = workSessions([commit('2026-12-01T09:00:00Z', { repo: 'o/a' }), commit('2026-12-01T10:00:00Z', { repo: 'o/b' })]);
    expect(sessionLengths(slices)).toEqual([1.5]);
    expect(sessionLengths(slices.filter((slice) => slice.repo === 'o/b'))).toEqual([1]);
  });

  it('counts a late night towards the evening it started on', () => {
    expect(workWeekday(Date.parse('2026-12-05T01:00:00Z'))).toBe(4); // Saturday 02:00 in Rome
    expect(workWeekday(Date.parse('2026-12-05T10:00:00Z'))).toBe(5);
  });

  it('joins close commits across repositories and ignores bots', () => {
    const { sessions, slices } = workSessions([
      commit('2026-12-01T09:00:00Z', { repo: 'o/a' }),
      commit('2026-12-01T09:30:00Z', { who: 'bot' }),
      commit('2026-12-01T10:00:00Z', { repo: 'o/b', who: 'agent' }),
      commit('2026-12-01T12:00:00Z', { repo: 'o/a' })
    ]);
    expect(sessions.map((session) => session.hours)).toEqual([1.5, 0.5]);
    expect([...sessions[0].repos]).toEqual(['o/a', 'o/b']);
    expect(slices.map((slice) => [slice.repo, slice.hours])).toEqual([['o/a', 0.5], ['o/b', 1], ['o/a', 0.5]]);
    expect(sum(slices.map((slice) => slice.hours))).toBe(sum(sessions.map((session) => session.hours)));
    expect(sessions[0].end - sessions[0].start).toBe(1.5 * HOUR);
  });
});

describe('code size', () => {
  it('maps lines to a signed log scale and back', () => {
    expect([symlog(0), symlog(9), symlog(-99)]).toEqual([0, 1, -2]);
    expect(fromSymlog(symlog(-12345))).toBeCloseTo(-12345);
  });

  it('measures commits without merges or empty ones', () => {
    expect(commitSizes([commit('2026-12-01T10:00:00Z', { added: 3, removed: 2 }), commit('2026-12-01T10:00:00Z', { merge: true }), commit('2026-12-01T10:00:00Z')])).toEqual([5]);
  });

  it('aligns growth on the first week of a repository', () => {
    const own = [commit('2026-11-24T10:00:00Z', { added: 5 }), commit('2026-12-08T10:00:00Z', { added: 7, removed: 2 })];
    expect(growthByAge(own, 'net', Date.parse('2026-12-09T10:00:00Z'))).toEqual([5, 5, 10]);
    expect(growthByAge([], 'net', 0)).toEqual([]);
  });

  it('ranks days by lines touched, per repository', () => {
    const days = biggestDays([
      commit('2026-12-01T10:00:00Z', { added: 5 }), commit('2026-12-01T11:00:00Z', { removed: 6 }), commit('2026-12-01T10:00:00Z', { repo: 'o/b', added: 8 })
    ]);
    expect(days.map((day) => [day.repo, day.commits, day.added, day.removed])).toEqual([['o/a', 2, 5, 6], ['o/b', 1, 8, 0]]);
  });
});

describe('code size candles', () => {
  it('opens each candle at the previous close and keeps the extremes', () => {
    const commits = [
      commit('2026-11-01T10:00:00Z', { added: 100 }),
      commit('2026-12-01T10:00:00Z', { added: 50 }), commit('2026-12-02T10:00:00Z', { removed: 120 }), commit('2026-12-03T10:00:00Z', { added: 10 }),
      commit('2026-12-15T10:00:00Z', { added: 5 })
    ];
    const weeks = bucketsBetween(commits[1].time, commits[4].time, 'week');
    expect(codeCandles(commits, weeks, 'week')).toEqual([
      { open: 100, close: 40, low: 30, high: 150 },
      { open: 40, close: 40, low: 40, high: 40 },
      { open: 40, close: 45, low: 40, high: 45 }
    ]);
  });
});

describe('summary', () => {
  const now = Date.parse('2026-12-12T12:00:00Z');

  it('counts bots as commits but not as active days', () => {
    const commits = [commit('2026-12-03T10:00:00Z', { added: 5, removed: 2 }), commit('2026-12-04T10:00:00Z', { who: 'bot' })];
    expect(summarise(commits, workSessions(commits).slices, 0, now)).toMatchObject({
      commits: 2, added: 5, removed: 2, hours: 0.5, repos: 1, activeDays: 1, totalDays: 10
    });
    expect(summarise([], [], 0, now)).toMatchObject({ commits: 0, activeDays: 0, streak: null, gap: null });
  });

  it('ignores young repositories for consistency', () => {
    const commits = [
      ...Array.from({ length: 20 }, (_, index) => commit(`2026-08-${String(index + 1).padStart(2, '0')}T10:00:00Z`, { repo: 'o/stopped' })),
      commit('2026-06-01T10:00:00Z', { repo: 'o/tiny' }),
      commit('2026-12-11T10:00:00Z', { repo: 'o/young' })
    ].sort((a, b) => a.time - b.time);
    const stats = repoStats(commits, workSessions(commits).slices, now);
    expect(stats.map((repo) => [repo.repo, repo.status])).toEqual([['o/stopped', 'quiet'], ['o/tiny', 'quiet'], ['o/young', 'active']]);
    expect(mostConsistent(stats)?.repo).toBe('o/stopped');
  });

  it('exports commits with quoting', () => {
    const csv = commitsCsv([commit('2026-12-01T10:00:00Z', { oid: 'abc', headline: 'fix: a, "b"', added: 3 })]);
    expect(csv.split('\n')[1]).toBe('o/a,abc,2026-12-01T10:00:00.000Z,me,,3,0,1,false,"fix: a, ""b"""');
  });
});
