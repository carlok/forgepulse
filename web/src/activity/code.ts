/** How much code changes: lines, commit sizes and running totals. */
import type { EChartsCoreOption } from 'echarts';
import {
  box, bucketed, codeCandles, commitSizes, cumulative, DAY_OPENS, fromSymlog, groupBy, hourOfDay, isWork, metricValue, sum, symlog,
  type Bucket, type Commit
} from '../lib/activity';
import {
  ADDED, AXIS, BASE, bucketShort, bucketTitle, clock, COMMITS, compact, dot, escape, LEGEND, OTHER, plural, REMOVED, shortName,
  TEXT_MUTED, TOOLTIP, whole
} from './style';

/** 10, 100, 1K… on an axis of `symlog` values. */
export const logLabel = (value: number): string => (Number.isInteger(value) ? compact(Math.sign(value) * (value ? 10 ** Math.abs(value) : 0)) : '');
const signed = (value: number): string => `${value > 0 ? '+' : ''}${whole(value)}`;

export function linesOption(commits: Commit[], buckets: number[], bucket: Bucket): EChartsCoreOption {
  const added = bucketed(commits, buckets, bucket, (commit) => commit.time, (commit) => commit.added);
  const removed = bucketed(commits, buckets, bucket, (commit) => commit.time, (commit) => commit.removed);
  const bars = { type: 'bar', stack: 'lines', barMaxWidth: 26 };
  return {
    ...BASE, legend: LEGEND,
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: ([{ dataIndex: at }]: { dataIndex: number }[]) => `<b>${bucketTitle(buckets[at], bucket)}</b><br>${dot(ADDED)}Added: ${whole(added[at])}<br>${dot(REMOVED)}Removed: ${whole(removed[at])}<br>Net: ${signed(added[at] - removed[at])}`
    },
    grid: { left: 52, right: 16, top: 40, bottom: 28 },
    xAxis: { ...AXIS, type: 'category', data: buckets.map((start) => bucketShort(start, bucket)), splitLine: { show: false }, axisLine: { ...AXIS.axisLine, onZero: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: {
      ...AXIS, type: 'value', interval: 1, max: Math.ceil(symlog(Math.max(0, ...added))), min: -Math.ceil(symlog(Math.max(0, ...removed))),
      axisLabel: { ...AXIS.axisLabel, formatter: (value: number) => logLabel(Math.abs(value)) }
    },
    series: [
      { ...bars, name: 'Added', color: ADDED, itemStyle: { borderRadius: [3, 3, 0, 0] }, data: added.map(symlog) },
      { ...bars, name: 'Removed', color: REMOVED, itemStyle: { borderRadius: [0, 0, 3, 3] }, data: removed.map((value) => -symlog(value)) }
    ]
  };
}

export type Spread = 'size' | 'hour';
export const SPREADS: [Spread, string][] = [['size', 'Lines per commit'], ['hour', 'Time of day']];
/** Fewer commits than this say little about a distribution. */
const ENOUGH = 5;

function spreadValues(commits: Commit[], spread: Spread): number[] {
  return spread === 'size' ? commitSizes(commits).map(symlog) : commits.filter(isWork).map((commit) => hourOfDay(commit.time));
}

export interface SpreadRow { name: string; values: number[]; }

export function spreadRows(groups: [string, Commit[]][], spread: Spread): SpreadRow[] {
  return groups.map(([name, commits]) => ({ name, values: spreadValues(commits, spread) })).filter(({ values }) => values.length >= ENOUGH);
}

export const spreadHeight = (rows: number): number => 70 + rows * 24;

/** A box holds the middle half of the commits, its whiskers the middle 90%. */
export function spreadOption(rows: SpreadRow[], spread: Spread, horizontal: boolean): EChartsCoreOption {
  const boxes = rows.map((row) => box(row.values));
  const read = spread === 'size' ? (value: number) => whole(fromSymlog(value)) : clock;
  const measure = {
    ...AXIS, type: 'value', ...(spread === 'size' ? { interval: 1, min: 0 } : { min: DAY_OPENS, max: DAY_OPENS + 24, interval: 4 }),
    axisLabel: { ...AXIS.axisLabel, formatter: spread === 'size' ? logLabel : clock }
  };
  const names = {
    ...AXIS, type: 'category', data: rows.map((row) => row.name), splitLine: { show: false }, triggerEvent: horizontal,
    ...(horizontal
      ? { inverse: true, axisLine: { show: false }, axisLabel: { ...AXIS.axisLabel, color: '#d7e2e9', interval: 0, width: 156, overflow: 'truncate', formatter: shortName } }
      : { axisLabel: { ...AXIS.axisLabel, hideOverlap: true } })
  };
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP,
      formatter: ({ dataIndex }: { dataIndex: number }) => {
        const [low, lower, median, upper, high] = boxes[dataIndex].map(read);
        const unit = spread === 'size' ? ' lines' : '';
        return `<b>${escape(horizontal ? shortName(rows[dataIndex].name) : rows[dataIndex].name)}</b><br>Median ${median}${unit}<br>Middle half ${lower}–${upper}${unit}<br>5–95% ${low}–${high}${unit}<br>${plural(rows[dataIndex].values.length, 'commit')}`;
      }
    },
    grid: horizontal ? { left: 168, right: 24, top: 16, bottom: 30 } : { left: 56, right: 18, top: 20, bottom: 28 },
    xAxis: horizontal ? measure : names,
    yAxis: horizontal ? names : measure,
    series: [{ type: 'boxplot', data: boxes, boxWidth: [6, 14], itemStyle: { color: 'rgba(152, 135, 239, .35)', borderColor: COMMITS, borderWidth: 1.5 } }]
  };
}

/** Line charts name the coloured repositories in the legend; the rest stay grey, named on hover. */
export function repoLines(names: string[], colors: Map<string, string>, data: (name: string) => (number | null)[]) {
  return names.map((name) => ({
    type: 'line', name: shortName(name), showSymbol: false, color: colors.get(name) ?? OTHER, z: colors.has(name) ? 3 : 2, triggerLineEvent: true,
    lineStyle: { width: colors.has(name) ? 2 : 1, opacity: colors.has(name) ? 1 : 0.85 }, emphasis: { focus: 'series', lineStyle: { width: 3, opacity: 1 } }, data: data(name)
  }));
}

export function repoLegend(names: string[], colors: Map<string, string>) {
  return { ...LEGEND, data: names.filter((name) => colors.has(name)).map(shortName) };
}

/** Highest first, so a tooltip over fifteen lines stays readable. */
export function rankedTooltip(title: (index: number) => string, read: (value: number) => string) {
  return (points: { dataIndex: number; seriesName: string; color: string; value: number | [number, number] }[]) => {
    const rows = points.map((point) => ({ ...point, at: Array.isArray(point.value) ? point.value[1] : point.value })).filter((point) => point.at !== null && point.at !== undefined)
      .sort((a, b) => b.at - a.at);
    const shown = rows.slice(0, 10).map((point) => `${dot(point.color)}${escape(point.seriesName)}: ${read(point.at)}`);
    return [`<b>${title(points[0].dataIndex)}</b>`, ...shown, ...(rows.length > 10 ? [`and ${rows.length - 10} more`] : [])].join('<br>');
  };
}

export function netLinesOption(names: string[], allCommits: Commit[], colors: Map<string, string>, buckets: number[], bucket: Bucket): EChartsCoreOption {
  const groups = groupBy(allCommits, (commit) => commit.repo);
  const lines = (name: string) => {
    const own = groups.get(name) ?? [];
    const before = sum(own.filter((commit) => commit.time < buckets[0]).map((commit) => metricValue(commit, 'net')));
    const totals = cumulative(bucketed(own, buckets, bucket, (commit) => commit.time, (commit) => metricValue(commit, 'net')), before);
    return totals.map((total, index) => (own.length && own[0].time >= (buckets[index + 1] ?? Infinity) ? null : symlog(total)));
  };
  return {
    ...BASE, legend: repoLegend(names, colors),
    tooltip: { ...TOOLTIP, trigger: 'axis', formatter: rankedTooltip((index) => bucketTitle(buckets[index], bucket), (value) => whole(fromSymlog(value))) },
    grid: { left: 52, right: 16, top: 40, bottom: 28 },
    xAxis: { ...AXIS, type: 'category', boundaryGap: false, data: buckets.map((start) => bucketShort(start, bucket)), splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: { ...AXIS, type: 'value', interval: 1, axisLabel: { ...AXIS.axisLabel, formatter: logLabel } },
    series: repoLines(names, colors, lines)
  };
}

export function codeSizeOption(allCommits: Commit[], buckets: number[], bucket: Bucket): EChartsCoreOption {
  const candles = codeCandles(allCommits, buckets, bucket);
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: ([{ dataIndex: at }]: { dataIndex: number }[]) => {
        const { open, close, low, high } = candles[at];
        return `<b>${bucketTitle(buckets[at], bucket)}</b><br>Open ${whole(open)}<br>Close ${whole(close)} (${signed(close - open)})<br>Low ${whole(low)}<br>High ${whole(high)} lines`;
      }
    },
    grid: { left: 56, right: 16, top: 20, bottom: 28 },
    xAxis: { ...AXIS, type: 'category', data: buckets.map((start) => bucketShort(start, bucket)), splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: { ...AXIS, type: 'value', scale: true, axisLabel: { ...AXIS.axisLabel, formatter: compact } },
    series: [{
      type: 'candlestick', barMaxWidth: 18, itemStyle: { color: ADDED, borderColor: ADDED, color0: REMOVED, borderColor0: REMOVED, borderColorDoji: TEXT_MUTED },
      data: candles.map(({ open, close, low, high }) => [open, close, low, high])
    }]
  };
}
