<script lang="ts">
  import type { ActivityContext } from './context';
  import type { RepoStats } from '../lib/activity';
  import ChartPanel from './ChartPanel.svelte';
  import { isWork, repoStats } from '../lib/activity';
  import { ageOption, hourShareOption, mapOption, mapPoints, riverOption, timeShareOption, weekdayHoursOption, whoOption } from './compare';
  import { ago, formatHours, metricUnit, plural, shortName, whole } from './style';

  let { context, names }: { context: ActivityContext; names: string[] } = $props();

  const noWork = $derived(!context.commits.some(isWork));
  const points = $derived(mapPoints(repoStats(context.commits, context.slices, context.now)));

  type Column = 'commits' | 'hours' | 'consistency' | 'streak' | 'gap' | 'last';
  const COLUMNS: [Column, string, (repo: RepoStats) => number][] = [
    ['commits', 'Commits', (repo) => repo.commits], ['hours', 'Est. hours', (repo) => repo.hours], ['consistency', 'Consistency', (repo) => repo.consistency],
    ['streak', 'Streak', (repo) => repo.streak?.days ?? 0], ['gap', 'Gap', (repo) => repo.gap?.days ?? 0], ['last', 'Last commit', (repo) => repo.last]
  ];
  let sort = $state<{ column: Column; descending: boolean }>({ column: 'commits', descending: true });
  const table = $derived.by(() => {
    const read = COLUMNS.find(([column]) => column === sort.column)![2];
    return [...context.stats].sort((a, b) => (read(a) - read(b)) * (sort.descending ? -1 : 1));
  });
  const sortBy = (column: Column) => { sort = { column, descending: sort.column === column ? !sort.descending : true }; };
  const follow = (event: MouseEvent, name: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    context.openRepo(name);
  };
</script>

<h2 class="activity-section" id="comparison">{context.repository ? 'People and tools' : 'Comparison'}</h2>
<div class="activity-grid">
  {#if !context.repository}
    <ChartPanel title="Where your time went" subtitle="Share of estimated hours in this time frame" height={380}
      option={hourShareOption(context.slices, context.colors)} empty={noWork}
      onselect={(event) => { const repo = (event.data as { repo?: string })?.repo; if (repo) context.openRepo(repo); }} />
    <ChartPanel title="Hours by weekday" subtitle="Estimated hours on an average day of each weekday" height={380}
      option={weekdayHoursOption(context.slices, context.from, context.now)} empty={noWork} />
    <ChartPanel wide title="Where your attention flowed" subtitle={`Estimated hours per ${context.bucket}: the wider the river, the more you worked`} height={360}
      option={riverOption(context.slices, context.colors, context.buckets, context.bucket)} empty={noWork || context.buckets.length < 2} />
    <ChartPanel wide title="Time by repository" subtitle="Share of estimated hours per month" option={timeShareOption(context.slices, context.colors, context.from, context.now)} height={340} empty={noWork} />
  {/if}
  <ChartPanel wide title="Who did the work" subtitle="Share of commits per month. AI help shows only when a commit names the assistant." option={whoOption(context.commits, context.from, context.now)} empty={!context.commits.length} />
  {#if !context.repository}
    <ChartPanel wide title="Growth by repository age" subtitle={`Running total of ${metricUnit(context.metric)}, every repository starting at its own week zero, log scale`} height={380}
      option={ageOption(names, context.allCommits, context.colors, context.metric, context.now)} empty={!names.length} />
    <ChartPanel wide title="Repository map" subtitle="Active days against lines changed, both log scales; a bigger circle has more commits" height={440} option={mapOption(points)} empty={!points.length} onselect={(event) => context.openRepo(points[event.dataIndex].repo)} />
    <section class="panel activity-panel wide">
      <div class="panel-title"><div><h3>Repository table</h3><span>Repositories with a commit in this time frame; the figures cover their whole history. Active: a commit in the last 30 days. Quiet: within a year. Consistency: weeks with a commit since the first one.</span></div></div>
      <div class="scroll"><table><thead><tr><th>Repository</th><th>Status</th>
        {#each COLUMNS as [column, name] (column)}<th aria-sort={sort.column === column ? (sort.descending ? 'descending' : 'ascending') : 'none'}><button type="button" class="sort-header" class:active={sort.column === column} onclick={() => sortBy(column)}>{name}</button></th>{/each}
      </tr></thead><tbody>
        {#each table as repo (repo.repo)}<tr><td><a class="repository-link" href={context.repoHref(repo.repo)} onclick={(event) => follow(event, repo.repo)}>{shortName(repo.repo)}</a></td><td class={`status-${repo.status}`}>{repo.status}</td><td>{whole(repo.commits)}</td><td>{formatHours(repo.hours)}</td><td>{whole(repo.consistency * 100)}% of {repo.weeks} wk</td><td>{plural(repo.streak?.days ?? 0, 'day')}</td><td>{plural(repo.gap?.days ?? 0, 'day')}</td><td>{ago(repo.last, context.now)}</td></tr>{/each}
      </tbody></table></div>
    </section>
  {/if}
</div>
