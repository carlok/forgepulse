/** Finds what a busy history buries: work left behind, never released, or simply forgotten. */
import {
  DAY, dayKey, dayStart, groupBy, hourOfDay, HOUR, isWork, metricValue, sum, type Commit, type Repo, type Session, type WorkSlice
} from './activity';

const UPKEEP = [
  /^(chore|ci|build|docs|deps|style|test|security)\b[^:]*:/i,
  /\bbump(s|ed)?\b/i, /^(upgrade|pin|relicense)\b/i, /\blicen[cs]e\b/i, /\breadme\b/i, /\bCI\b/
];

/** Judged by its first line alone: version bumps, licences, CI, docs. They keep a repository looking alive. */
export function isUpkeep(commit: Commit): boolean {
  return commit.merge || UPKEEP.some((pattern) => pattern.test(commit.headline));
}

export function isRealWork(commit: Commit): boolean {
  return isWork(commit) && !isUpkeep(commit);
}

export interface Unreleased { release: string; since: number; work: number; upkeep: number; }

/** Commits made after the day of the latest release; `null` without one, or with nothing new since. */
export function unreleased(repo: Repo, commits: Commit[]): Unreleased | null {
  const latest = [...repo.releases].sort((a, b) => b.day.localeCompare(a.day))[0];
  if (!latest) return null;
  const after = commits.filter((commit) => isWork(commit) && !commit.merge && dayKey(commit.time) > latest.day);
  const work = after.filter(isRealWork).length;
  return work ? { release: latest.name, since: dayStart(latest.day), work, upkeep: after.length - work } : null;
}

export interface RepoMemory {
  repo: string; commits: Commit[]; hours: number; views: number; first: number;
  /** The latest commit that moved the project forward. */
  lastWork: Commit; quietDays: number; unreleased: Unreleased | null;
}

/** Every repository with real work in it, most estimated hours first. */
export function memories(repos: Repo[], commits: Commit[], slices: WorkSlice[], now: number): RepoMemory[] {
  const own = groupBy(commits.filter(isWork), (commit) => commit.repo);
  const hours = groupBy(slices, (slice) => slice.repo);
  return repos.flatMap((repo) => {
    const work = own.get(repo.name) ?? [];
    const lastWork = work.filter(isRealWork).at(-1);
    if (!lastWork) return [];
    return [{
      repo: repo.name, commits: work, first: work[0].time, lastWork, quietDays: Math.floor((now - lastWork.time) / DAY),
      hours: sum((hours.get(repo.name) ?? []).map((slice) => slice.hours)),
      views: sum(repo.traffic.filter((day) => dayStart(day.day) > now - 30 * DAY).map((day) => day.views)),
      unreleased: unreleased(repo, work)
    }];
  }).sort((a, b) => b.hours - a.hours || a.repo.localeCompare(b.repo));
}

/**
 * No real work for over 30 days, even if a version bump came since. Repositories that are nearly all
 * upkeep, such as a profile README, were never projects to come back to.
 */
export function forgotten(all: RepoMemory[]): RepoMemory[] {
  return all.filter(({ quietDays, commits }) => quietDays > 30 && commits.filter(isRealWork).length * 10 > commits.length);
}

export interface Capsule { months: number; day: number; commits: number; hours: number; repos: [string, number][]; highlight: Commit; }

/** The week around this day one, three, six and twelve months ago; weeks without real work are left out. */
export function timeCapsules(commits: Commit[], slices: WorkSlice[], now: number): Capsule[] {
  return [1, 3, 6, 12].flatMap((months) => {
    const today = new Date(now);
    const lastOfMonth = new Date(today.getFullYear(), today.getMonth() - months + 1, 0).getDate();
    const day = new Date(today.getFullYear(), today.getMonth() - months, Math.min(today.getDate(), lastOfMonth)).getTime();
    const within = ({ time }: { time: number }) => time >= day - 3 * DAY && time < day + 4 * DAY;
    const week = commits.filter((commit) => isWork(commit) && within(commit));
    const highlight = week.filter(isRealWork).sort((a, b) => metricValue(b, 'churn') - metricValue(a, 'churn'))[0];
    if (!highlight) return [];
    const repos = [...groupBy(week, (commit) => commit.repo)].map(([repo, own]): [string, number] => [repo, own.length]).sort((a, b) => b[1] - a[1]);
    return [{ months, day, commits: week.length, hours: sum(slices.filter(within).map((slice) => slice.hours)), repos, highlight }];
  });
}

export interface Pair { a: string; b: string; sessions: number; }

/** Sessions touching more repositories than this are sweeps, such as one fix applied everywhere. */
const SWEEP = 6;

/** Repositories worked on in the same sitting, most often first. */
export function workedTogether(sessions: Session[]): Pair[] {
  const pairs = new Map<string, Pair>();
  for (const { repos } of sessions) {
    if (repos.size > SWEEP) continue;
    const names = [...repos].sort();
    names.forEach((a, index) => names.slice(index + 1).forEach((b) => {
      const pair = pairs.get(`${a} ${b}`) ?? { a, b, sessions: 0 };
      pair.sessions += 1;
      pairs.set(`${a} ${b}`, pair);
    }));
  }
  return [...pairs.values()].sort((x, y) => y.sessions - x.sessions || x.a.localeCompare(y.a));
}

export interface Records {
  longest: Session; widest: Session; latest: Commit;
  busiestHour: { start: number; commits: number };
  /** The longest pause in one repository that ended with more real work. */
  comeback: { repo: string; days: number; back: number } | null;
}

export function records(commits: Commit[], sessions: Session[]): Records | null {
  const work = commits.filter(isWork);
  if (!work.length) return null;
  const top = <T>(items: T[], score: (item: T) => number) => items.reduce((best, item) => (score(item) > score(best) ? item : best));
  const hours = [...groupBy(work, (commit) => Math.floor(commit.time / HOUR) * HOUR)].map(([start, own]) => ({ start, commits: own.length }));
  const pauses = [...groupBy(work.filter(isRealWork), (commit) => commit.repo)].flatMap(([repo, own]) =>
    own.slice(1).map((commit, index) => ({ repo, days: Math.floor((commit.time - own[index].time) / DAY), back: commit.time })));
  const comeback = pauses.length ? top(pauses, (pause) => pause.days) : null;
  return {
    longest: top(sessions, (session) => session.hours), widest: top(sessions, (session) => session.repos.size),
    latest: top(work, (commit) => hourOfDay(commit.time)), busiestHour: top(hours, (hour) => hour.commits),
    comeback: comeback?.days ? comeback : null
  };
}
