import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildLabel, exportUrl, loadDashboard, loadHealth, loadRepository, loadStarEvents, loadSyncRuns, triggerSync } from './api';

afterEach(() => vi.unstubAllGlobals());

describe('dashboard API client', () => {
  it('encodes a dashboard query', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [] }) });
    vi.stubGlobal('fetch', fetchMock);
    await loadDashboard('owner/repo name');
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/dashboard?q=owner%2Frepo%20name&page=1&per_page=25&ranking=human_attention');
    expect(exportUrl('owner/repo name')).toBe('/api/v1/export.jsonl?q=owner%2Frepo%20name');
  });

  it('reports an HTTP error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await expect(loadDashboard()).rejects.toThrow('500');
  });

  it('appends sort and dir only when given', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [] }) });
    vi.stubGlobal('fetch', fetchMock);
    await loadDashboard('', 1, 25, 'clone_volume', 'stars', 'asc');
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/dashboard?q=&page=1&per_page=25&ranking=clone_volume&sort=stars&dir=asc');
  });

  it('asks the server to skip archived repositories and forks only when told to', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [] }) });
    vi.stubGlobal('fetch', fetchMock);
    await loadDashboard('', 1, 25, 'human_attention', null, null, { includeArchived: false });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/dashboard?q=&page=1&per_page=25&ranking=human_attention&include_archived=false');
    expect(exportUrl('x', { includeArchived: false })).toBe('/api/v1/export.jsonl?q=x&include_archived=false');
    expect(exportUrl('x', { includeForks: false })).toBe('/api/v1/export.jsonl?q=x&include_forks=false');
    expect(exportUrl('x', { includeArchived: false, includeForks: false })).toBe('/api/v1/export.jsonl?q=x&include_archived=false&include_forks=false');
  });

  it('loads an encoded repository detail endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ summary: {} }) });
    vi.stubGlobal('fetch', fetchMock);
    await loadRepository('carlok/repository name');
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/repositories/carlok/repository%20name');
  });

  it('loads server health with a git ref', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'ok', git_ref: 'main@abc1234' }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadHealth()).resolves.toEqual({ status: 'ok', git_ref: 'main@abc1234' });
    expect(fetchMock).toHaveBeenCalledWith('/api/health');
  });

  it('labels the build with version and commit, or just the commit', () => {
    expect(buildLabel({ status: 'ok', version: '0.2.0', git_ref: 'main@abc1234' })).toBe('v0.2.0 · main@abc1234');
    expect(buildLabel({ status: 'ok', git_ref: 'local' })).toBe('local');
  });

  it('reports an HTTP error for health', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
    await expect(loadHealth()).rejects.toThrow('503');
  });

  it('loads sync runs', async () => {
    const runs = [{ id: 1, started_at: '2026-09-09T12:00:00Z', finished_at: '2026-09-09T12:01:00Z', status: 'succeeded', repositories_synced: 5, message: null }];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => runs });
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadSyncRuns()).resolves.toEqual(runs);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/sync-runs');
  });

  it('reports an HTTP error for sync runs', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await expect(loadSyncRuns()).rejects.toThrow('500');
  });

  it('triggers an on-demand sync', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ status: 'ok', repositories_synced: 84 }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(triggerSync()).resolves.toEqual({ status: 'ok', repositories_synced: 84 });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/sync', { method: 'POST' });
  });

  it('surfaces the server-provided error message when a sync fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: 'HTTP status client error (401 Unauthorized)' }) });
    vi.stubGlobal('fetch', fetchMock);
    await expect(triggerSync()).rejects.toThrow('HTTP status client error (401 Unauthorized)');
  });

  it('falls back to a generic message when a failed sync has no error body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503, json: async () => { throw new Error('no body'); } }));
    await expect(triggerSync()).rejects.toThrow('503');
  });

  it('loads star events', async () => {
    const events = [{ repository_name: 'carlok/forgepulse', login: 'octocat', avatar_url: 'https://example.com/o.png', html_url: 'https://github.com/octocat', starred_at: '2026-09-01T00:00:00Z' }];
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => events });
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadStarEvents()).resolves.toEqual(events);
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/star-events');
  });

  it('reports an HTTP error for star events', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
    await expect(loadStarEvents()).rejects.toThrow('500');
  });
});
