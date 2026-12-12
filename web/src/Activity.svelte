<script lang="ts">
  import { onMount } from 'svelte';
  import type { ECElementEvent } from 'echarts';
  import { ArrowLeft, Download, ExternalLink } from '@lucide/svelte';
  import {
    bucketsBetween, bucketStart, commitsCsv, DAY, dayStart, groupBy, matrixRows, mostConsistent, notableDays, parseActivity,
    repoStats, sortMatrix, sum, summarise, workSessions, type Commit, type Repo, type Who
  } from './lib/activity';
  import { activityPath, BUCKETS, METRICS, parseView, RANGES, SORTS, viewQuery, WHO, type ActivityView } from './lib/activityView';
  import { loadActivity } from './lib/api';
  import { downloadCsv } from './lib/charts';
  import { forgotten, memories as remember } from './lib/rediscover';
  import ChartPanel from './activity/ChartPanel.svelte';
  import Code from './activity/Code.svelte';
  import Comparison from './activity/Comparison.svelte';
  import Density from './activity/Density.svelte';
  import Rediscover from './activity/Rediscover.svelte';
  import Segmented from './activity/Segmented.svelte';
  import TimeOfDay from './activity/TimeOfDay.svelte';
  import type { ActivityContext } from './activity/context';
  import { activityOption, matrixHeight, matrixOption } from './activity/overview';
  import { ago, capital, formatDay, formatHours, GROUPS, metricUnit, minus, PALETTE, plural, shortName, whole } from './activity/style';

  /** Repositories drawn by the charts that get crowded, until "Show all". */
  const FEW = 15;

  interface Props { repository: string | null; open: (path: string) => void; }
  let { repository, open }: Props = $props();

  let data = $state.raw<{ repos: Repo[]; commits: Commit[] }>();
  let error = $state('');
  let view = $state.raw(parseView(window.location.search));
  let now = $state(Date.now());

  onMount(() => {
    loadActivity().then((response) => { data = parseActivity(response); now = Date.now(); })
      .catch((caught) => { error = caught instanceof Error ? caught.message : 'Could not load activity'; });
    const restore = () => { view = parseView(window.location.search); };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  });

  function change(next: Partial<ActivityView>) {
    view = { ...view, ...next };
    history.replaceState({}, '', activityPath(repository, viewQuery(view)));
  }

  function toggleWho(group: Who) {
    const who = WHO.filter((key) => (key === group) !== view.who.includes(key));
    // Switching the last one off would leave nothing to draw.
    if (who.length) change({ who });
  }

  const query = $derived(viewQuery(view));
  const repo = $derived(data?.repos.find((item) => item.name === repository));
  const chosen = $derived((data?.commits ?? []).filter((commit) => view.who.includes(commit.who)));
  // Sessions span repositories, so they are computed before narrowing to one.
  const sessions = $derived(workSessions(chosen));
  const allCommits = $derived(repository ? chosen.filter((commit) => commit.repo === repository) : chosen);
  const slices = $derived(repository ? sessions.slices.filter((slice) => slice.repo === repository) : sessions.slices);
  // From the start of a bucket, so the first column is never a partial one, and not before the
  // first commit, where there is nothing to draw.
  const opens = $derived(view.range === 'all' ? 0 : now - Number(view.range) * DAY);
  const from = $derived(bucketStart(Math.max(opens, allCommits[0]?.time ?? now), view.bucket));
  const commits = $derived(allCommits.filter((commit) => commit.time >= from));
  const rangeSlices = $derived(slices.filter((slice) => slice.time >= from));
  const buckets = $derived(bucketsBetween(from, now, view.bucket));
  const summary = $derived(summarise(commits, rangeSlices, from, now));
  // A repository without a commit in the time frame appears nowhere on the page.
  const ranked = $derived([...groupBy(commits, (commit) => commit.repo)].sort(([, a], [, b]) => b.length - a.length).map(([name]) => name));
  const stats = $derived(repoStats(allCommits, slices, now).filter((item) => ranked.includes(item.repo)));
  const everyRow = $derived(repository ? [] : matrixRows(allCommits, buckets, view.bucket, view.metric, now));
  const rows = $derived(sortMatrix(everyRow.filter((row) => row.commits), view.sort));
  const traffic = $derived((repository ? (repo ? [repo] : []) : (data?.repos ?? [])).flatMap((item) => item.traffic).filter((day) => dayStart(day.day) >= from));
  const stars = $derived(repository ? (repo?.stars ?? 0) : sum((data?.repos ?? []).map((item) => item.stars)));

  const mostActive = $derived([...rows].sort((a, b) => b.commits - a.commits)[0]);
  const steadiest = $derived(mostConsistent(stats));
  const busiest = $derived(notableDays(commits).slice(0, 3));

  // Independent of the controls: switching a group off must not make a repository look abandoned.
  const everySession = $derived(workSessions(data?.commits ?? []));
  const memories = $derived(remember(data?.repos ?? [], data?.commits ?? [], everySession.slices, now).filter((item) => item.commits.some((commit) => commit.time >= from)));
  const left = $derived(forgotten(memories).slice(0, 3));
  const memory = $derived(memories.find((item) => item.repo === repository));

  // By whole history and everybody's commits, so no filter repaints a repository.
  const colors = $derived(new Map([...groupBy(data?.commits ?? [], (commit) => commit.repo)]
    .sort(([, a], [, b]) => b.length - a.length).slice(0, PALETTE.length).map(([name], index) => [name, PALETTE[index]])));
  const hidden = $derived(everyRow.length - rows.length);
  let showAll = $state(false);
  const names = $derived(showAll ? ranked : ranked.slice(0, FEW));

  const openRepo = (name: string) => open(activityPath(name, query));
  const context = $derived<ActivityContext>({
    repository, repos: repository ? (repo ? [repo] : []) : (data?.repos ?? []), commits, slices: rangeSlices, allCommits, stats, colors,
    bucket: view.bucket, buckets, metric: view.metric, from, now, openRepo, repoHref: (name) => activityPath(name, query)
  });

  const sections = $derived<[string, string][]>([
    ['overview', 'Overview'], ...(repository ? [] : [['rediscover', 'Rediscover'] as [string, string]]), ['density', 'Density'], ['time', 'Time of day'], ['code', 'Code'],
    ['comparison', repository ? 'People and tools' : 'Comparison']
  ]);

  /** Scrolls without a history entry, so Back still leaves the page. */
  function jump(event: MouseEvent, id: string) {
    event.preventDefault();
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
  }

  function follow(event: MouseEvent, path: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open(path);
  }

  function openRow(event: ECElementEvent) {
    const name = event.componentType === 'yAxis' ? String(event.value) : rows[(event.data as number[])[1]]?.repo;
    if (rows.some((row) => row.repo === name)) openRepo(name);
  }
</script>

{#snippet repoLink(name: string)}<a class="repository-link" href={activityPath(name, query)} onclick={(event) => follow(event, activityPath(name, query))}>{shortName(name)}</a>{/snippet}

<header>
  <div>
    <span class="eyebrow">Activity</span>
    {#if repository}<h1><a class="repository-title-link" href={`https://github.com/${repository}`} target="_blank" rel="noreferrer">{repository}<ExternalLink size={18} /></a></h1>
    {:else}<h1>All repositories</h1>{/if}
  </div>
  <div class="activity-links">
    {#if repository}
      <a class="back" href={activityPath(null, query)} onclick={(event) => follow(event, activityPath(null, query))}><ArrowLeft size={14} />All activity</a>
      <a class="back" href={`/repositories/${repository}`} onclick={(event) => follow(event, `/repositories/${repository}`)}>Traffic</a>
    {/if}
    <button type="button" class="back" disabled={!commits.length} onclick={() => downloadCsv(commitsCsv(commits), `forgepulse-commits-${repository ? repository.replace('/', '-') : 'all'}.csv`)} title="Download the commits behind these charts"><Download size={14} />Commits CSV</button>
  </div>
</header>

{#if error}<p class="error">{error}</p>
{:else if !data}<p class="loading">Loading commits…</p>
{:else if repository && !repo}<p class="loading">{repository} is not one of your public, active repositories.</p>
{:else if !data.commits.length}<p class="loading">No commits stored yet. They arrive with the next sync.</p>
{:else}
  <p class="description">{repository ? (repo?.description || 'No repository description.') : `Public repositories of your own that aren't archived. Counts your commits and those made for you by agents and bots.`}</p>

  <div class="activity-controls">
    <nav aria-label="Sections">{#each sections as [id, name] (id)}<a href={`#${id}`} onclick={(event) => jump(event, id)}>{name}</a>{/each}</nav>
    <Segmented label="Range" options={RANGES} value={view.range} onchange={(range) => change({ range })} />
    <Segmented label="Group by" options={BUCKETS} value={view.bucket} onchange={(bucket) => change({ bucket })} />
    <Segmented label="Measure" options={METRICS} value={view.metric} onchange={(metric) => change({ metric })} />
    <div class="who" role="group" aria-label="Whose commits">
      {#each WHO as group (group)}<button type="button" aria-pressed={view.who.includes(group)} title={GROUPS[group].title} onclick={() => toggleWho(group)}><i style:background={GROUPS[group].color}></i>{GROUPS[group].name}</button>{/each}
    </div>
  </div>

  <div class="kpis activity-kpis" id="overview">
    <article><span>Commits</span><strong>{whole(summary.commits)}</strong><small>{repository ? `since ${formatDay(from)}` : `in ${summary.repos === 1 ? '1 repository' : `${summary.repos} repositories`}`}</small></article>
    <article><span>Lines added</span><strong>+{whole(summary.added)}</strong><small>{minus(summary.removed)} removed</small></article>
    <article title="Days with a commit by you or an agent"><span>Active days</span><strong>{whole((summary.activeDays / summary.totalDays) * 100)}%</strong><small>{summary.activeDays} of {summary.totalDays}</small></article>
    <article title="Commits under 2 hours apart form one session, plus 30 minutes before its first commit. Bots are left out."><span>Estimated hours</span><strong>{formatHours(summary.hours)}</strong><small>from commit times</small></article>
    <article><span>Longest streak</span><strong>{plural(summary.streak?.days ?? 0, 'day')}</strong><small>{summary.streak ? `until ${formatDay(dayStart(summary.streak.to))}` : ''}</small></article>
    <article><span>Longest gap</span><strong>{plural(summary.gap?.days ?? 0, 'day')}</strong><small>{summary.gap ? `after ${formatDay(dayStart(summary.gap.from))}` : ''}</small></article>
    <article><span>Views / clones</span><strong>{whole(sum(traffic.map((day) => day.views)))}</strong><small>{whole(sum(traffic.map((day) => day.clones)))} clones</small></article>
    <article><span>Stars</span><strong>{whole(stars)}</strong><small>today</small></article>
  </div>

  <section class="panel activity-notes" aria-label="Worth a look">
    <div class="panel-title"><h2>Worth a look</h2></div>
    <ul>
      {#if mostActive?.commits}<li><span>Most active</span><p>{@render repoLink(mostActive.repo)}, {plural(mostActive.commits, 'commit')}</p></li>{/if}
      {#if steadiest}<li title="Share of weeks with a commit since the first one"><span>{repository ? 'Consistency' : 'Most consistent'}</span><p>{#if !repository}{@render repoLink(steadiest.repo)},&nbsp;{/if}a commit in {whole(steadiest.consistency * 100)}% of its {steadiest.weeks} weeks</p></li>{/if}
      {#if busiest.length}<li><span>Unusually busy</span><p>{busiest.map((day) => `${formatDay(dayStart(day.day))} (${day.commits})`).join(', ')}</p></li>{/if}
      {#if repository && stats[0]}<li><span>Status</span><p>{stats[0].status}, last commit {ago(stats[0].last, now)}, first {formatDay(stats[0].first)}</p></li>
      {:else if left.length}<li title="The most estimated hours, and no real work for over 30 days"><span>Left behind</span><p>{#each left as item, index (item.repo)}{index ? ', ' : ''}{@render repoLink(item.repo)} ({formatHours(item.hours)}, quiet for {ago(item.lastWork.time, now).replace(' ago', '')}){/each}</p></li>{/if}
      {#if memory}
        <li title="Leaves out version bumps, licences, docs and CI"><span>Last real work</span><p><a class="commit-link" href={`https://github.com/${memory.repo}/commit/${memory.lastWork.oid}`} target="_blank" rel="noreferrer">{memory.lastWork.headline}</a>, {ago(memory.lastWork.time, now)}</p></li>
        {#if memory.unreleased}<li><span>Unreleased</span><p>{plural(memory.unreleased.work, 'commit')} of real work since {memory.unreleased.release} ({ago(memory.unreleased.since, now)})</p></li>{/if}
      {/if}
    </ul>
  </section>

  {#if !repository}
    {#snippet sorting()}<Segmented label="Sort repositories by" options={SORTS} value={view.sort} onchange={(sort) => change({ sort })} />{/snippet}
    <ChartPanel wide title="Repository activity matrix" subtitle={`${capital(metricUnit(view.metric))} per ${view.bucket}, one row per repository. Click a row to open it.${hidden ? ` ${hidden} without commits here ${hidden === 1 ? 'is' : 'are'} hidden.` : ''}`}
      option={matrixOption(rows, buckets, view.bucket, view.metric, view.sort, now)} height={matrixHeight(rows.length)} empty={!rows.length} onselect={openRow} controls={sorting} />
  {/if}

  <div class="activity-grid">
    <ChartPanel wide title="Activity over time" subtitle={`${capital(metricUnit(view.metric))} per ${view.bucket} by who made them${repo?.releases.length ? '; dashed lines are releases' : ''}`}
      option={activityOption(commits, buckets, view.bucket, view.metric, repo)} empty={!commits.length} />
  </div>

  {#if !repository}
    <Rediscover {context} {memories} commits={data.commits} slices={everySession.slices} sessions={everySession.sessions} />
  {/if}
  {#if !repository && ranked.length > FEW}
    <label class="show-all"><input type="checkbox" bind:checked={showAll} />Show all {ranked.length} repositories below, not just the {FEW} most active</label>
  {/if}
  <Density {context} {names} />
  <TimeOfDay {context} />
  <Code {context} {names} />
  <Comparison {context} {names} />
{/if}
