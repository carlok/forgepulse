<script lang="ts">
  import { onMount } from 'svelte';
  import { fade, fly } from 'svelte/transition';
  import { flip } from 'svelte/animate';
  import * as echarts from 'echarts';
  import { ArrowLeft, Award, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, ExternalLink, GitBranch, RefreshCw, Search, User } from '@lucide/svelte';
  import { exportUrl, loadDashboard, loadHealth, loadRepository, loadStarEvents, loadSyncRuns, triggerSync, type Dashboard, type RepositoryDetail, type StarEvent } from './lib/api';
  import { formatPercent, formatStatistic, ordinal, selectedStatistics, type StatisticMetric } from './lib/stats';
  import { CHART_COLORS } from './lib/theme';
  import { chartCsv, chartCsvFilename, downloadCsv, seriesValues, unionDays, type NamedSeries } from './lib/charts';
  import { formatUpdatedAt } from './lib/time';
  import { trendPresentation } from './lib/trend';
  import { buildLabel } from './lib/api';
  import { loadSkip, saveSkip } from './lib/preferences';
  import Activity from './Activity.svelte';
  import { activityPath, activityRoute } from './lib/activityView';
  import { attentionRankLabel, inBothTopN, NO_SIGNAL_TITLE, showAttentionTrend } from './lib/rank';

  let dashboard: Dashboard | null = null;
  let detail: RepositoryDetail | null = null;
  let query = '';
  let error = '';
  let chartElement: HTMLDivElement;
  let detailChartElement: HTMLDivElement;
  let chart: echarts.ECharts | undefined;
  let detailChart: echarts.ECharts | undefined;
  let metric: StatisticMetric = 'total';
  let ranking: 'human_attention' | 'clone_volume' = 'human_attention';
  let skipArchived = loadSkip('archived');
  let skipForks = loadSkip('forks');
  type SortField = 'stars' | 'total_views' | 'total_clones';
  let sortField: SortField | null = null;
  let sortDir: 'asc' | 'desc' = 'desc';
  let selectedRepository = repositoryFromPath();
  let showingStars = window.location.pathname === '/stars';
  let activity = activityRoute(window.location.pathname);
  let starEvents: StarEvent[] | null = null;
  const PER_PAGE = 25;
  let page = 1;
  let buildInfo = 'local';
  let lastSyncedAt: string | null = null;
  let now = Date.now();
  let refreshing = false;
  let syncing = false;
  let syncError = '';

  $: stats = dashboard ? selectedStatistics(metric, dashboard.total_clone_statistics, dashboard.unique_clone_statistics) : null;
  $: totalPages = dashboard ? Math.max(1, Math.ceil(dashboard.total_count / PER_PAGE)) : 1;
  // Median, across every matched repo, of each repo's OWN daily-clone median — "what does a
  // typical repo's typical day look like." Compared per-row against that same per-repo median,
  // so both sides of the comparison are on the same basis (not a repo's cumulative total against
  // a fleet-wide daily figure). A single global threshold scoped to the current search, not
  // recomputed per page — it's expected for a whole page to land on one side of it.
  $: medianClones = dashboard?.repository_clone_daily_median ?? null;
  $: syncStatusText = lastSyncedAt ? formatUpdatedAt(lastSyncedAt, new Date(now)) : null;
  $: if (chartElement && dashboard && !selectedRepository && !showingStars && !activity) renderDashboardChart();
  $: if (detailChartElement && detail && selectedRepository) renderRepositoryChart();

  onMount(() => {
    void loadCurrentPage();
    void loadHealth().then((health) => { buildInfo = buildLabel(health); }).catch(() => {});
    void loadSyncStatus();
    const resize = () => { chart?.resize(); detailChart?.resize(); };
    const clock = window.setInterval(() => { now = Date.now(); }, 60_000);
    window.addEventListener('resize', resize);
    window.addEventListener('popstate', followLocation);
    return () => {
      window.removeEventListener('resize', resize);
      window.removeEventListener('popstate', followLocation);
      window.clearInterval(clock);
      chart?.dispose();
      detailChart?.dispose();
    };
  });

  function repositoryFromPath(): string | null {
    const match = window.location.pathname.match(/^\/repositories\/([^/]+)\/([^/]+)$/);
    return match ? `${decodeURIComponent(match[1])}/${decodeURIComponent(match[2])}` : null;
  }

  /** Shows whatever page the address bar names. */
  function followLocation() {
    disposeCharts();
    const repository = repositoryFromPath();
    if (repository !== selectedRepository) detail = null;
    selectedRepository = repository;
    showingStars = window.location.pathname === '/stars';
    activity = activityRoute(window.location.pathname);
    void loadCurrentPage();
  }

  function openPath(path: string) {
    history.pushState({}, '', path);
    followLocation();
    window.scrollTo(0, 0);
  }

  async function loadCurrentPage() {
    if (activity) return; // The Activity page loads its own data.
    if (selectedRepository) await refreshDetail();
    else if (showingStars) await refreshStars();
    else await refresh();
  }

  async function refreshStars() {
    try {
      error = '';
      starEvents = await loadStarEvents();
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'Could not load stars';
    }
  }

  async function loadSyncStatus() {
    try {
      const runs = await loadSyncRuns();
      lastSyncedAt = runs.find((run) => run.status === 'succeeded' && run.finished_at)?.finished_at ?? null;
      now = Date.now();
    } catch {
      // Sync history is a freshness hint, not critical — leave the previous value on failure.
    }
  }

  // Re-fetches what's already on screen (dashboard or repository detail) plus the sync
  // status, without hitting GitHub. Cheap: only reads what the server already has stored.
  async function refreshView() {
    refreshing = true;
    try {
      await loadCurrentPage();
      await loadSyncStatus();
    } finally {
      refreshing = false;
    }
  }

  // Pulls fresh data from GitHub right now, out of band from the hourly scheduled sync.
  async function syncNow() {
    syncing = true;
    syncError = '';
    try {
      await triggerSync();
      await refreshView();
    } catch (caught) {
      syncError = caught instanceof Error ? caught.message : 'Sync failed';
    } finally {
      syncing = false;
    }
  }

  async function refresh() {
    try {
      error = '';
      dashboard = await loadDashboard(query, page, PER_PAGE, ranking, sortField, sortField ? sortDir : null, { includeArchived: !skipArchived, includeForks: !skipForks });
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'Could not load analytics';
    }
  }

  function submitSearch() {
    page = 1;
    void refresh();
  }

  function goToPage(next: number) {
    page = next;
    void refresh();
  }

  async function refreshDetail() {
    if (!selectedRepository) return;
    try {
      error = '';
      detail = await loadRepository(selectedRepository);
    } catch (caught) {
      error = caught instanceof Error ? caught.message : 'Could not load repository data';
    }
  }

  // Plain left-clicks do in-page SPA navigation; anything that should open a new tab/window
  // (middle-click, Cmd/Ctrl/Shift-click) falls through to the browser's native href handling.
  function navigate(event: MouseEvent, action: () => void) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    action();
  }

  function disposeCharts() {
    chart?.dispose(); chart = undefined;
    detailChart?.dispose(); detailChart = undefined;
  }

  // GitHub reports some referrers as a hostname ("github.com") and others as a bare label
  // ("Google") or a mobile app id ("org.telegram.messenger") — only the former is a real link.
  function referrerUrl(referrer: string): string | null {
    return /^\S+\.\S+$/.test(referrer) ? `https://${referrer}` : null;
  }

  function openRepository(name: string) {
    disposeCharts();
    selectedRepository = name;
    showingStars = false;
    activity = null;
    detail = null;
    history.pushState({}, '', `/repositories/${name.split('/').map(encodeURIComponent).join('/')}`);
    void refreshDetail();
  }

  function goHome() {
    disposeCharts();
    selectedRepository = null;
    showingStars = false;
    activity = null;
    detail = null;
    page = 1;
    history.pushState({}, '', '/');
    void refresh();
  }

  function clearSearch() {
    query = '';
    page = 1;
    void refresh();
  }

  function setSkipArchived(next: boolean) {
    skipArchived = next;
    saveSkip('archived', next);
    page = 1;
    void refresh();
  }

  function setSkipForks(next: boolean) {
    skipForks = next;
    saveSkip('forks', next);
    page = 1;
    void refresh();
  }

  function setRanking(next: 'human_attention' | 'clone_volume') {
    ranking = next;
    // Column sorting only applies in clone-volume mode — clear it so a stale sort doesn't
    // silently override the attention ranking after switching back to human-attention mode.
    sortField = null;
    page = 1;
    void refresh();
  }

  // First click on a column sorts it descending (biggest first, the more useful default for
  // these columns); a second click on the same column flips direction.
  function toggleSort(field: SortField) {
    sortDir = sortField === field && sortDir === 'desc' ? 'asc' : 'desc';
    sortField = field;
    page = 1;
    void refresh();
  }

  // The homepage "Stars" figure is a fleet-wide total with no single GitHub page behind it —
  // GitHub only lists stargazers per repository. This opens the one place that shows every
  // star across every tracked repository, newest first.
  function openStars() {
    disposeCharts();
    selectedRepository = null;
    showingStars = true;
    starEvents = null;
    history.pushState({}, '', '/stars');
    void refreshStars();
  }

  function attentionTitle(item: Dashboard['items'][number]): string {
    const c = item.human_attention.components;
    const value = (label: string, number: number | null) => `${label}: ${number === null ? 'N/A' : number}`;
    return [
      `Human attention ${item.human_attention.version}`,
      value('Unique views (7d)', c.unique_views_7d),
      value('External referrer uniques (14d)', c.external_referrer_uniques_14d),
      value('New stars (30d)', c.new_stars_30d),
      value('New forks (30d)', c.new_forks_30d),
    ].join('\n');
  }

  function diagnosisLabel(kind: string): string {
    return kind.split('_').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ');
  }

  // No per-point dots: echarts 6 draws one on every day, which clutters a 100+ day series. The
  // axis tooltip still marks the hovered point.
  const LINE = { type: 'line', smooth: true, showSymbol: false } as const;

  interface ChartData { days: string[]; series: NamedSeries[]; }

  // The same series feed both the chart and its CSV export, so the file matches what is drawn.
  function dashboardChartData(): ChartData {
    const clonePoints = dashboard?.chart ?? [];
    const viewPoints = dashboard?.views_chart ?? [];
    const days = unionDays(clonePoints, viewPoints);
    return { days, series: [
      { name: 'Total clones', values: seriesValues(days, clonePoints, 'total_clones') },
      { name: 'Unique cloners', values: seriesValues(days, clonePoints, 'unique_cloners') },
      { name: 'Views', values: seriesValues(days, viewPoints, 'count') },
      { name: 'Unique viewers', values: seriesValues(days, viewPoints, 'uniques') }
    ] };
  }

  function repositoryChartData(): ChartData {
    const clonePoints = detail?.clones ?? [];
    const viewPoints = detail?.views ?? [];
    const days = unionDays(clonePoints, viewPoints);
    return { days, series: [
      { name: 'Clones', values: seriesValues(days, clonePoints, 'count') },
      { name: 'Unique cloners', values: seriesValues(days, clonePoints, 'uniques') },
      { name: 'Views', values: seriesValues(days, viewPoints, 'count') },
      { name: 'Unique viewers', values: seriesValues(days, viewPoints, 'uniques') }
    ] };
  }

  function chartOption({ days, series }: ChartData) {
    return {
      backgroundColor: 'transparent', color: CHART_COLORS, tooltip: { trigger: 'axis' },
      legend: { top: 0, data: series.map((entry) => entry.name) },
      grid: { left: 42, right: 18, top: 48, bottom: 30 },
      xAxis: { type: 'category', data: days }, yAxis: { type: 'value', minInterval: 1 },
      series: series.map((entry) => ({ ...LINE, name: entry.name, data: entry.values, ...(entry.name === 'Total clones' ? { areaStyle: { opacity: 0.08 } } : {}) }))
    };
  }

  function renderDashboardChart() {
    chart ??= echarts.init(chartElement, 'dark');
    chart.setOption(chartOption(dashboardChartData()), true);
  }

  function renderRepositoryChart() {
    detailChart ??= echarts.init(detailChartElement, 'dark');
    detailChart.setOption(chartOption(repositoryChartData()), true);
  }

  /** Downloads the chart's data as CSV, keeping only the series switched on in its legend. */
  function downloadChartCsv(instance: echarts.ECharts | undefined, data: ChartData, scope: string) {
    const legend = (instance?.getOption() as { legend?: { selected?: Record<string, boolean> }[] } | undefined)?.legend?.[0];
    downloadCsv(chartCsv(data.days, data.series, legend?.selected), chartCsvFilename(scope, data.days));
  }
</script>

<svelte:head><title>{activity ? `${activity.repository ?? 'Activity'} · ForgePulse` : selectedRepository ? `${selectedRepository} · ForgePulse` : showingStars ? 'Stars · ForgePulse' : 'ForgePulse'}</title></svelte:head>

<main>
  <aside>
    <a class="brand" href="/" on:click={(event) => navigate(event, goHome)}>ForgePulse</a>
    <p>Local repository traffic history, retained beyond the rolling source window.</p>
    <a class="project-link" href="https://github.com/carlok/forgepulse" target="_blank" rel="noreferrer">ForgePulse project<ExternalLink size={13} /></a>
    <a class="project-link activity-link" href="/activity" on:click={(event) => navigate(event, () => openPath('/activity'))}>Activity</a>
    {#if !selectedRepository && !showingStars && !activity}<a class="button export-link" href={exportUrl(query, { includeArchived: !skipArchived, includeForks: !skipForks })}><Download size={14} />Export JSONL</a>{/if}
  </aside>
  <section class="content">
    {#if activity}
      <Activity repository={activity.repository} open={openPath} />
    {:else if selectedRepository}
      <header><div><span class="eyebrow">Repository detail</span><h1><a class="repository-title-link" href={`https://github.com/${selectedRepository}`} target="_blank" rel="noreferrer">{selectedRepository}<ExternalLink size={18} /></a></h1></div><div class="activity-links">{#if detail && !detail.summary.is_fork && !detail.summary.is_archived}<a class="back" href={activityPath(selectedRepository)} on:click={(event) => navigate(event, () => openPath(activityPath(selectedRepository)))}>Activity</a>{/if}<button class="back" on:click={goHome}><ArrowLeft size={14} />All repositories</button></div></header>
      {#if error}<p class="error">{error}</p>{/if}
      {#if detail}
        <p class="description">{detail.summary.description || 'No repository description.'}</p>
        <div class="kpis">
          <article in:fly={{ y: 8, duration: 260, delay: 0 }}><span>Total clones</span><strong>{detail.summary.total_clones}</strong></article>
          <article in:fly={{ y: 8, duration: 260, delay: 40 }}><span>Unique cloners</span><strong>{detail.summary.total_clone_uniques}</strong></article>
          <article in:fly={{ y: 8, duration: 260, delay: 80 }}><span>Total views</span><strong>{detail.summary.total_views}</strong></article>
          <article in:fly={{ y: 8, duration: 260, delay: 120 }}><span>Stars</span><strong>{detail.summary.stars}</strong></article>
        </div>
        <section class="panel" in:fade={{ duration: 220 }}><div class="panel-title"><div><h2>Traffic over time</h2><span>Stored clone and view history</span></div><button type="button" class="button chart-csv" title="Download the series shown in the legend as CSV" on:click={() => downloadChartCsv(detailChart, repositoryChartData(), selectedRepository ?? 'repository')}><Download size={14} />CSV</button></div><div class="detail-chart" bind:this={detailChartElement}></div></section>
        <div class="detail-grid"><section class="panel"><div class="panel-title"><h2>Top referrers</h2><span>{detail.referrers.length} stored</span></div><div class="scroll"><table><thead><tr><th>Referrer</th><th>Views</th><th>Unique</th></tr></thead><tbody>{#each detail.referrers as item}<tr><td>{#if referrerUrl(item.referrer)}<a class="repository-link" href={referrerUrl(item.referrer)} target="_blank" rel="noreferrer">{item.referrer}</a>{:else}{item.referrer}{/if}</td><td>{item.count}</td><td>{item.uniques}</td></tr>{:else}<tr><td colspan="3">No referrer snapshots yet.</td></tr>{/each}</tbody></table></div></section><section class="panel"><div class="panel-title"><h2>Popular paths</h2><span>{detail.paths.length} stored</span></div><div class="scroll"><table><thead><tr><th>Path</th><th>Views</th><th>Unique</th></tr></thead><tbody>{#each detail.paths as item}<tr><td><a class="repository-link" title={item.title} href={`https://github.com${item.path}`} target="_blank" rel="noreferrer">{item.path}</a></td><td>{item.count}</td><td>{item.uniques}</td></tr>{:else}<tr><td colspan="3">No path snapshots yet.</td></tr>{/each}</tbody></table></div></section></div>
      {:else}<p class="loading">Loading repository history…</p>{/if}
    {:else if showingStars}
      <header><div><span class="eyebrow">Analytics console</span><h1>Stars</h1></div><button class="back" on:click={goHome}><ArrowLeft size={14} />All repositories</button></header>
      {#if error}<p class="error">{error}</p>{/if}
      {#if starEvents}
        <section class="panel" in:fade={{ duration: 220 }}><div class="panel-title"><div><h2>Every star, newest first</h2><span>{starEvents.length} stored, across all tracked repositories</span></div></div><div class="scroll star-events">{#each starEvents as event (event.repository_name + event.login)}<div class="star-event"><img class="star-avatar" src={event.avatar_url} alt="" width="32" height="32" loading="lazy" /><span><a class="repository-link" href={event.html_url} target="_blank" rel="noreferrer">{event.login}</a> starred <a class="repository-link" href={`/repositories/${event.repository_name}`} on:click={(mouseEvent) => navigate(mouseEvent, () => openRepository(event.repository_name))}>{event.repository_name}</a></span><small title={event.starred_at}>{new Date(event.starred_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</small></div>{:else}<p class="loading">No stars recorded yet.</p>{/each}</div></section>
      {:else}<p class="loading">Loading stars…</p>{/if}
    {:else}
      <header><div><span class="eyebrow">Analytics console</span><h1>Repositories</h1></div><div class="header-meta"><span class="status">{buildInfo}</span>{#if syncStatusText}<span class="sync-status">{syncStatusText}</span>{/if}<div class="sync-actions"><button class="link-button" on:click={refreshView} disabled={refreshing || syncing} title="Reload the currently stored data"><RefreshCw size={11} />Refresh</button><button class="link-button" on:click={syncNow} disabled={refreshing || syncing} title="Pull fresh data from GitHub now">{syncing ? 'Syncing…' : 'Sync now'}</button></div>{#if syncError}<span class="sync-error">{syncError}</span>{/if}</div></header>
      <form on:submit|preventDefault={submitSearch} class="search"><input bind:value={query} placeholder="owner/repository" aria-label="Search repositories" />{#if query}<button type="button" class="secondary" on:click={clearSearch}>Cancel</button>{/if}<button><Search size={14} />Search</button><label class="skip-filter"><input type="checkbox" checked={skipArchived} on:change={(event) => setSkipArchived(event.currentTarget.checked)} />Skip archived</label><label class="skip-filter" title="Hide repositories forked from other people's projects"><input type="checkbox" checked={skipForks} on:change={(event) => setSkipForks(event.currentTarget.checked)} />Skip forks</label></form>
      {#if error}<p class="error">{error}</p>{/if}
      {#if dashboard}
        <div class="kpis">
          <article in:fly={{ y: 8, duration: 260, delay: 0 }}><span>Repositories</span><strong>{dashboard.total_count}</strong></article>
          <article in:fly={{ y: 8, duration: 260, delay: 40 }}><span>Total clones</span><strong>{dashboard.total_clones}</strong></article>
          <article in:fly={{ y: 8, duration: 260, delay: 80 }}><span>Total views</span><strong>{dashboard.total_views}</strong></article>
          <button type="button" in:fly={{ y: 8, duration: 260, delay: 120 }} on:click={openStars} title="See every star, newest first, across all repositories"><span>Stars</span><strong>{dashboard.total_stars}</strong></button>
        </div>
        <div class="grid">
          <section class="panel table-panel" in:fade={{ duration: 220 }}><div class="panel-title"><h2>Repository signal</h2><div class="ranking-toggle" aria-label="Ranking view"><button class:active={ranking === 'human_attention'} on:click={() => setRanking('human_attention')}>Human attention</button><button class:active={ranking === 'clone_volume'} on:click={() => setRanking('clone_volume')}>Clone volume</button></div></div><div class="scroll"><table><thead><tr><th class="rank-share">{ranking === 'human_attention' ? 'Attention' : 'Rank'}</th><th>Name</th>{#if ranking === 'clone_volume'}<th><button class="sort-header" class:active={sortField === 'stars'} on:click={() => toggleSort('stars')}>Stars{#if sortField === 'stars'}{#if sortDir === 'desc'}<ChevronDown size={12} />{:else}<ChevronUp size={12} />{/if}{/if}</button></th><th><button class="sort-header" class:active={sortField === 'total_views'} on:click={() => toggleSort('total_views')}>Views{#if sortField === 'total_views'}{#if sortDir === 'desc'}<ChevronDown size={12} />{:else}<ChevronUp size={12} />{/if}{/if}</button></th><th><button class="sort-header" class:active={sortField === 'total_clones'} on:click={() => toggleSort('total_clones')}>Clones{#if sortField === 'total_clones'}{#if sortDir === 'desc'}<ChevronDown size={12} />{:else}<ChevronUp size={12} />{/if}{/if}</button></th>{:else}<th>Stars</th><th>Views</th><th>Clones</th>{/if}<th>1d</th><th>7d</th><th>30d</th></tr></thead><tbody>{#each dashboard.items as item (item.name)}<tr animate:flip={{ duration: 220 }}><td class="rank-share">{#if ranking === 'human_attention'}<span title={item.human_attention.score === 0 ? NO_SIGNAL_TITLE : attentionTitle(item)}>{attentionRankLabel(item, ordinal)}{#if inBothTopN(item)}<span class="top-both" title="Top 10 in both Human attention and Clone volume"><Award size={12} /></span>{/if}</span><span class="rank-secondary" title={attentionTitle(item)}>{item.human_attention.score === null ? 'N/A' : item.human_attention.score.toFixed(2)}</span>{#if showAttentionTrend(item)}<span class="rank-trend" style={`color: ${trendPresentation(item.attention_rank_trend).color}`} title={trendPresentation(item.attention_rank_trend).label}><svelte:component this={trendPresentation(item.attention_rank_trend).icon} size={12} /></span>{/if}{:else}<span>{ordinal(item.clone_rank)}{#if inBothTopN(item)}<span class="top-both" title="Top 10 in both Human attention and Clone volume"><Award size={12} /></span>{/if}</span><span class="rank-secondary">{formatPercent(item.clone_share_percent)}</span><span class="rank-trend" style={`color: ${trendPresentation(item.clone_rank_trend).color}`} title={trendPresentation(item.clone_rank_trend).label}><svelte:component this={trendPresentation(item.clone_rank_trend).icon} size={12} /></span>{/if}</td><td><a class="repository-link" href={`/repositories/${item.name}`} on:click={(event) => navigate(event, () => openRepository(item.name))}>{item.name}</a><small>{item.description}</small>{#if item.diagnoses.length}<div class="diagnoses">{#each item.diagnoses as diagnosis}<div class="diagnosis-detail"><span class="diagnosis">{diagnosisLabel(diagnosis.kind)}</span><small>{diagnosis.evidence.join(' · ')}</small></div>{/each}</div>{/if}</td><td><a class="repository-link" href={`https://github.com/${item.name}/stargazers`} target="_blank" rel="noreferrer">{item.stars}</a></td><td>{item.total_views}</td><td class:above-median={medianClones !== null && item.clone_daily_median !== null && item.clone_daily_median > medianClones}>{item.total_clones}</td><td>{item.clones_1d}</td><td>{item.clones_7d}</td><td>{item.clones_30d}</td></tr>{/each}</tbody></table></div>{#if totalPages > 1}<div class="pager"><span>Page {page} of {totalPages}</span><div class="pager-controls"><button class="button" disabled={page <= 1} on:click={() => goToPage(page - 1)}><ChevronLeft size={14} />Prev</button><button class="button" disabled={page >= totalPages} on:click={() => goToPage(page + 1)}>Next<ChevronRight size={14} /></button></div></div>{/if}</section>
          <section class="panel chart-panel" in:fade={{ duration: 220, delay: 60 }}><div class="panel-title"><div><h2>Clones &amp; views over time</h2><span>Total events and unique visitors</span></div><button type="button" class="button chart-csv" title="Download the series shown in the legend as CSV" on:click={() => downloadChartCsv(chart, dashboardChartData(), 'dashboard')}><Download size={14} />CSV</button></div><div class="chart" bind:this={chartElement}></div><div class="stats-header"><h2>Daily clone statistics</h2><div class="segmented"><button class:active={metric === 'total'} on:click={() => metric = 'total'}>Total clones</button><button class:active={metric === 'unique'} on:click={() => metric = 'unique'}>Unique cloners</button></div></div>{#if stats}<div class="statistics"><div><span title="Average value per day across the shown period.">Mean</span><strong>{formatStatistic(stats.mean)}</strong></div><div><span title="Middle value: half the days are at or below this.">Median</span><strong>{formatStatistic(stats.median)}</strong></div><div><span title="Squared spread from the mean — large scale, compare via standard deviation instead.">Variance</span><strong>{formatStatistic(stats.population_variance)}</strong></div><div><span title="Typical spread from the mean, in the same units as the data.">Std. dev.</span><strong>{formatStatistic(stats.population_standard_deviation)}</strong></div><div><span title="Lowest value across the shown period.">Minimum</span><strong>{formatStatistic(stats.minimum, true)}</strong></div><div><span title="Highest value across the shown period.">Maximum</span><strong>{formatStatistic(stats.maximum, true)}</strong></div><div><span title="95th percentile — 95% of days were at or below this value.">P95</span><strong>{formatStatistic(stats.p95, true)}</strong></div></div>{/if}</section>
        </div>
      {:else}<p class="loading">Loading local history…</p>{/if}
    {/if}
  </section>
</main>
<footer class="site-footer">
  <span>ForgePulse v{__APP_VERSION__} · © 2026 <a href="https://github.com/carlok" target="_blank" rel="noreferrer"><User size={12} />Carlo Perassi</a></span>
  <span class="footer-links"><a href="https://github.com/carlok/forgepulse" target="_blank" rel="noreferrer"><GitBranch size={12} />ForgePulse on GitHub</a></span>
</footer>
