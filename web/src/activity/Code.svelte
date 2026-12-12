<script lang="ts">
  import type { ActivityContext } from './context';
  import ChartPanel from './ChartPanel.svelte';
  import Segmented from './Segmented.svelte';
  import { biggestDays, bucketStart, dayStart, groupBy } from '../lib/activity';
  import { codeSizeOption, linesOption, netLinesOption, spreadHeight, spreadOption, spreadRows, SPREADS, type Spread } from './code';
  import { bucketShort, formatDay, minus, shortName, whole } from './style';

  let { context, names }: { context: ActivityContext; names: string[] } = $props();
  let spread = $state<Spread>('size');

  const groups = $derived(context.repository
    ? [...groupBy(context.commits, (commit) => bucketShort(bucketStart(commit.time, 'month'), 'month'))]
    : names.map((name): [string, typeof context.commits] => [name, context.commits.filter((commit) => commit.repo === name)]));
  const rows = $derived(spreadRows(groups, spread));
  const largest = $derived(context.commits.filter((commit) => !commit.merge).sort((a, b) => b.added + b.removed - a.added - a.removed).slice(0, 10));
  const days = $derived(biggestDays(context.commits).slice(0, 10));
</script>

<h2 class="activity-section" id="code">Code</h2>
<p>Merges count as activity but not as lines. Generated files and lockfiles do count, so most scales here are logarithmic.</p>
<div class="activity-grid">
  <ChartPanel wide title="Lines added and removed" subtitle={`Per ${context.bucket}, log scale`} option={linesOption(context.commits, context.buckets, context.bucket)} empty={!context.commits.length} />
  {#snippet choice()}<Segmented label="Spread of" options={SPREADS} value={spread} onchange={(next) => (spread = next)} />{/snippet}
  <ChartPanel wide title={spread === 'size' ? 'Commit size candles' : 'Time of day candles'} controls={choice}
    subtitle={`Box: middle half of the commits${context.repository ? ' of a month' : ''}, with the median. Whiskers: 5–95%. At least 5 commits${spread === 'size' ? ', log scale' : ''}.`}
    option={spreadOption(rows, spread, !context.repository)} height={context.repository ? 300 : spreadHeight(rows.length)} empty={!rows.length}
    onselect={context.repository ? undefined : (event) => context.openRepo(event.componentType === 'yAxis' ? String(event.value) : rows[event.dataIndex].name)} />
  {#if context.repository}
    <ChartPanel wide title="Code size candles" subtitle={`Net lines since the first commit: open, high, low and close of each ${context.bucket}`} option={codeSizeOption(context.allCommits, context.buckets, context.bucket)} empty={!context.commits.length} />
  {:else}
    <ChartPanel wide title="Net lines by repository" subtitle="Running total of lines added minus removed, log scale" height={380} option={netLinesOption(names, context.allCommits, context.colors, context.buckets, context.bucket)} empty={!names.length} />
  {/if}

  <section class="panel activity-panel">
    <div class="panel-title"><div><h3>Largest commits</h3><span>By lines added + removed</span></div></div>
    <div class="scroll"><table class="numbers"><thead><tr><th>Commit</th><th>Added</th><th>Removed</th></tr></thead><tbody>
      {#each largest as commit (commit.repo + commit.oid)}<tr><td><a class="repository-link" href={`https://github.com/${commit.repo}/commit/${commit.oid}`} target="_blank" rel="noreferrer">{context.repository ? commit.oid.slice(0, 7) : shortName(commit.repo)}</a><span class="headline" title={commit.headline}>{formatDay(commit.time)} · {commit.headline}</span></td><td>+{whole(commit.added)}</td><td>{minus(commit.removed)}</td></tr>{:else}<tr><td colspan="3">No commits in this range.</td></tr>{/each}
    </tbody></table></div>
  </section>
  <section class="panel activity-panel">
    <div class="panel-title"><div><h3>Biggest days</h3><span>Per repository, by lines added + removed</span></div></div>
    <div class="scroll"><table class="numbers"><thead><tr><th>Day</th><th>Added</th><th>Removed</th></tr></thead><tbody>
      {#each days as day (day.repo + day.day)}<tr><td><a class="repository-link" href={`https://github.com/${day.repo}/commits?since=${day.day}&until=${day.day}`} target="_blank" rel="noreferrer">{formatDay(dayStart(day.day))}</a><span class="headline">{context.repository ? '' : `${shortName(day.repo)} · `}{day.commits} commit{day.commits === 1 ? '' : 's'}</span></td><td>+{whole(day.added)}</td><td>{minus(day.removed)}</td></tr>{:else}<tr><td colspan="3">No commits in this range.</td></tr>{/each}
    </tbody></table></div>
  </section>
</div>
