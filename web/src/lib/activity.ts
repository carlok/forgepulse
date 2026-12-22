/** The maths behind the Activity pages. Days, weeks and hours are in the reader's time zone. */

import { csvField } from './charts';

export type Who = 'me' | 'ai' | 'agent' | 'bot';
export type Metric = 'commits' | 'added' | 'removed' | 'net' | 'churn';
export type Bucket = 'week' | 'month' | 'quarter';

export interface ActivityResponse {
  repositories: {
    name: string; description: string; stars: number; created_at: string;
    commits: {
      oid: string; authored_at: string; additions: number; deletions: number; changed_files: number;
      is_merge: boolean; headline: string; actor: 'me' | 'agent' | 'bot'; ai_assistant: string | null;
    }[];
    releases: { name: string; day: string }[];
    traffic: { day: string; views: number; clones: number }[];
  }[];
}

export interface Commit {
  repo: string; oid: string; time: number; added: number; removed: number; files: number;
  merge: boolean; headline: string; who: Who; assistant: string | null;
}

export interface Repo {
  name: string; description: string; stars: number;
  releases: { name: string; day: string }[];
  traffic: { day: string; views: number; clones: number }[];
}

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** Splits the owner's commits into those made alone and those naming an assistant. */
export function parseActivity(response: ActivityResponse): { repos: Repo[]; commits: Commit[] } {
  const commits = response.repositories.flatMap((repository) => repository.commits.map((commit): Commit => ({
    repo: repository.name, oid: commit.oid, time: Date.parse(commit.authored_at),
    added: commit.additions, removed: commit.deletions, files: commit.changed_files,
    merge: commit.is_merge, headline: commit.headline,
    who: commit.actor === 'me' ? (commit.ai_assistant ? 'ai' : 'me') : commit.actor,
    assistant: commit.ai_assistant
  })));
  commits.sort((a, b) => a.time - b.time);
  return {
    commits,
    repos: response.repositories.map(({ name, description, stars, releases, traffic }) => ({ name, description, stars, releases, traffic }))
  };
}

export function metricValue(commit: Commit, metric: Metric): number {
  switch (metric) {
    case 'commits': return 1;
    case 'added': return commit.added;
    case 'removed': return commit.removed;
    case 'net': return commit.added - commit.removed;
    case 'churn': return commit.added + commit.removed;
  }
}

/** Bots run on schedules, so they say nothing about when somebody was working. */
export function isWork(commit: Commit): boolean {
  return commit.who !== 'bot';
}

export function groupBy<T, K>(items: T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item); else groups.set(key(item), [item]);
  }
  return groups;
}

export function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

// --- Calendar -----------------------------------------------------------------------------

/** Local `YYYY-MM-DD`. */
export function dayKey(time: number): string {
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Local midnight of a `YYYY-MM-DD` day; a bare date string would parse as UTC. */
export function dayStart(day: string): number {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date).getTime();
}

/** Days between two calendar days, unaffected by 23- and 25-hour days. */
export function daysBetween(from: string, to: string): number {
  return Math.round((dayStart(to) - dayStart(from)) / DAY);
}

/** Monday-based week, month or quarter containing `time`, as its local start. */
export function bucketStart(time: number, bucket: Bucket): number {
  const date = new Date(time);
  const [year, month, day] = [date.getFullYear(), date.getMonth(), date.getDate()];
  if (bucket === 'week') return new Date(year, month, day - ((date.getDay() + 6) % 7)).getTime();
  return new Date(year, bucket === 'month' ? month : month - (month % 3), 1).getTime();
}

export function nextBucket(start: number, bucket: Bucket): number {
  const date = new Date(start);
  const [year, month, day] = [date.getFullYear(), date.getMonth(), date.getDate()];
  if (bucket === 'week') return new Date(year, month, day + 7).getTime();
  return new Date(year, month + (bucket === 'month' ? 1 : 3), 1).getTime();
}

/** Every bucket start from the one containing `from` to the one containing `to`. */
export function bucketsBetween(from: number, to: number, bucket: Bucket): number[] {
  const starts = [];
  for (let start = bucketStart(from, bucket); start <= to; start = nextBucket(start, bucket)) starts.push(start);
  return starts;
}

/** Sums `value` per bucket, aligned with `buckets`; items outside them are ignored. */
export function bucketed<T>(items: T[], buckets: number[], bucket: Bucket, time: (item: T) => number, value: (item: T) => number): number[] {
  const index = new Map(buckets.map((start, position) => [start, position]));
  const totals = buckets.map(() => 0);
  for (const item of items) {
    const position = index.get(bucketStart(time(item), bucket));
    if (position !== undefined) totals[position] += value(item);
  }
  return totals;
}

// --- Matrix -------------------------------------------------------------------------------

export type MatrixSort = 'last' | 'total' | 'recent' | 'idle';

export interface MatrixRow {
  repo: string; cells: { value: number; commits: number; days: Map<string, number> }[];
  total: number; commits: number; recent: number; last: number; idleDays: number;
}

/**
 * One row per repository, one cell per bucket. `commits` is the full history in time order: the
 * cells and totals cover the buckets, while last activity and inactivity look at all of it, so a
 * repository that was silent for the whole range still gets its (empty) row.
 */
export function matrixRows(commits: Commit[], buckets: number[], bucket: Bucket, metric: Metric, now: number): MatrixRow[] {
  const index = new Map(buckets.map((start, position) => [start, position]));
  return [...groupBy(commits, (commit) => commit.repo)].map(([repo, own]) => {
    const cells = buckets.map(() => ({ value: 0, commits: 0, days: new Map<string, number>() }));
    for (const commit of own) {
      const cell = cells[index.get(bucketStart(commit.time, bucket)) ?? -1];
      if (!cell) continue;
      cell.value += metricValue(commit, metric);
      cell.commits += 1;
      const day = dayKey(commit.time);
      cell.days.set(day, (cell.days.get(day) ?? 0) + 1);
    }
    return {
      repo, cells, total: sum(cells.map((cell) => cell.value)), commits: sum(cells.map((cell) => cell.commits)),
      recent: own.filter((commit) => commit.time > now - 30 * DAY).length,
      last: own[own.length - 1].time,
      idleDays: longestGap(own.map((commit) => dayKey(commit.time)), dayKey(now))?.days ?? 0
    };
  });
}

export function sortMatrix(rows: MatrixRow[], sort: MatrixSort): MatrixRow[] {
  const key: Record<MatrixSort, (row: MatrixRow) => number> = {
    last: (row) => row.last, total: (row) => row.total, recent: (row) => row.recent, idle: (row) => row.idleDays
  };
  return [...rows].sort((a, b) => key[sort](b) - key[sort](a) || b.last - a.last || a.repo.localeCompare(b.repo));
}

/** Upper limits splitting the positive values into at most `count` equally filled steps. */
export function quantileSteps(values: number[], count = 5): number[] {
  const sorted = values.filter((value) => value > 0).sort((a, b) => a - b);
  if (!sorted.length) return [];
  const limits = Array.from({ length: count }, (_, step) => Math.ceil(quantile(sorted, (step + 1) / count)));
  return [...new Set(limits)];
}

// --- Distributions ------------------------------------------------------------------------

export function quantile(sorted: number[], p: number): number {
  const position = (sorted.length - 1) * p;
  const below = Math.floor(position);
  const above = Math.min(below + 1, sorted.length - 1);
  return sorted[below] + (sorted[above] - sorted[below]) * (position - below);
}

/** `[5%, 25%, median, 75%, 95%]` */
export function box(values: number[]): [number, number, number, number, number] {
  const sorted = [...values].sort((a, b) => a - b);
  return [0.05, 0.25, 0.5, 0.75, 0.95].map((p) => quantile(sorted, p)) as [number, number, number, number, number];
}

function gaussian(distance: number, bandwidth: number): number {
  return Math.exp(-0.5 * (distance / bandwidth) ** 2) / (bandwidth * Math.sqrt(2 * Math.PI));
}

/** Gaussian-smoothed events per week, sampled at `points` evenly spaced moments. */
export function density(times: number[], from: number, to: number, points: number, bandwidth: number): [number, number][] {
  const step = (to - from) / (points - 1);
  const totals = new Array<number>(points).fill(0);
  const reach = Math.ceil((4 * bandwidth) / step);
  for (const time of times) {
    const centre = Math.round((time - from) / step);
    for (let point = Math.max(0, centre - reach); point <= Math.min(points - 1, centre + reach); point++) {
      totals[point] += gaussian(from + point * step - time, bandwidth);
    }
  }
  return totals.map((total, point) => [from + point * step, total * 7 * DAY]);
}

/** The day is drawn from 04:00, the quietest hour, so a late evening isn't cut in two. */
export const DAY_OPENS = 4;

/** Local hour with fractions, from 4 up to 28 (28 = 04:00 the next morning). */
export function hourOfDay(time: number): number {
  const date = new Date(time);
  const hour = date.getHours() + date.getMinutes() / 60;
  return hour < DAY_OPENS ? hour + 24 : hour;
}

/** Smoothed share of events per hour (in %) across 24 hours; smoothing wraps at midnight. */
export function hourDensity(times: number[], bandwidth = 0.75): [number, number][] {
  const hours = times.map(hourOfDay);
  return Array.from({ length: 97 }, (_, quarter) => {
    const at = DAY_OPENS + quarter / 4;
    const total = sum(hours.map((hour) => {
      const apart = Math.abs(at - hour);
      return gaussian(Math.min(apart, 24 - apart), bandwidth);
    }));
    return [at, hours.length ? (total / hours.length) * 100 : 0];
  });
}

/**
 * Average events an hour on one day, Gaussian-smoothed and wrapping at midnight: the area under
 * the curve is events a day. Unlike `hourDensity`, a group that is active less often stays smaller.
 */
export function hourRate(times: number[], days: number): [number, number][] {
  return hourDensity(times).map(([at, share]) => [at, days ? (share / 100) * times.length / days : 0]);
}

/** How many days of each weekday (Monday = 0) the calendar days from `from` to `now` hold. */
export function weekdayCounts(from: number, now: number): number[] {
  const counts = new Array<number>(7).fill(0);
  const day = new Date(from);
  day.setHours(12, 0, 0, 0);
  for (; day.getTime() - 12 * HOUR <= now; day.setDate(day.getDate() + 1)) counts[(day.getDay() + 6) % 7] += 1;
  return counts;
}

/** `[weekday (Monday = 0)][hour]` counts, the small hours belonging to the day before. */
export function weekHours(times: number[]): number[][] {
  const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const time of times) {
    grid[workWeekday(time)][new Date(time).getHours()] += 1;
  }
  return grid;
}

/** Keeps the sign and spreads both ten lines and a million over one axis; 0 stays 0. */
export function symlog(value: number): number {
  return Math.sign(value) * Math.log10(1 + Math.abs(value));
}

export function fromSymlog(value: number): number {
  return Math.sign(value) * (10 ** Math.abs(value) - 1);
}

/** Weekday (Monday = 0) a moment belongs to when days start at 04:00, as in `hourOfDay`. */
export function workWeekday(time: number): number {
  return (new Date(time - DAY_OPENS * HOUR).getDay() + 6) % 7;
}

/** Lines touched by each commit that touched any; merges repeat what their commits did. */
export function commitSizes(commits: Commit[]): number[] {
  return commits.filter((commit) => !commit.merge).map((commit) => metricValue(commit, 'churn')).filter((size) => size > 0);
}

// --- Streaks and gaps ---------------------------------------------------------------------

export interface DaySpan { days: number; from: string; to: string; }

export function longestStreak(days: string[]): DaySpan | null {
  let best: DaySpan | null = null;
  let current: DaySpan | null = null;
  for (const day of [...new Set(days)].sort()) {
    current = current && daysBetween(current.to, day) === 1
      ? { days: current.days + 1, from: current.from, to: day }
      : { days: 1, from: day, to: day };
    if (!best || current.days > best.days) best = current;
  }
  return best;
}

/** Longest run of days without activity between two active days, or since the last one. */
export function longestGap(days: string[], today: string): DaySpan | null {
  const active = [...new Set([...days, today])].sort();
  let best: DaySpan | null = null;
  for (let index = 1; index < active.length; index++) {
    // Today still counts as quiet when nothing has happened yet.
    const closing = active[index] === today && !days.includes(today) ? 0 : 1;
    const quiet = daysBetween(active[index - 1], active[index]) - closing;
    if (quiet > 0 && (!best || quiet > best.days)) best = { days: quiet, from: active[index - 1], to: active[index] };
  }
  return best;
}

/** Share of weeks with a commit, from the first one to now. */
export function consistency(commits: Commit[], now: number): number {
  if (!commits.length) return 0;
  const weeks = bucketsBetween(commits[0].time, now, 'week').length;
  return new Set(commits.map((commit) => bucketStart(commit.time, 'week'))).size / weeks;
}

export type Status = 'active' | 'quiet' | 'dormant';

export function status(last: number, now: number): Status {
  if (now - last <= 30 * DAY) return 'active';
  return now - last <= 365 * DAY ? 'quiet' : 'dormant';
}

/** Days busier than the average active day by 1.5 standard deviations, busiest first. */
export function notableDays(commits: Commit[]): { day: string; commits: number }[] {
  const days = [...groupBy(commits, (commit) => dayKey(commit.time))].map(([day, own]) => ({ day, commits: own.length }));
  if (days.length < 5) return [];
  const mean = sum(days.map((day) => day.commits)) / days.length;
  const deviation = Math.sqrt(sum(days.map((day) => (day.commits - mean) ** 2)) / days.length);
  return days.filter((day) => day.commits > mean + 1.5 * deviation).sort((a, b) => b.commits - a.commits);
}

// --- Estimated working time ---------------------------------------------------------------

export const SESSION_GAP = 2 * HOUR;
export const SESSION_LEAD_IN = HOUR / 2;

/** The time attributed to one commit; `session` indexes the session it belongs to. */
export interface WorkSlice { repo: string; time: number; hours: number; session: number; }
export interface Session { start: number; end: number; hours: number; repos: Set<string>; }

/**
 * Groups commits less than two hours apart into sessions, across every repository so parallel
 * work isn't counted twice. The time leading up to a commit goes to that commit's repository;
 * a session's first commit gets a flat half hour. `commits` must be in time order.
 */
export function workSessions(commits: Commit[]): { sessions: Session[]; slices: WorkSlice[] } {
  const sessions: Session[] = [];
  const slices: WorkSlice[] = [];
  let session: Session | undefined;
  for (const commit of commits.filter(isWork)) {
    const continues = session !== undefined && commit.time - session.end < SESSION_GAP;
    const spent = continues ? commit.time - session!.end : SESSION_LEAD_IN;
    if (!continues) {
      session = { start: commit.time - SESSION_LEAD_IN, end: commit.time, hours: 0, repos: new Set() };
      sessions.push(session);
    }
    session!.end = commit.time;
    session!.hours += spent / HOUR;
    session!.repos.add(commit.repo);
    slices.push({ repo: commit.repo, time: commit.time, hours: spent / HOUR, session: sessions.length - 1 });
  }
  return { sessions, slices };
}

/** Hours per session, counting only the given slices, so one repository's share of mixed sessions. */
export function sessionLengths(slices: WorkSlice[]): number[] {
  return [...groupBy(slices, (slice) => slice.session).values()].map((own) => sum(own.map((slice) => slice.hours)));
}

// --- Code size ----------------------------------------------------------------------------

export function cumulative(values: number[], start = 0): number[] {
  let total = start;
  return values.map((value) => (total += value));
}

export interface Candle { open: number; close: number; low: number; high: number; }

/** Net lines as weekly (or monthly…) candles: each one opens where the previous one closed. */
export function codeCandles(commits: Commit[], buckets: number[], bucket: Bucket): Candle[] {
  const before = commits.filter((commit) => buckets.length && commit.time < buckets[0]);
  const groups = groupBy(commits, (commit) => bucketStart(commit.time, bucket));
  let size = sum(before.map((commit) => metricValue(commit, 'net')));
  return buckets.map((start) => {
    const candle = { open: size, close: size, low: size, high: size };
    for (const commit of groups.get(start) ?? []) {
      size += metricValue(commit, 'net');
      candle.low = Math.min(candle.low, size);
      candle.high = Math.max(candle.high, size);
    }
    candle.close = size;
    return candle;
  });
}

/** Running total of a metric per week since the first commit, whatever the calendar date. */
export function growthByAge(commits: Commit[], metric: Metric, now: number): number[] {
  if (!commits.length) return [];
  const weeks = bucketsBetween(commits[0].time, now, 'week');
  return cumulative(bucketed(commits, weeks, 'week', (commit) => commit.time, (commit) => metricValue(commit, metric)));
}

export interface WorkDay { repo: string; day: string; commits: number; added: number; removed: number; }

/** Days with the most lines touched, per repository. */
export function biggestDays(commits: Commit[]): WorkDay[] {
  return [...groupBy(commits, (commit) => `${commit.repo} ${dayKey(commit.time)}`).values()]
    .map((own) => ({
      repo: own[0].repo, day: dayKey(own[0].time), commits: own.length,
      added: sum(own.map((commit) => commit.added)), removed: sum(own.map((commit) => commit.removed))
    }))
    .sort((a, b) => b.added + b.removed - a.added - a.removed);
}

// --- Summary ------------------------------------------------------------------------------

export interface Summary {
  commits: number; added: number; removed: number; hours: number; repos: number;
  activeDays: number; totalDays: number; streak: DaySpan | null; gap: DaySpan | null;
}

/** Headline numbers for commits already narrowed to a range that ends at `now`. */
export function summarise(commits: Commit[], slices: WorkSlice[], from: number, now: number): Summary {
  const days = commits.filter(isWork).map((commit) => dayKey(commit.time));
  const today = dayKey(now);
  const first = commits.length ? Math.max(from, commits[0].time) : now;
  return {
    commits: commits.length,
    added: sum(commits.map((commit) => commit.added)),
    removed: sum(commits.map((commit) => commit.removed)),
    hours: sum(slices.map((slice) => slice.hours)),
    repos: new Set(commits.map((commit) => commit.repo)).size,
    activeDays: new Set(days).size,
    totalDays: daysBetween(dayKey(first), today) + 1,
    streak: longestStreak(days),
    gap: days.length ? longestGap(days, today) : null
  };
}

export interface RepoStats {
  repo: string; commits: number; added: number; removed: number; hours: number; activeDays: number;
  consistency: number; weeks: number; status: Status; first: number; last: number;
  streak: DaySpan | null; gap: DaySpan | null;
}

/** Whole-history figures per repository, most commits first. `commits` must be in time order. */
export function repoStats(commits: Commit[], slices: WorkSlice[], now: number): RepoStats[] {
  const hours = groupBy(slices, (slice) => slice.repo);
  return [...groupBy(commits, (commit) => commit.repo)].map(([repo, own]): RepoStats => {
    const { activeDays, streak, gap, added, removed, hours: spent } = summarise(own, hours.get(repo) ?? [], own[0].time, now);
    const last = own[own.length - 1].time;
    return {
      repo, commits: own.length, added, removed, hours: spent, activeDays, streak, gap,
      consistency: consistency(own, now), weeks: bucketsBetween(own[0].time, now, 'week').length,
      status: status(last, now), first: own[0].time, last
    };
  }).sort((a, b) => b.commits - a.commits || a.repo.localeCompare(b.repo));
}

/** Highest share of weeks with a commit; a repository under eight weeks old proves nothing yet. */
export function mostConsistent(stats: RepoStats[]): RepoStats | null {
  return stats.filter((repo) => repo.weeks >= 8).sort((a, b) => b.consistency - a.consistency || b.commits - a.commits)[0] ?? null;
}

const CSV_COLUMNS = ['repository', 'oid', 'authored_at', 'who', 'assistant', 'added', 'removed', 'files', 'merge', 'headline'];

export function commitsCsv(commits: Commit[]): string {
  const rows = commits.map((commit) => [
    commit.repo, commit.oid, new Date(commit.time).toISOString(), commit.who, commit.assistant ?? '',
    String(commit.added), String(commit.removed), String(commit.files), String(commit.merge), commit.headline
  ].map(csvField).join(','));
  return [CSV_COLUMNS.join(','), ...rows].join('\n') + '\n';
}
