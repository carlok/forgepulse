<script lang="ts">
  import type { ActivityContext } from './context';
  import ChartPanel from './ChartPanel.svelte';
  import { attentionOption, bandwidth, densityOption, ridgeHeight, ridgeOption } from './rhythm';
  import { DAY } from '../lib/activity';
  import { plural } from './style';

  let { context, names }: { context: ActivityContext; names: string[] } = $props();
  const smoothing = $derived(`smoothed with a Gaussian of ${plural(Math.round(bandwidth(context.from, context.now) / DAY), 'day')}`);
</script>

<h2 class="activity-section" id="density">Density</h2>
<div class="activity-grid">
  {#if context.repository}
    <ChartPanel wide title="Commit density" subtitle={`Commits a week, ${smoothing}`} option={densityOption(context.commits, context.from, context.now)} empty={!context.commits.length} />
  {:else}
    <ChartPanel wide title="Commit density by repository" subtitle={`Commits a week, ${smoothing}. Each curve is scaled to its own peak, given on the right.`}
      option={ridgeOption(names, context.commits, context.from, context.now)} height={ridgeHeight(names.length)} empty={!names.length}
      onselect={(event) => context.openRepo(event.componentType === 'yAxis' ? String(event.value) : names[event.dataIndex])} />
  {/if}
  <ChartPanel wide title="Commits against views and clones" subtitle={`Per ${context.bucket}, each with its own scale`} height={350}
    option={attentionOption(context.commits, context.repos, context.buckets, context.bucket)} empty={!context.commits.length} />
</div>
