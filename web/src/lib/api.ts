import type { ActivityResponse } from './activity';

export interface Repository {
  name: string;
  description: string;
  stars: number;
  forks: number;
  is_fork: boolean;
  is_archived: boolean;
}

export type RankTrend = 'up' | 'down' | 'stable' | 'unknown';

export interface RepositorySummary extends Repository {
  total_views: number;
  total_view_uniques: number;
  total_clones: number;
  total_clone_uniques: number;
  clones_1d: number;
  clones_7d: number;
  clones_30d: number;
  clone_rank: number;
  clone_rank_trend: RankTrend;
  clone_share_percent: number;
  clone_daily_median: number | null;
  human_attention: HumanAttention;
  attention_rank_trend: RankTrend;
  diagnoses: Diagnosis[];
}

export interface HumanAttentionComponents {
  unique_views_7d: number | null;
  external_referrer_uniques_14d: number | null;
  new_stars_30d: number | null;
  new_forks_30d: number | null;
}
export interface HumanAttention { version: string; score: number | null; rank: number | null; components: HumanAttentionComponents; }
export interface Diagnosis { kind: string; evidence: string[]; }

export interface CloneChartPoint {
  day: string;
  total_clones: number;
  unique_cloners: number;
}

export interface CloneStatistics {
  mean: number;
  median: number;
  population_variance: number;
  population_standard_deviation: number;
  minimum: number;
  maximum: number;
  p95: number;
}

export interface DayPoint { day: string; count: number; uniques: number; }
export interface ReferrerPoint { captured_on: string; referrer: string; count: number; uniques: number; }
export interface PathPoint { captured_on: string; path: string; title: string; count: number; uniques: number; }
export interface StarPoint { day: string; total: number; }

export interface Dashboard {
  ranking: 'human_attention' | 'clone_volume';
  items: RepositorySummary[];
  total_count: number;
  total_stars: number;
  total_forks: number;
  total_views: number;
  total_clones: number;
  chart: CloneChartPoint[];
  views_chart: DayPoint[];
  total_clone_statistics: CloneStatistics | null;
  unique_clone_statistics: CloneStatistics | null;
  repository_clone_daily_median: number | null;
}

export interface RepositoryDetail {
  summary: RepositorySummary;
  clones: DayPoint[];
  views: DayPoint[];
  referrers: ReferrerPoint[];
  paths: PathPoint[];
  stars: StarPoint[];
  forks: StarPoint[];
}

export interface HealthStatus {
  status: string;
  version?: string;
  git_ref: string;
}

export function buildLabel(health: HealthStatus): string {
  return health.version ? `v${health.version} · ${health.git_ref}` : health.git_ref;
}

export interface SyncRun {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: 'running' | 'succeeded' | 'failed';
  repositories_synced: number;
  message: string | null;
}

export async function loadHealth(): Promise<HealthStatus> {
  const response = await fetch('/api/health');
  if (!response.ok) throw new Error(`Health request failed: ${response.status}`);
  return response.json() as Promise<HealthStatus>;
}

export async function loadSyncRuns(): Promise<SyncRun[]> {
  const response = await fetch('/api/v1/sync-runs');
  if (!response.ok) throw new Error(`Sync runs request failed: ${response.status}`);
  return response.json() as Promise<SyncRun[]>;
}

export interface StarEvent {
  repository_name: string;
  login: string;
  avatar_url: string;
  html_url: string;
  starred_at: string;
}

export async function loadStarEvents(): Promise<StarEvent[]> {
  const response = await fetch('/api/v1/star-events');
  if (!response.ok) throw new Error(`Star events request failed: ${response.status}`);
  return response.json() as Promise<StarEvent[]>;
}

export interface SyncResult {
  status: string;
  repositories_synced: number;
}

export async function triggerSync(): Promise<SyncResult> {
  const response = await fetch('/api/v1/sync', { method: 'POST' });
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error
      : `Sync request failed: ${response.status}`;
    throw new Error(message);
  }
  return body as SyncResult;
}

/** Which repositories a request covers; anything not set to false is included. */
export interface RepositoryScope { includeArchived?: boolean; includeForks?: boolean; }

function scopeParams({ includeArchived = true, includeForks = true }: RepositoryScope): string {
  return (includeArchived ? '' : '&include_archived=false') + (includeForks ? '' : '&include_forks=false');
}

export async function loadDashboard(
  query = '',
  page = 1,
  perPage = 25,
  ranking: 'human_attention' | 'clone_volume' = 'human_attention',
  sort: string | null = null,
  dir: 'asc' | 'desc' | null = null,
  scope: RepositoryScope = {}
): Promise<Dashboard> {
  let url = `/api/v1/dashboard?q=${encodeURIComponent(query)}&page=${page}&per_page=${perPage}&ranking=${ranking}`;
  if (sort) url += `&sort=${encodeURIComponent(sort)}`;
  if (dir) url += `&dir=${dir}`;
  url += scopeParams(scope);
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Dashboard request failed: ${response.status}`);
  return response.json() as Promise<Dashboard>;
}

export async function loadRepository(name: string): Promise<RepositoryDetail> {
  const [owner, repository] = name.split('/', 2);
  const response = await fetch(`/api/v1/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`);
  if (!response.ok) throw new Error(`Repository request failed: ${response.status}`);
  return response.json() as Promise<RepositoryDetail>;
}

export async function loadActivity(): Promise<ActivityResponse> {
  const response = await fetch('/api/v1/activity');
  if (!response.ok) throw new Error(`Activity request failed: ${response.status}`);
  return response.json() as Promise<ActivityResponse>;
}

export function exportUrl(query = '', scope: RepositoryScope = {}): string {
  return `/api/v1/export.jsonl?q=${encodeURIComponent(query)}${scopeParams(scope)}`;
}
