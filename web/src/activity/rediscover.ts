import type { CustomSeriesRenderItemAPI, EChartsCoreOption } from 'echarts';
import { dayKey, groupBy, sum } from '../lib/activity';
import { isRealWork, type Pair, type RepoMemory } from '../lib/rediscover';
import {
  ago, AXIS, BASE, COMMITS, dot, escape, formatDay, formatHours, LEGEND, OTHER, plural, RAMP, shortName, SURFACE, TEXT_MUTED, TOOLTIP, whole
} from './style';

const ROWS = { type: 'category', inverse: true, axisLine: { show: false }, axisTick: { show: false }, splitLine: { show: false } };
const repoAxis = (names: string[]) => ({
  ...ROWS, data: names, triggerEvent: true, axisLabel: { color: '#d7e2e9', fontSize: 11, interval: 0, width: 156, overflow: 'truncate', formatter: shortName }
});

export const lifelineHeight = (rows: number): number => 66 + rows * 24;

/** A solid line while real work went on, a dotted one for the silence since, a dot per active day. */
export function lifelineOption(memories: RepoMemory[], from: number, now: number): EChartsCoreOption {
  const days = memories.flatMap(({ commits }, row) => [...groupBy(commits.filter((commit) => commit.time >= from), (commit) => dayKey(commit.time)).values()]
    .map((own) => ({ row, time: own[0].time, commits: own.length, work: own.filter(isRealWork).length, headline: (own.find(isRealWork) ?? own[0]).headline })));
  const dots = (name: string, color: string, own: typeof days) => ({
    type: 'scatter', name, color, data: own.map((day) => ({ value: [day.time, day.row, day.commits], day })),
    symbolSize: ([, , count]: number[]) => Math.min(16, 5 + 1.6 * Math.sqrt(count)), itemStyle: { borderColor: SURFACE, borderWidth: 1 }, z: 3
  });
  return {
    ...BASE, legend: { ...LEGEND, data: ['Real work', 'Upkeep only'] },
    tooltip: {
      ...TOOLTIP,
      formatter: ({ data }: { data: { day?: (typeof days)[number] } }) => {
        if (!data.day) return '';
        const { row, time, commits, headline } = data.day;
        return `<b>${escape(shortName(memories[row].repo))}</b><br>${formatDay(time)}, ${plural(commits, 'commit')}<br><span style="color:${TEXT_MUTED}">${escape(headline)}</span>`;
      }
    },
    grid: { left: 168, right: 110, top: 34, bottom: 28 },
    xAxis: { ...AXIS, type: 'time', min: from, max: now, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: [
      repoAxis(memories.map((memory) => memory.repo)),
      { ...ROWS, position: 'right', data: memories.map((memory) => `${formatHours(memory.hours)} · ${ago(memory.lastWork.time, now).replace(' ago', '')}`), axisLabel: { ...AXIS.axisLabel, interval: 0 } }
    ],
    series: [
      {
        type: 'custom', silent: true, data: memories.map((memory, row) => [Math.max(from, memory.first), row, Math.max(from, memory.lastWork.time)]), encode: { x: [0, 2], y: 1 },
        renderItem: (_: unknown, api: CustomSeriesRenderItemAPI) => {
          const row = api.value(1);
          const [[start, y], [stop], [end]] = [api.coord([api.value(0), row]), api.coord([api.value(2), row]), api.coord([now, row])];
          return {
            type: 'group',
            children: [
              { type: 'line', shape: { x1: start, y1: y, x2: stop, y2: y }, style: { stroke: COMMITS, lineWidth: 2, opacity: 0.6 } },
              { type: 'line', shape: { x1: stop, y1: y, x2: end, y2: y }, style: { stroke: OTHER, lineWidth: 1, lineDash: [2, 5] } }
            ]
          };
        }
      },
      dots('Upkeep only', OTHER, days.filter((day) => !day.work)),
      dots('Real work', COMMITS, days.filter((day) => day.work))
    ]
  };
}

/** The longer the silence the brighter the block, so what was left behind is what you see first. */
export const SILENCE: [limit: number, label: string, color: string][] = [
  [7, 'this week', RAMP[0]], [30, 'this month', RAMP[1]], [90, '1–3 months', RAMP[2]], [180, '3–6 months', RAMP[3]], [Infinity, 'longer', RAMP[4]]
];

export function effortOption(memories: RepoMemory[]): EChartsCoreOption {
  // Smaller blocks only have room for a letter or two; their tooltip names them.
  const readable = sum(memories.map((memory) => memory.hours)) * 0.005;
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP,
      formatter: ({ dataIndex, name }: { dataIndex: number; name: string }) => {
        const memory = memories.find((item) => item.repo === name);
        return memory && dataIndex >= 0 ? `<b>${escape(shortName(name))}</b><br>about ${formatHours(memory.hours)}<br>Last real work ${formatDay(memory.lastWork.time)}, ${plural(memory.quietDays, 'day')} ago` : '';
      }
    },
    series: [{
      type: 'treemap', left: 4, right: 4, top: 4, bottom: 4, roam: false, nodeClick: false, breadcrumb: { show: false },
      itemStyle: { borderColor: SURFACE, borderWidth: 0, gapWidth: 2 },
      label: { fontSize: 11, overflow: 'truncate' },
      data: memories.map((memory) => {
        const step = SILENCE.findIndex(([limit]) => memory.quietDays <= limit);
        return {
          name: memory.repo, value: memory.hours, itemStyle: { color: SILENCE[step][2] },
          label: { show: memory.hours >= readable, color: step < 2 ? '#f4f8fb' : '#14100a', formatter: `${shortName(memory.repo)}\n${formatHours(memory.hours)}` }
        };
      })
    }]
  };
}

export const unreleasedHeight = (rows: number): number => Math.max(220, 66 + rows * 26);

export function unreleasedOption(memories: RepoMemory[], now: number): EChartsCoreOption {
  const bar = { type: 'bar', stack: 'commits', barMaxWidth: 14, itemStyle: { borderColor: SURFACE, borderWidth: 1 } };
  return {
    ...BASE, legend: LEGEND,
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: ([{ dataIndex }]: { dataIndex: number }[]) => {
        const { repo, unreleased } = memories[dataIndex];
        const { release, since, work, upkeep } = unreleased!;
        return `<b>${escape(shortName(repo))}</b><br>Since ${escape(release)}, ${formatDay(since)}<br>${dot(COMMITS)}Real work: ${work}<br>${dot(OTHER)}Upkeep: ${upkeep}`;
      }
    },
    grid: { left: 168, right: 70, top: 34, bottom: 28 },
    xAxis: { ...AXIS, type: 'value', minInterval: 1 },
    yAxis: [
      repoAxis(memories.map((memory) => memory.repo)),
      { ...ROWS, position: 'right', data: memories.map((memory) => ago(memory.unreleased!.since, now)), axisLabel: { ...AXIS.axisLabel, interval: 0 } }
    ],
    series: [
      { ...bar, name: 'Real work', color: COMMITS, data: memories.map((memory) => memory.unreleased!.work) },
      { ...bar, name: 'Upkeep', color: OTHER, data: memories.map((memory) => memory.unreleased!.upkeep) }
    ]
  };
}

/** Enough ribbons to see the clusters, few enough to follow one. */
const RIBBONS = 16;

export function togetherOption(pairs: Pair[], colors: Map<string, string>): EChartsCoreOption {
  const shown = pairs.slice(0, RIBBONS);
  const names = [...new Set(shown.flatMap(({ a, b }) => [a, b]))];
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP,
      formatter: ({ dataType, name, data }: { dataType: string; name: string; data: { source?: string; target?: string; value?: number } }) => {
        if (dataType === 'edge') return `<b>${escape(shortName(data.source!))}</b> and <b>${escape(shortName(data.target!))}</b><br>${plural(data.value!, 'shared session')}`;
        const own = shown.filter(({ a, b }) => a === name || b === name).slice(0, 6);
        return [`<b>${escape(shortName(name))}</b>`, ...own.map(({ a, b, sessions }) => `${escape(shortName(a === name ? b : a))}: ${whole(sessions)}`)].join('<br>');
      }
    },
    series: [{
      type: 'chord', radius: ['66%', '71%'], padAngle: 2, minAngle: 14,
      label: { show: true, position: 'outside', distance: 6, color: TEXT_MUTED, fontSize: 10, formatter: ({ name }: { name: string }) => shortName(name) },
      lineStyle: { color: 'gradient', opacity: 0.35 }, emphasis: { focus: 'adjacency', lineStyle: { opacity: 0.8 } },
      data: names.map((name) => ({ name, itemStyle: { color: colors.get(name) ?? OTHER } })),
      links: shown.map(({ a, b, sessions }) => ({ source: a, target: b, value: sessions }))
    }]
  };
}
