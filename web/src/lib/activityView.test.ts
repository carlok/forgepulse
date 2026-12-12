import { describe, expect, it } from 'vitest';
import { activityPath, activityRoute, parseView, viewQuery } from './activityView';

describe('activity view in the URL', () => {
  it('starts from the defaults and writes nothing for them', () => {
    const view = parseView('');
    expect(view).toEqual({ range: '365', bucket: 'week', metric: 'commits', who: ['me', 'ai', 'agent', 'bot'], sort: 'last' });
    expect(viewQuery(view)).toBe('');
  });

  it('round-trips a customised view', () => {
    const query = '?range=all&bucket=month&metric=churn&sort=idle&who=me,ai';
    expect(viewQuery(parseView(query))).toBe(query);
  });

  it('ignores values it does not know', () => {
    expect(parseView('?range=7&bucket=day&metric=x&who=nobody')).toEqual(parseView(''));
  });

  it('maps paths to repositories and back', () => {
    expect(activityRoute('/activity')).toEqual({ repository: null });
    expect(activityRoute('/activity/carlok/a.b')).toEqual({ repository: 'carlok/a.b' });
    expect(activityRoute('/repositories/carlok/a')).toBeNull();
    expect(activityPath('carlok/a.b', '?range=30')).toBe('/activity/carlok/a.b?range=30');
    expect(activityPath(null)).toBe('/activity');
  });
});
