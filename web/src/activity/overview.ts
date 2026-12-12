import type { EChartsCoreOption } from 'echarts';
import {
  bucketed, bucketStart, dayStart, groupBy, metricValue, quantileSteps, sum,
  type Bucket, type Commit, type MatrixRow, type MatrixSort, type Metric, type Repo
} from '../lib/activity';
import { WHO } from '../lib/activityView';
import {
  ago, AXIS, BASE, bucketShort, bucketTitle, compact, dot, escape, formatDay, GROUPS, LEGEND, metricUnit, plural,
  RAMP, RAMP_NEGATIVE, shortName, SURFACE, TEXT_MUTED, TOOLTIP, whole
} from './style';

/** Spreads `count` steps over a ramp so that the top step always gets its strongest colour. */
function rampColors(ramp: string[], count: number): string[] {
  return Array.from({ length: count }, (_, step) => ramp[Math.round(((step + 1) / count) * ramp.length) - 1]);
}

function steps(values: number[], ramp: string[], sign: 1 | -1) {
  const limits = quantileSteps(values.map((value) => value * sign));
  const colors = rampColors(ramp, limits.length);
  return limits.map((limit, step) => {
    const above = step ? limits[step - 1] : 0;
    const ends = above + 1 === limit ? [compact(limit)] : [compact(above + 1), compact(limit)];
    const label = sign > 0 ? ends.join('–') : ends.map((end) => `−${end}`).join(' to ');
    return sign > 0 ? { gt: above, lte: limit, color: colors[step], label } : { lt: -above, gte: -limit, color: colors[step], label };
  });
}

function rowNote(row: MatrixRow, sort: MatrixSort, now: number): string {
  switch (sort) {
    case 'last': return ago(row.last, now);
    case 'total': return compact(row.total);
    case 'recent': return `${row.recent} in 30 d`;
    case 'idle': return `${whole(row.idleDays)} d`;
  }
}

const MATRIX_ROW = 18;
const MATRIX_TOP = 62;
export const matrixHeight = (rows: number): number => MATRIX_TOP + rows * MATRIX_ROW + 8;

export function matrixOption(rows: MatrixRow[], buckets: number[], bucket: Bucket, metric: Metric, sort: MatrixSort, now: number): EChartsCoreOption {
  const cells = rows.flatMap((row, y) => row.cells.flatMap((cell, x) => (cell.commits ? [[x, y, cell.value]] : [])));
  const values = cells.map(([, , value]) => value);
  const category = { type: 'category', inverse: true, splitLine: { show: false }, axisLine: { show: false }, axisTick: { show: false } };
  return {
    ...BASE,
    tooltip: {
      ...TOOLTIP,
      formatter: ({ data: [x, y] }: { data: number[] }) => {
        const { repo, cells: own } = rows[y];
        const { value, commits, days } = own[x];
        const dates = [...days].map(([day, count]) => `${formatDay(dayStart(day))}: ${count}`);
        const listed = dates.length > 12 ? [...dates.slice(0, 12), `and ${dates.length - 12} more days`] : dates;
        return `<b>${escape(shortName(repo))}</b><br>${bucketTitle(buckets[x], bucket)}<br>${plural(commits, 'commit')}`
          + `${metric === 'commits' ? '' : `, ${whole(value)} ${metricUnit(metric)}`}<br><span style="color:${TEXT_MUTED}">${listed.join('<br>')}</span>`;
      }
    },
    grid: { left: 168, right: 84, top: MATRIX_TOP, bottom: 8 },
    xAxis: {
      ...AXIS, type: 'category', position: 'top', data: buckets.map((start) => bucketShort(start, bucket)),
      splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true }
    },
    yAxis: [
      {
        ...category, data: rows.map((row) => row.repo), triggerEvent: true,
        axisLabel: { ...AXIS.axisLabel, color: '#d7e2e9', interval: 0, width: 156, overflow: 'truncate', formatter: shortName }
      },
      {
        ...category, position: 'right', data: rows.map((row) => rowNote(row, sort, now)),
        axisLabel: { ...AXIS.axisLabel, interval: 0 }
      }
    ],
    visualMap: {
      type: 'piecewise', dimension: 2, orient: 'horizontal', top: 0, left: 8, itemWidth: 12, itemHeight: 12, itemGap: 12,
      textStyle: { color: TEXT_MUTED, fontSize: 11 }, selectedMode: false,
      pieces: [
        ...steps(values, RAMP_NEGATIVE, -1).reverse(),
        // Merges and empty commits are activity without lines.
        ...(values.includes(0) ? [{ value: 0, color: '#3a4a57', label: '0' }] : []),
        ...steps(values, RAMP, 1)
      ]
    },
    series: [{ type: 'heatmap', data: cells, itemStyle: { borderColor: SURFACE, borderWidth: 2, borderRadius: 3 }, emphasis: { itemStyle: { borderColor: '#d7e2e9', borderWidth: 1 } } }]
  };
}

/** Commits (or lines) per bucket, stacked by who made them; releases are marked when one repository is shown. */
export function activityOption(commits: Commit[], buckets: number[], bucket: Bucket, metric: Metric, repo?: Repo): EChartsCoreOption {
  const groups = groupBy(commits, (commit) => commit.who);
  const releases = groupBy(
    (repo?.releases ?? []).map((release) => ({ name: release.name, at: buckets.indexOf(bucketStart(dayStart(release.day), bucket)) })).filter(({ at }) => at >= 0),
    ({ at }) => at
  );
  const series = WHO.filter((who) => groups.has(who)).map((who, index) => ({
    type: 'bar', stack: 'who', name: GROUPS[who].name, color: GROUPS[who].color, barMaxWidth: 26, barCategoryGap: '20%',
    itemStyle: { borderColor: SURFACE, borderWidth: 1 },
    data: bucketed(groups.get(who)!, buckets, bucket, (commit) => commit.time, (commit) => metricValue(commit, metric)),
    ...(index === 0 && releases.size ? {
      markLine: {
        symbol: ['none', 'triangle'], symbolSize: 7, silent: true, label: { show: false },
        lineStyle: { color: TEXT_MUTED, type: 'dashed', width: 1 }, data: [...releases.keys()].map((at) => ({ xAxis: at }))
      }
    } : {})
  }));
  return {
    ...BASE, legend: LEGEND,
    tooltip: {
      ...TOOLTIP, trigger: 'axis', axisPointer: { type: 'shadow' },
      formatter: (points: { dataIndex: number; seriesName: string; color: string; value: number }[]) => {
        const at = points[0].dataIndex;
        const lines = points.filter((point) => point.value).map((point) => `${dot(point.color)}${point.seriesName}: ${whole(point.value)}`);
        const names = (releases.get(at) ?? []).map(({ name }) => escape(name));
        return [
          `<b>${bucketTitle(buckets[at], bucket)}</b>`, `${whole(sum(points.map((point) => point.value)))} ${metricUnit(metric)}`, ...lines,
          ...(names.length ? [`Released: ${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''}`] : [])
        ].join('<br>');
      }
    },
    grid: { left: 52, right: 16, top: 40, bottom: 28 },
    xAxis: { ...AXIS, type: 'category', data: buckets.map((start) => bucketShort(start, bucket)), splitLine: { show: false }, axisLabel: { ...AXIS.axisLabel, hideOverlap: true } },
    yAxis: { ...AXIS, type: 'value', minInterval: 1, axisLabel: { ...AXIS.axisLabel, formatter: compact } },
    series
  };
}
