import { describe, expect, it } from 'vitest';
import { chartCsv, chartCsvFilename, seriesValues, unionDays } from './charts';

describe('chart day merging', () => {
  it('unions and sorts days across series with different ranges', () => {
    const clones = [{ day: '2026-01-02' }, { day: '2026-01-01' }];
    const views = [{ day: '2026-01-03' }, { day: '2026-01-01' }];
    expect(unionDays(clones, views)).toEqual(['2026-01-01', '2026-01-02', '2026-01-03']);
  });

  it('returns an empty list when every series is empty', () => {
    expect(unionDays([], [])).toEqual([]);
  });

  it('zero-fills days missing from a series', () => {
    const points = [
      { day: '2026-01-01', count: 5 },
      { day: '2026-01-03', count: 9 }
    ];
    const days = ['2026-01-01', '2026-01-02', '2026-01-03'];
    expect(seriesValues(days, points, 'count')).toEqual([5, 0, 9]);
  });

  it('reads a different key per call, e.g. clone vs unique columns', () => {
    const points = [{ day: '2026-01-01', total_clones: 10, unique_cloners: 4 }];
    expect(seriesValues(['2026-01-01'], points, 'total_clones')).toEqual([10]);
    expect(seriesValues(['2026-01-01'], points, 'unique_cloners')).toEqual([4]);
  });
});

describe('chart CSV export', () => {
  const days = ['2026-01-01', '2026-01-02'];
  const series = [
    { name: 'Total clones', values: [10, 3] },
    { name: 'Unique cloners', values: [4, 1] },
    { name: 'Views', values: [7, 0] }
  ];

  it('exports every series when the legend has not been touched', () => {
    expect(chartCsv(days, series)).toBe('day,Total clones,Unique cloners,Views\n2026-01-01,10,4,7\n2026-01-02,3,1,0\n');
  });

  it('drops series hidden in the legend', () => {
    expect(chartCsv(days, series, { 'Total clones': false, Views: true })).toBe('day,Unique cloners,Views\n2026-01-01,4,7\n2026-01-02,1,0\n');
  });

  it('falls back to every series when all are hidden', () => {
    const selected = { 'Total clones': false, 'Unique cloners': false, Views: false };
    expect(chartCsv(days, series, selected)).toBe(chartCsv(days, series));
  });

  it('quotes a column name that contains a comma or quote', () => {
    expect(chartCsv([], [{ name: 'a, "b"', values: [] }])).toBe('day,"a, ""b"""\n');
  });

  it('names the file after the scope and the date range', () => {
    expect(chartCsvFilename('carlok/forgepulse', days)).toBe('forgepulse-carlok_forgepulse-2026-01-01_2026-01-02.csv');
    expect(chartCsvFilename('dashboard', [])).toBe('forgepulse-dashboard.csv');
  });
});
