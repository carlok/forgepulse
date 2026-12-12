/** Colours, formats and echarts parts shared by the Activity charts. */
import { format } from 'echarts';
import type { Bucket, Metric, Who } from '../lib/activity';

export const SURFACE = '#10161d';
const GRID_LINE = '#1f2a35';
const TEXT = '#d7e2e9';
export const TEXT_MUTED = '#8fa3ad';

/** Checked as a set for contrast on the panel colour and for colour-blind separation, in this order. */
export const PALETTE = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
/** Few to many. */
export const RAMP = ['#6b4717', '#96651b', '#c08425', '#e8a840', '#ffd791'];
/** Few to many lines removed, for metrics that can go below zero. */
export const RAMP_NEGATIVE = ['#0e3d7e', '#1757ac', '#257de0', '#6aabf1', '#b6d5f8'];

export const GROUPS: Record<Who, { name: string; color: string; title: string }> = {
  me: { name: 'You alone', color: PALETTE[0], title: 'Your commits that name no AI assistant' },
  ai: { name: 'You with AI', color: PALETTE[1], title: 'Your commits naming an AI assistant as co-author' },
  agent: { name: 'Agents', color: PALETTE[2], title: 'Coding agents committing to your repositories under their own account' },
  bot: { name: 'Bots', color: PALETTE[3], title: 'Dependabot, GitHub Actions and other automation' }
};

const LOCALE = 'en-GB';
// British English abbreviates a million as "m".
const COMPACT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 });
const WHOLE = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 0 });

export const escape = format.encodeHTML;
export const compact = (value: number): string => COMPACT.format(value);
export const whole = (value: number): string => WHOLE.format(value);
/** Never "−0". */
export const minus = (value: number): string => (value ? `−${whole(value)}` : '0');
export const shortName = (repository: string): string => repository.slice(repository.indexOf('/') + 1);
/** "commits" or "lines added", for sentences and axis names. */
export const metricUnit = (metric: Metric): string => ({ commits: 'commits', added: 'lines added', removed: 'lines removed', net: 'net lines', churn: 'lines added + removed' })[metric];

export const capital = (text: string): string => text[0].toUpperCase() + text.slice(1);

export function plural(count: number, noun: string): string {
  return `${whole(count)} ${noun}${count === 1 ? '' : 's'}`;
}

export function formatDay(time: number): string {
  return new Date(time).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatTime(time: number): string {
  return new Date(time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
}

export function formatHours(hours: number): string {
  return hours < 10 ? `${hours.toFixed(1)} h` : `${whole(hours)} h`;
}

/** "3 d ago", "5 mo ago"; whole days, so a commit this morning is "today". */
export function ago(time: number, now: number): string {
  const days = Math.floor((now - time) / 86_400_000);
  if (days < 1) return 'today';
  if (days < 60) return `${days} d ago`;
  return days < 730 ? `${Math.round(days / 30.4)} mo ago` : `${Math.round(days / 365)} y ago`;
}

/** Axis label of a bucket. */
export function bucketShort(start: number, bucket: Bucket): string {
  const date = new Date(start);
  const year = `’${String(date.getFullYear()).slice(2)}`;
  if (bucket === 'quarter') return `Q${date.getMonth() / 3 + 1} ${year}`;
  const month = date.toLocaleDateString(LOCALE, { month: 'short' });
  return bucket === 'month' ? `${month} ${year}` : `${date.getDate()} ${month} ${year}`;
}

/** Tooltip title of a bucket. */
export function bucketTitle(start: number, bucket: Bucket): string {
  return bucket === 'week' ? `Week of ${formatDay(start)}` : bucketShort(start, bucket);
}

export const TOOLTIP = {
  backgroundColor: '#161e27', borderColor: '#29394a', textStyle: { color: TEXT, fontSize: 12 }, confine: true
};

export const BASE = {
  backgroundColor: 'transparent', color: PALETTE, animationDuration: 300,
  animation: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  textStyle: { fontFamily: "'JetBrains Mono', ui-monospace, monospace" }
};

export const AXIS = {
  axisLine: { lineStyle: { color: GRID_LINE } }, axisTick: { show: false },
  axisLabel: { color: TEXT_MUTED, fontSize: 11 }, splitLine: { lineStyle: { color: GRID_LINE } },
  nameTextStyle: { color: TEXT_MUTED, fontSize: 11 }
};

export const LEGEND = {
  top: 0, left: 8, type: 'scroll', itemWidth: 12, itemHeight: 8, icon: 'roundRect',
  textStyle: { color: TEXT_MUTED, fontSize: 11 }, inactiveColor: '#3a4a57', pageTextStyle: { color: TEXT_MUTED }
} as const;

/** A `●` in the series' colour, the only place a tooltip uses it. */
export function dot(color: string): string {
  return `<span style="display:inline-block;width:9px;height:9px;border-radius:2px;margin-right:6px;background:${color}"></span>`;
}

/** One colour per measure, the same in every chart that isn't split by person or repository. */
export const COMMITS = PALETTE[6];
export const VIEWS = PALETTE[0];
export const CLONES = PALETTE[4];
export const HOURS = PALETTE[2];
export const ADDED = PALETTE[5];
export const REMOVED = PALETTE[7];
/** Repositories past the eight that get a colour of their own. */
export const OTHER = '#5f7480';

/** "04:00" for both 4 and 28. */
export function clock(hour: number): string {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
