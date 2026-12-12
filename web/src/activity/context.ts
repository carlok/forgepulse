import type { Bucket, Commit, Metric, Repo, RepoStats, WorkSlice } from '../lib/activity';

/** What every section draws from, already narrowed to the chosen people, range and repository. */
export interface ActivityContext {
  /** `null` on the page covering every repository. */
  repository: string | null;
  repos: Repo[];
  /** In range, in time order. */
  commits: Commit[];
  slices: WorkSlice[];
  /** Whole history, for running totals and repository age. */
  allCommits: Commit[];
  /** Whole-history figures of the repositories with a commit in range. */
  stats: RepoStats[];
  /** The repositories with a colour of their own, whatever the filters. */
  colors: Map<string, string>;
  bucket: Bucket;
  buckets: number[];
  metric: Metric;
  from: number;
  now: number;
  openRepo: (name: string) => void;
  repoHref: (name: string) => string;
}
