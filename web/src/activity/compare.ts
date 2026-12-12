/** Repositories, and people and tools, next to each other. */
import type { EChartsCoreOption } from 'echarts';
import {
  bucketed, bucketsBetween, fromSymlog, groupBy, growthByAge, sum, symlog, type Bucket, type Commit, type Metric, type RepoStats, type WorkSlice
} from '../lib/activity';
import { logLabel, rankedTooltip, repoLegend, repoLines } from './code';
import {
  AXIS, BASE, bucketShort, bucketTitle, COMMITS, compact, dot, escape, formatHours, GROUPS, LEGEND, OTHER, PALETTE, plural, shortName, SURFACE, TOOLTIP, whole
} from './style';

interface Band { name: string; color: string; values: number[]; }

/** Bars that always fill to 100%, with the real amounts in the tooltip. */
function shareOption(bands: Band[], months: number[], read: (value: number) => string): EChartsCoreOption {
  const totals = months.map((_, index) => sum(bands.map((band) => band.values[index])));
  return {
    ...BASE, legend: LEGEND,
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: ([{ dataIndex: at }]: { dataIndex: number }[]) => [
        `<b>${bucketShort(months[at], 'month')}</b>`, totals[at] ? `${read(totals[at])} in all` : 'nothing',
        ...bands.filter((band) => band.values[at]).sort((a, b) => b.values[at] - a.values[at])
          .map((band) => `${dot(band.color)}${escape(band.name)}: ${whole((band.values[at] / totals[at]) * 100)}% (${read(band.values[at])})`)
      ].join('<br>')
    },
    grid: { left: 46, right: 16, top: 40, bottom: 28 },
    xAxis: { ...AXIS, type: 'category', data: months.map((start) => bucketShort(start, 'month')), splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: { ...AXIS, type: 'value', max: 100, axisLabel: { ...AXIS.axisLabel, formatter: '{value}%' } },
    series: bands.map((band) => ({
      type: 'bar', stack: 'share', name: band.name, color: band.color, barMaxWidth: 46, itemStyle: { borderColor: SURFACE, borderWidth: 1 },
      data: band.values.map((value, index) => (totals[index] ? (value / totals[index]) * 100 : 0))
    }))
  };
}

export function timeShareOption(slices: WorkSlice[], colors: Map<string, string>, from: number, now: number): EChartsCoreOption {
  const months = bucketsBetween(from, now, 'month');
  const groups = groupBy(slices, (slice) => (colors.has(slice.repo) ? slice.repo : ''));
  const values = (own: WorkSlice[]) => bucketed(own, months, 'month', (slice) => slice.time, (slice) => slice.hours);
  const bands = [...colors].filter(([name]) => groups.has(name)).map(([name, color]): Band => ({ name: shortName(name), color, values: values(groups.get(name)!) }));
  if (groups.has('')) bands.push({ name: 'Others', color: OTHER, values: values(groups.get('')!) });
  return shareOption(bands, months, formatHours);
}

/** The same hours as a river: its width is how much you worked, its bands what on. */
export function riverOption(slices: WorkSlice[], colors: Map<string, string>, buckets: number[], bucket: Bucket): EChartsCoreOption {
  const groups = groupBy(slices, (slice) => (colors.has(slice.repo) ? slice.repo : ''));
  const bands = [...colors].filter(([name]) => groups.has(name)).map(([name, color]) => ({ key: name, name: shortName(name), color }));
  if (groups.has('')) bands.push({ key: '', name: 'Others', color: OTHER });
  const hours = new Map(bands.map(({ key, name }) => [name, bucketed(groups.get(key)!, buckets, bucket, (slice) => slice.time, (slice) => slice.hours)]));
  return {
    ...BASE, color: bands.map((band) => band.color), legend: { ...LEGEND, data: bands.map((band) => band.name) },
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'line', lineStyle: { color: '#8fa3ad' } },
      formatter: (points: { value: [number, number, string]; color: string }[]) => {
        const at = buckets.indexOf(points[0].value[0]);
        const rows = bands.map((band) => ({ ...band, hours: hours.get(band.name)![at] })).filter((band) => band.hours > 0).sort((a, b) => b.hours - a.hours);
        return [`<b>${bucketTitle(buckets[at], bucket)}</b>`, `about ${formatHours(sum(rows.map((row) => row.hours)))}`, ...rows.map((row) => `${dot(row.color)}${escape(row.name)}: ${formatHours(row.hours)}`)].join('<br>');
      }
    },
    singleAxis: { ...AXIS, type: 'time', left: 16, right: 16, top: 44, bottom: 28, splitLine: { show: true, lineStyle: { color: '#1f2a35' } }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    series: [{
      type: 'themeRiver', boundaryGap: ['4%', '4%'], label: { show: false }, itemStyle: { borderColor: SURFACE, borderWidth: 1 }, emphasis: { focus: 'self' },
      // Every band needs a value at every point, zeros included.
      data: bands.flatMap(({ name }) => buckets.map((start, index) => [start, hours.get(name)![index], name]))
    }]
  };
}

/** Fixed, so an assistant keeps its colour on every page. */
const ASSISTANT_COLORS: Record<string, string> = { Claude: PALETTE[1], Cursor: PALETTE[4], Copilot: PALETTE[6], Codex: PALETTE[5] };

export function whoOption(commits: Commit[], from: number, now: number): EChartsCoreOption {
  const months = bucketsBetween(from, now, 'month');
  const label = (commit: Commit) => {
    if (commit.who !== 'ai') return GROUPS[commit.who].name;
    return `You with ${commit.assistant! in ASSISTANT_COLORS ? commit.assistant : 'other AI'}`;
  };
  const groups = groupBy(commits, label);
  const order: [string, string][] = [
    [GROUPS.me.name, GROUPS.me.color], ...Object.entries(ASSISTANT_COLORS).map(([name, color]): [string, string] => [`You with ${name}`, color]),
    ['You with other AI', PALETTE[7]], [GROUPS.agent.name, GROUPS.agent.color], [GROUPS.bot.name, GROUPS.bot.color]
  ];
  const bands = order.filter(([name]) => groups.has(name))
    .map(([name, color]): Band => ({ name, color, values: bucketed(groups.get(name)!, months, 'month', (commit) => commit.time, () => 1) }));
  return shareOption(bands, months, (value) => plural(value, 'commit'));
}

export function ageOption(names: string[], allCommits: Commit[], colors: Map<string, string>, metric: Metric, now: number): EChartsCoreOption {
  const groups = groupBy(allCommits, (commit) => commit.repo);
  const curves = new Map(names.map((name) => [name, growthByAge(groups.get(name) ?? [], metric, now).map(symlog)]));
  const weeks = Math.max(1, ...[...curves.values()].map((curve) => curve.length));
  return {
    ...BASE, legend: repoLegend(names, colors),
    tooltip: { ...TOOLTIP, trigger: 'axis', formatter: rankedTooltip((index) => `${plural(index, 'week')} after the first commit`, (value) => whole(fromSymlog(value))) },
    grid: { left: 52, right: 16, top: 40, bottom: 44 },
    xAxis: { ...AXIS, type: 'category', boundaryGap: false, name: 'weeks since the first commit', nameLocation: 'middle', nameGap: 28, data: Array.from({ length: weeks }, (_, week) => week), splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: { ...AXIS, type: 'value', interval: 1, axisLabel: { ...AXIS.axisLabel, formatter: logLabel } },
    series: repoLines(names, colors, (name) => curves.get(name)!)
  };
}

export interface MapPoint { repo: string; activeDays: number; churn: number; commits: number; }

export function mapPoints(stats: RepoStats[]): MapPoint[] {
  return stats.map(({ repo, activeDays, added, removed, commits }) => ({ repo, activeDays, churn: added + removed, commits })).filter(({ activeDays, churn }) => activeDays && churn);
}

export function mapOption(points: MapPoint[]): EChartsCoreOption {
  const most = Math.max(1, ...points.map((point) => point.commits));
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP,
      formatter: ({ dataIndex }: { dataIndex: number }) => {
        const { repo, activeDays, churn, commits } = points[dataIndex];
        return `<b>${escape(shortName(repo))}</b><br>${plural(activeDays, 'active day')}<br>${whole(churn)} lines changed<br>${plural(commits, 'commit')}`;
      }
    },
    grid: { left: 56, right: 70, top: 34, bottom: 44 },
    xAxis: {
      ...AXIS, type: 'log', name: 'active days', nameLocation: 'middle', nameGap: 28, min: 0.8, max: 1.4 * Math.max(1, ...points.map((point) => point.activeDays)),
      // The limits only leave room for the circles; a label there would look like a measurement.
      axisLabel: { ...AXIS.axisLabel, formatter: (value: number) => (Number.isInteger(Math.log10(value)) ? whole(value) : '') }
    },
    yAxis: { ...AXIS, type: 'log', name: 'lines changed', nameTextStyle: { ...AXIS.nameTextStyle, align: 'left' }, axisLabel: { ...AXIS.axisLabel, formatter: compact } },
    series: [{
      type: 'scatter', data: points.map((point) => [point.activeDays, point.churn]),
      // Area, not diameter, stands for the number of commits.
      symbolSize: (_: number[], { dataIndex }: { dataIndex: number }) => 8 + 34 * Math.sqrt(points[dataIndex].commits / most),
      itemStyle: { color: COMMITS, opacity: 0.7, borderColor: SURFACE, borderWidth: 2 },
      label: { show: true, position: 'right', color: '#8fa3ad', fontSize: 10, formatter: ({ dataIndex }: { dataIndex: number }) => shortName(points[dataIndex].repo) },
      labelLayout: { hideOverlap: true }
    }]
  };
}
