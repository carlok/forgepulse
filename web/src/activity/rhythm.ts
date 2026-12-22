/** When work happens: density over time, and over the day and week. */
import type { CustomSeriesRenderItemAPI, EChartsCoreOption } from 'echarts';
import {
  bucketed, dayKey, dayStart, DAY, DAY_OPENS, density, groupBy, hourOfDay, hourRate, weekdayCounts, isWork, metricValue, quantileSteps, sessionLengths, sum, symlog,
  weekHours, workWeekday, type Bucket, type Commit, type Repo, type Who, type WorkSlice
} from '../lib/activity';
import { WHO } from '../lib/activityView';
import {
  AXIS, BASE, bucketShort, bucketTitle, CLONES, clock, COMMITS, compact, dot, escape, formatDay, formatHours, formatTime, GROUPS, HOURS,
  LEGEND, minus, PALETTE, plural, RAMP, shortName, SURFACE, TEXT_MUTED, TOOLTIP, VIEWS, WEEKDAYS, whole
} from './style';

/** Wide enough to turn single commits into a shape, narrow enough to keep a busy week visible. */
export function bandwidth(from: number, now: number): number {
  return Math.min(21 * DAY, Math.max(DAY, (now - from) / 60));
}

const POINTS = 300;
const RIDGE_ROW = 34;
export const ridgeHeight = (rows: number): number => 60 + rows * RIDGE_ROW + 30;

/** One curve per repository, each scaled to its own peak, so shapes compare and not sizes. */
export function ridgeOption(names: string[], commits: Commit[], from: number, now: number): EChartsCoreOption {
  const groups = groupBy(commits, (commit) => commit.repo);
  const rows = names.map((name) => {
    const own = groups.get(name) ?? [];
    const curve = density(own.map((commit) => commit.time), from, now, POINTS, bandwidth(from, now));
    const peak = curve.reduce((best, point) => (point[1] > best[1] ? point : best), curve[0]);
    return { name, count: own.length, curve, peak };
  });
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP,
      formatter: ({ dataIndex }: { dataIndex: number }) => {
        const { name, count, peak } = rows[dataIndex];
        return `<b>${escape(shortName(name))}</b><br>${plural(count, 'commit')}<br>Peak around ${formatDay(peak[0])}, ${peak[1].toFixed(1)} a week`;
      }
    },
    grid: { left: 168, right: 84, top: 50, bottom: 30 },
    xAxis: { ...AXIS, type: 'time', min: from, max: now, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: [
      {
        type: 'category', inverse: true, data: names, triggerEvent: true, axisLine: { show: false }, axisTick: { show: false },
        splitLine: { show: false }, axisLabel: { color: '#d7e2e9', fontSize: 11, interval: 0, width: 156, overflow: 'truncate', formatter: shortName, verticalAlign: 'bottom', margin: 10 }
      },
      {
        type: 'category', inverse: true, position: 'right', data: rows.map((row) => `${row.peak[1] < 10 ? row.peak[1].toFixed(1) : whole(row.peak[1])}/wk`), axisLine: { show: false }, axisTick: { show: false },
        splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, interval: 0, verticalAlign: 'bottom' }
      }
    ],
    series: [{
      type: 'custom', data: rows.map((_, index) => [from, index]), encode: { x: 0, y: 1 }, clip: false,
      renderItem: ({ dataIndex }: { dataIndex: number }, api: CustomSeriesRenderItemAPI) => {
        const { curve, peak } = rows[dataIndex];
        const band = (api.size!([0, 1]) as number[])[1];
        const base = api.coord([from, dataIndex])[1] + band / 2 - 4;
        const points = curve.map(([time, value]) => [api.coord([time, dataIndex])[0], base - (value / (peak[1] || 1)) * band * 1.7]);
        return {
          type: 'polygon',
          shape: { points: [[points[0][0], base], ...points, [points[points.length - 1][0], base]] },
          style: { fill: COMMITS, fillOpacity: 0.45, stroke: COMMITS, lineWidth: 1.5 },
          emphasis: { style: { fillOpacity: 0.8 } }
        };
      }
    }]
  };
}

export function densityOption(commits: Commit[], from: number, now: number): EChartsCoreOption {
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP, trigger: 'axis',
      formatter: ([{ data }]: { data: [number, number] }[]) => `<b>${formatDay(data[0])}</b><br>${data[1].toFixed(1)} commits a week`
    },
    grid: { left: 52, right: 16, top: 34, bottom: 28 },
    xAxis: { ...AXIS, type: 'time', min: from, max: now, splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: { ...AXIS, type: 'value', name: 'commits a week', nameTextStyle: { ...AXIS.nameTextStyle, align: 'left' } },
    series: [{
      type: 'line', showSymbol: false, color: COMMITS, lineStyle: { width: 2 }, areaStyle: { opacity: 0.35 },
      data: density(commits.map((commit) => commit.time), from, now, POINTS, bandwidth(from, now))
    }]
  };
}

/** Three panels over one time axis: the measures differ too much in scale to share a y axis. */
export function attentionOption(commits: Commit[], repos: Repo[], buckets: number[], bucket: Bucket): EChartsCoreOption {
  const traffic = repos.flatMap((repo) => repo.traffic.map((day) => ({ time: dayStart(day.day), views: day.views, clones: day.clones })));
  const panels = [
    { name: 'Commits', color: COMMITS, data: bucketed(commits, buckets, bucket, (commit) => commit.time, () => 1) },
    { name: 'Views', color: VIEWS, data: bucketed(traffic, buckets, bucket, (day) => day.time, (day) => day.views) },
    { name: 'Clones', color: CLONES, data: bucketed(traffic, buckets, bucket, (day) => day.time, (day) => day.clones) }
  ];
  return {
    ...BASE,
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: (points: { dataIndex: number }[]) => {
        const at = points[0].dataIndex;
        return [`<b>${bucketTitle(buckets[at], bucket)}</b>`, ...panels.map((panel) => `${dot(panel.color)}${panel.name}: ${whole(panel.data[at])}`)].join('<br>');
      }
    },
    grid: panels.map((_, index) => ({ left: 52, right: 16, top: 26 + index * 108, height: 74 })),
    xAxis: panels.map((_, index) => ({
      ...AXIS, type: 'category', gridIndex: index, splitLine: { show: false }, data: buckets.map((start) => bucketShort(start, bucket)),
      axisLabel: { ...AXIS.axisLabel, hideOverlap: true, show: index === panels.length - 1 }
    })),
    yAxis: panels.map((panel, index) => ({
      ...AXIS, type: 'value', gridIndex: index, name: panel.name, nameTextStyle: { ...AXIS.nameTextStyle, align: 'left' }, splitNumber: 2, minInterval: 1,
      axisLabel: { ...AXIS.axisLabel, formatter: compact }
    })),
    series: panels.map((panel, index) => ({ type: 'bar', xAxisIndex: index, yAxisIndex: index, name: panel.name, color: panel.color, barMaxWidth: 22, itemStyle: { borderRadius: [3, 3, 0, 0] }, data: panel.data }))
  };
}

/** A curve through fewer commits is all spike. */
const ENOUGH = 5;

export function hasDayCurve(commits: Commit[]): boolean {
  return dayCurveGroups(commits, 0, 0).length > 0;
}

function dayCurveGroups(commits: Commit[], from: number, now: number) {
  const work = commits.filter(isWork);
  const days = weekdayCounts(from, now);
  const weekdays = sum(days.slice(0, 5));
  const weekends = days[5] + days[6];
  return [
    { name: 'Weekdays', color: PALETTE[6], type: 'solid', days: weekdays, kind: 'weekday', own: work.filter((commit) => workWeekday(commit.time) < 5) },
    { name: 'Weekends', color: PALETTE[4], type: 'solid', days: weekends, kind: 'weekend day', own: work.filter((commit) => workWeekday(commit.time) >= 5) },
    { name: 'Bots', color: GROUPS.bot.color, type: 'dashed', days: weekdays + weekends, kind: 'day', own: commits.filter((commit) => !isWork(commit)) }
  ].filter(({ own }) => own.length >= ENOUGH);
}

/** Commits an hour on an average day of each kind, so a curve's area is its commits a day. */
export function dayCurveOption(commits: Commit[], from: number, now: number): EChartsCoreOption {
  const curves = dayCurveGroups(commits, from, now);
  return {
    ...BASE, legend: LEGEND,
    tooltip: {
      ...TOOLTIP, trigger: 'axis',
      formatter: (points: { data: [number, number]; seriesName: string; color: string }[]) => [
        `<b>${clock(points[0].data[0])}</b>`,
        ...points.map((point) => {
          const { own, days, kind } = curves.find((curve) => curve.name === point.seriesName)!;
          return `${dot(point.color)}${point.seriesName}: ${point.data[1].toFixed(2)} an hour<br><span style="color:${TEXT_MUTED}">${(own.length / days).toFixed(1)} a ${kind}: ${plural(own.length, 'commit')} over ${plural(days, kind)}</span>`;
        })
      ].join('<br>')
    },
    grid: { left: 46, right: 18, top: 40, bottom: 28 },
    xAxis: { ...AXIS, type: 'value', min: DAY_OPENS, max: DAY_OPENS + 24, interval: 4, axisLabel: { ...AXIS.axisLabel, formatter: clock }, splitLine: { show: false } },
    yAxis: { ...AXIS, type: 'value' },
    series: curves.map(({ name, color, type, own, days }) => ({
      type: 'line', name, color, showSymbol: false, lineStyle: { width: 2, type }, areaStyle: { opacity: type === 'solid' ? 0.15 : 0 },
      data: hourRate(own.map((commit) => commit.time), days)
    }))
  };
}

/** The commits behind each series of the constellation, in drawing order. */
export function starGroups(commits: Commit[]): [Who, Commit[]][] {
  const groups = groupBy(commits, (commit) => commit.who);
  return WHO.filter((who) => groups.has(who)).map((who) => [who, groups.get(who)!]);
}

/** Every commit as a star: when in the year across, when in the day down, brighter where they pile up. */
export function constellationOption(commits: Commit[], from: number, now: number): EChartsCoreOption {
  const stars = starGroups(commits);
  return {
    ...BASE, legend: LEGEND,
    tooltip: {
      ...TOOLTIP,
      formatter: ({ seriesIndex, dataIndex, color }: { seriesIndex: number; dataIndex: number; color: string }) => {
        const commit = stars[seriesIndex][1][dataIndex];
        return `<b>${escape(shortName(commit.repo))}</b><br>${formatDay(commit.time)}, ${formatTime(commit.time)}<br>${dot(color)}${GROUPS[commit.who].name}, +${whole(commit.added)} ${minus(commit.removed)}<br><span style="color:${TEXT_MUTED}">${escape(commit.headline)}</span>`;
      }
    },
    grid: { left: 52, right: 16, top: 40, bottom: 28 },
    xAxis: { ...AXIS, type: 'time', min: from, max: now, splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: { ...AXIS, type: 'value', inverse: true, min: DAY_OPENS, max: DAY_OPENS + 24, interval: 4, axisLabel: { ...AXIS.axisLabel, formatter: clock } },
    series: stars.map(([who, own]) => ({
      type: 'scatter', name: GROUPS[who].name, color: GROUPS[who].color, itemStyle: { opacity: 0.55 }, emphasis: { itemStyle: { opacity: 1, borderColor: '#f4f8fb', borderWidth: 1 } },
      data: own.map((commit) => [commit.time, hourOfDay(commit.time), metricValue(commit, 'churn')]),
      symbolSize: ([, , lines]: number[]) => 3 + 2 * symlog(lines)
    }))
  };
}

/** One piece per quantile step of the positive values. */
function heatPieces(values: number[]) {
  const limits = quantileSteps(values);
  return limits.map((limit, step) => {
    const above = step ? limits[step - 1] : 0;
    return { gt: above, lte: limit, color: RAMP[Math.round(((step + 1) / limits.length) * RAMP.length) - 1], label: above + 1 === limit ? `${limit}` : `${above + 1}–${limit}` };
  });
}

const heatMap = (values: number[]) => ({
  type: 'piecewise', orient: 'horizontal', top: 0, left: 8, itemWidth: 12, itemHeight: 12, itemGap: 12, selectedMode: false,
  textStyle: { color: TEXT_MUTED, fontSize: 11 }, pieces: heatPieces(values)
});

export function weekHoursOption(commits: Commit[]): EChartsCoreOption {
  const grid = weekHours(commits.filter(isWork).map((commit) => commit.time));
  const hours = Array.from({ length: 24 }, (_, index) => (index + DAY_OPENS) % 24);
  const cells = grid.flatMap((day, y) => hours.flatMap((hour, x) => (day[hour] ? [[x, y, day[hour]]] : [])));
  return {
    ...BASE,
    tooltip: { ...TOOLTIP, formatter: ({ data: [x, y, count] }: { data: number[] }) => `<b>${WEEKDAYS[y]}${hours[x] < DAY_OPENS ? ' night,' : ''} ${clock(hours[x])}–${clock(hours[x] + 1)}</b><br>${plural(count, 'commit')}` },
    visualMap: { ...heatMap(cells.map(([, , count]) => count)), dimension: 2 },
    grid: { left: 46, right: 18, top: 36, bottom: 28 },
    xAxis: { ...AXIS, type: 'category', data: hours.map((hour) => String(hour).padStart(2, '0')), splitLine: { show: false } },
    yAxis: { ...AXIS, type: 'category', inverse: true, data: WEEKDAYS, splitLine: { show: false } },
    series: [{ type: 'heatmap', data: cells, itemStyle: { borderColor: SURFACE, borderWidth: 2, borderRadius: 3 } }]
  };
}

const CALENDAR_ROW = 130;

/** A year at most per calendar, so "All" stacks one per year. */
function calendarSpans(from: number, now: number): [string, string][] {
  if (now - from <= 371 * DAY) return [[dayKey(from), dayKey(now)]];
  const [first, last] = [new Date(from).getFullYear(), new Date(now).getFullYear()];
  return Array.from({ length: last - first + 1 }, (_, index): [string, string] => [
    index ? `${first + index}-01-01` : dayKey(from), first + index === last ? dayKey(now) : `${first + index}-12-31`
  ]);
}

export const calendarHeight = (from: number, now: number): number => 36 + calendarSpans(from, now).length * CALENDAR_ROW;

export function calendarOption(commits: Commit[], from: number, now: number): EChartsCoreOption {
  const spans = calendarSpans(from, now);
  const days = [...groupBy(commits.filter(isWork), (commit) => dayKey(commit.time))].map(([day, own]) => ({ day, count: own.length }));
  return {
    ...BASE,
    tooltip: { ...TOOLTIP, formatter: ({ data: [day, count] }: { data: [string, number] }) => `<b>${formatDay(dayStart(day))}</b><br>${plural(count, 'commit')}` },
    visualMap: { ...heatMap(days.map(({ count }) => count)), dimension: 1 },
    calendar: spans.map(([first, last], index) => {
      const weeks = Math.ceil((dayStart(last) - dayStart(first)) / (7 * DAY)) + 1;
      return {
        top: 56 + index * CALENDAR_ROW, left: spans.length > 1 ? 92 : 46, ...(weeks < 30 ? { width: weeks * 22 } : { right: 18 }), cellSize: ['auto', 14], range: [first, last],
        itemStyle: { color: '#161e27', borderColor: SURFACE, borderWidth: 2 }, splitLine: { show: false },
        dayLabel: { firstDay: 1, nameMap: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], color: TEXT_MUTED, fontSize: 10 },
        monthLabel: { color: TEXT_MUTED, fontSize: 11 }, yearLabel: { show: spans.length > 1, position: 'left', margin: 40, color: '#d7e2e9', fontSize: 12, formatter: '{start}' }
      };
    }),
    series: spans.map(([first, last], index) => ({
      type: 'heatmap', coordinateSystem: 'calendar', calendarIndex: index, itemStyle: { borderColor: SURFACE, borderWidth: 2, borderRadius: 3 },
      data: days.filter(({ day }) => day >= first && day <= last).map(({ day, count }) => [day, count])
    }))
  };
}

export function hoursOption(slices: WorkSlice[], buckets: number[], bucket: Bucket): EChartsCoreOption {
  const data = bucketed(slices, buckets, bucket, (slice) => slice.time, (slice) => slice.hours);
  const average = sum(data) / (data.length || 1);
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: ([{ dataIndex }]: { dataIndex: number }[]) => `<b>${bucketTitle(buckets[dataIndex], bucket)}</b><br>about ${formatHours(data[dataIndex])}`
    },
    grid: { left: 46, right: 60, top: 20, bottom: 28 },
    xAxis: { ...AXIS, type: 'category', data: buckets.map((start) => bucketShort(start, bucket)), splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: { ...AXIS, type: 'value', axisLabel: { ...AXIS.axisLabel, formatter: '{value} h' } },
    series: [{
      type: 'bar', color: HOURS, barMaxWidth: 26, itemStyle: { borderRadius: [3, 3, 0, 0] }, data,
      markLine: { silent: true, symbol: 'none', lineStyle: { color: TEXT_MUTED, type: 'dashed' }, label: { color: TEXT_MUTED, fontSize: 11, formatter: `avg ${formatHours(average)}` }, data: [{ yAxis: average }] }
    }]
  };
}

const LENGTHS: [number, string][] = [[0.5, 'one commit'], [1, 'under 1 h'], [2, '1–2 h'], [3, '2–3 h'], [4, '3–4 h'], [6, '4–6 h'], [8, '6–8 h'], [Infinity, '8 h +']];

export function sessionOption(slices: WorkSlice[]): EChartsCoreOption {
  const lengths = sessionLengths(slices);
  const counts = LENGTHS.map(() => 0);
  // Half an hour exactly is the flat allowance of a session with a single commit.
  for (const hours of lengths) counts[hours <= 0.5 ? 0 : Math.max(1, LENGTHS.findIndex(([limit]) => hours < limit))] += 1;
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: ([{ dataIndex }]: { dataIndex: number }[]) => `<b>${LENGTHS[dataIndex][1]}</b><br>${plural(counts[dataIndex], 'session')}, ${whole((counts[dataIndex] / lengths.length) * 100)}%`
    },
    grid: { left: 46, right: 18, top: 20, bottom: 28 },
    xAxis: { ...AXIS, type: 'category', data: LENGTHS.map(([, name]) => name), splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, interval: 0, fontSize: 10 } },
    yAxis: { ...AXIS, type: 'value', minInterval: 1 },
    series: [{ type: 'bar', color: HOURS, barMaxWidth: 40, itemStyle: { borderRadius: [3, 3, 0, 0] }, data: counts }]
  };
}
