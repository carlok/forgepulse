export interface DayValue {
  day: string;
}

/** Sorted, deduplicated union of every `day` across one or more independently-fetched series. */
export function unionDays(...series: DayValue[][]): string[] {
  return [...new Set(series.flat().map((point) => point.day))].sort();
}

/** Reads `key` for each day in `days`, zero-filling days missing from `points`. */
export function seriesValues<T extends DayValue>(days: string[], points: T[], key: keyof T): number[] {
  return days.map((day) => {
    const value = points.find((point) => point.day === day)?.[key];
    return typeof value === 'number' ? value : 0;
  });
}

export interface NamedSeries {
  name: string;
  values: number[];
}

export function csvField(value: string): string {
  return /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export function downloadFile(href: string, filename: string): void {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  link.click();
}

export function downloadCsv(csv: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  downloadFile(url, filename);
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

/**
 * One row per day, one column per series the chart legend currently shows. `selected` is
 * echarts' legend map (a missing name counts as shown); if every series is hidden, all of them
 * are exported rather than a date-only file.
 */
export function chartCsv(days: string[], series: NamedSeries[], selected: Record<string, boolean> = {}): string {
  const shown = series.filter((entry) => selected[entry.name] !== false);
  const columns = shown.length ? shown : series;
  const header = ['day', ...columns.map((entry) => csvField(entry.name))].join(',');
  const rows = days.map((day, index) => [day, ...columns.map((entry) => String(entry.values[index] ?? 0))].join(','));
  return [header, ...rows].join('\n') + '\n';
}

/** `forgepulse-<scope>-<first>_<last>.csv`, with `/` in a repository name made filename-safe. */
export function chartCsvFilename(scope: string, days: string[]): string {
  const range = days.length ? `-${days[0]}_${days[days.length - 1]}` : '';
  return `forgepulse-${scope.replace(/[^A-Za-z0-9._-]+/g, '_')}${range}.csv`;
}
