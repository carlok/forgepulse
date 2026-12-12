/** The Activity pages' controls, kept in the URL so a link reopens the same view. */
import type { Bucket, MatrixSort, Metric, Who } from './activity';

export type Range = '30' | '90' | '365' | 'all';

export interface ActivityView { range: Range; bucket: Bucket; metric: Metric; who: Who[]; sort: MatrixSort; }

export const RANGES: [Range, string][] = [['30', '30 days'], ['90', '90 days'], ['365', '1 year'], ['all', 'All']];
export const BUCKETS: [Bucket, string][] = [['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter']];
export const METRICS: [Metric, string][] = [['commits', 'Commits'], ['added', 'Added'], ['removed', 'Removed'], ['net', 'Net'], ['churn', 'Churn']];
export const SORTS: [MatrixSort, string][] = [['last', 'Last activity'], ['total', 'Total'], ['recent', 'Recent activity'], ['idle', 'Longest inactivity']];
export const WHO: Who[] = ['me', 'ai', 'agent', 'bot'];

const DEFAULTS: ActivityView = { range: '365', bucket: 'week', metric: 'commits', who: WHO, sort: 'last' };

/** Unknown or missing values fall back to the defaults, so an edited URL can't break the page. */
export function parseView(search: string): ActivityView {
  const params = new URLSearchParams(search);
  const pick = <T extends string>(name: string, options: [T, string][], fallback: T): T =>
    options.find(([value]) => value === params.get(name))?.[0] ?? fallback;
  const who = WHO.filter((group) => params.get('who')?.split(',').includes(group));
  return {
    range: pick('range', RANGES, DEFAULTS.range), bucket: pick('bucket', BUCKETS, DEFAULTS.bucket),
    metric: pick('metric', METRICS, DEFAULTS.metric), sort: pick('sort', SORTS, DEFAULTS.sort),
    who: who.length ? who : DEFAULTS.who
  };
}

/** Only what differs from the defaults, with its leading `?`. */
export function viewQuery(view: ActivityView): string {
  const params = new URLSearchParams();
  for (const name of ['range', 'bucket', 'metric', 'sort'] as const) {
    if (view[name] !== DEFAULTS[name]) params.set(name, view[name]);
  }
  if (view.who.length !== WHO.length) params.set('who', view.who.join(','));
  const query = params.toString().replaceAll('%2C', ',');
  return query && `?${query}`;
}

/** `null` outside the Activity pages; `repository` is `null` on the page covering all of them. */
export function activityRoute(pathname: string): { repository: string | null } | null {
  if (/^\/activity\/?$/.test(pathname)) return { repository: null };
  const match = pathname.match(/^\/activity\/([^/]+)\/([^/]+)$/);
  return match ? { repository: `${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}` } : null;
}

export function activityPath(repository: string | null, query = ''): string {
  return `/activity${repository ? `/${repository.split('/').map(encodeURIComponent).join('/')}` : ''}${query}`;
}
