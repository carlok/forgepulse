<script lang="ts">
  import type { ActivityContext } from './context';
  import type { Commit, Repo, Session, WorkSlice } from '../lib/activity';
  import { forgotten, records as findRecords, timeCapsules, workedTogether, type RepoMemory } from '../lib/rediscover';
  import ChartPanel from './ChartPanel.svelte';
  import {
    effortOption, lifelineHeight, lifelineOption, SILENCE, togetherOption, unreleasedHeight, unreleasedOption
  } from './rediscover';
  import { ago, formatDay, formatHours, formatTime, plural, shortName, whole } from './style';

  interface Props {
    context: ActivityContext;
    /** The repositories with a commit in the chosen time frame. */
    memories: RepoMemory[];
    /** Whole history and everybody who counts. */
    commits: Commit[]; slices: WorkSlice[]; sessions: Session[];
  }
  let { context, memories, commits, slices, sessions }: Props = $props();

  const left = $derived(forgotten(memories));
  const pending = $derived(memories.filter((memory) => memory.unreleased).sort((a, b) => b.unreleased!.work - a.unreleased!.work));
  const capsules = $derived(timeCapsules(commits, slices, context.now));
  const records = $derived(findRecords(commits, sessions));
  const pairs = $derived(workedTogether(sessions.filter((session) => session.start >= context.from)).filter((pair) => pair.sessions > 1));
  const timed = $derived(memories.filter((memory) => memory.hours > 0));

  const commitUrl = (commit: Commit) => `https://github.com/${commit.repo}/commit/${commit.oid}`;
  const when = (months: number) => (months === 12 ? 'A year ago' : months === 1 ? 'A month ago' : `${months} months ago`);
  const open = (list: RepoMemory[], event: { componentType: string; value?: unknown; dataIndex: number }) =>
    context.openRepo(event.componentType === 'yAxis' ? String(event.value) : list[event.dataIndex].repo);
  const follow = (event: MouseEvent, name: string) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    context.openRepo(name);
  };
</script>

{#snippet repoLink(name: string)}<a class="repository-link" href={context.repoHref(name)} onclick={(event) => follow(event, name)}>{shortName(name)}</a>{/snippet}
{#snippet commitLink(commit: Commit)}<a class="commit-link" href={commitUrl(commit)} target="_blank" rel="noreferrer" title={commit.headline}>{commit.headline}</a>{/snippet}

<h2 class="activity-section" id="rediscover">Rediscover</h2>
<p>Things a busy year buries. Charts and the table show repositories with commits in the chosen time frame; the weeks gone by and your records look at everything. Real work leaves out version bumps, licences, docs and CI, judged by the first line of each commit.</p>

{#if capsules.length}
  <div class="capsules">
    {#each capsules as capsule (capsule.months)}
      <article class="panel">
        <span>{when(capsule.months)}, the week of {formatDay(capsule.day)}</span>
        <strong>{#each capsule.repos.slice(0, 3) as [name], index (name)}{index ? ', ' : ''}{@render repoLink(name)}{/each}{capsule.repos.length > 3 ? ` and ${capsule.repos.length - 3} more` : ''}</strong>
        <p>{plural(capsule.commits, 'commit')}, about {formatHours(capsule.hours)}. The biggest: {@render commitLink(capsule.highlight)}</p>
      </article>
    {/each}
  </div>
{/if}

<div class="activity-grid">
  <ChartPanel wide title="Left behind" subtitle="No real work for over 30 days, most invested hours first. On the right: estimated hours, and time since the last real work."
    option={lifelineOption(left, context.from, context.now)} height={lifelineHeight(left.length)} empty={!left.length} emptyText="Nothing left behind in this time frame. Pick a longer one to look further back."
    onselect={(event) => { if (event.componentType === 'yAxis') context.openRepo(String(event.value)); else context.openRepo(left[(event.value as number[])[1]].repo); }} />

  {#snippet silence()}<ul class="silence" aria-label="Time since the last real work">{#each SILENCE as [, label, color] (label)}<li><i style:background={color}></i>{label}</li>{/each}</ul>{/snippet}
  <ChartPanel wide title="Where your hours sleep" subtitle="Area: estimated hours. Brighter: longer since the last real work." height={420} option={effortOption(timed)} empty={!timed.length} controls={silence}
    onselect={(event) => { if (timed.some((memory) => memory.repo === event.name)) context.openRepo(event.name); }} />

  <ChartPanel title="Waiting for a release" subtitle="Commits since the latest release or tag, and how old that is" height={unreleasedHeight(pending.length)}
    option={unreleasedOption(pending, context.now)} empty={!pending.length} onselect={(event) => open(pending, event)} />
  <ChartPanel title="Worked on together" subtitle="Ribbons join repositories you touched in the same session" height={unreleasedHeight(pending.length) < 440 ? 440 : unreleasedHeight(pending.length)}
    option={togetherOption(pairs, context.colors)} empty={!pairs.length} />

  {#if left.length}
    <section class="panel activity-panel wide">
      <div class="panel-title"><div><h3>Pick up where you left off</h3><span>The last real commit of each repository left behind. Views cover the last 30 days.</span></div></div>
      <div class="scroll memories"><table><thead><tr><th>Repository</th><th>Last real work</th><th>Quiet for</th><th>Est. hours</th><th>Unreleased</th><th>Views</th></tr></thead><tbody>
        {#each left as memory (memory.repo)}<tr>
          <td>{@render repoLink(memory.repo)}</td><td>{@render commitLink(memory.lastWork)}</td><td>{ago(memory.lastWork.time, context.now).replace(' ago', '')}</td><td>{formatHours(memory.hours)}</td>
          <td title={memory.unreleased ? `Since ${memory.unreleased.release}` : undefined}>{memory.unreleased ? whole(memory.unreleased.work) : ''}</td><td>{memory.views ? whole(memory.views) : ''}</td>
        </tr>{/each}
      </tbody></table></div>
    </section>
  {/if}

  {#if records}
    <section class="panel activity-panel wide">
      <div class="panel-title"><div><h3>Your records</h3><span>You and your agents; bots don't compete. Whole history.</span></div></div>
      <dl class="records">
        <div><dt>Longest session</dt><dd>{formatHours(records.longest.hours)}</dd><p>{formatDay(records.longest.start)}, {plural(records.longest.repos.size, 'repo')}</p></div>
        <div><dt>Most repositories in one session</dt><dd>{records.widest.repos.size}</dd><p>{formatDay(records.widest.start)}</p></div>
        <div><dt>Latest night</dt><dd>{formatTime(records.latest.time)}</dd><p>{formatDay(records.latest.time)}, {@render repoLink(records.latest.repo)}</p></div>
        <div><dt>Busiest hour</dt><dd>{plural(records.busiestHour.commits, 'commit')}</dd><p>{formatDay(records.busiestHour.start)}, from {formatTime(records.busiestHour.start)}</p></div>
        {#if records.comeback}<div><dt>Longest comeback</dt><dd>{plural(records.comeback.days, 'day')}</dd><p>{@render repoLink(records.comeback.repo)}, back on {formatDay(records.comeback.back)}</p></div>{/if}
      </dl>
    </section>
  {/if}
</div>
