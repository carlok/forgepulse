<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { ECElementEvent, EChartsCoreOption } from 'echarts';
  import { ImageDown } from '@lucide/svelte';
  import Chart from '../lib/Chart.svelte';
  import { downloadFile } from '../lib/charts';

  interface Props {
    title: string;
    subtitle: string;
    option: EChartsCoreOption;
    height?: number;
    wide?: boolean;
    /** Shown instead of the chart when the current filters leave nothing to draw. */
    empty?: boolean;
    emptyText?: string;
    onselect?: (event: ECElementEvent) => void;
    controls?: Snippet;
  }
  let { title, subtitle, option, height, wide = false, empty = false, emptyText = 'Nothing to show for these filters.', onselect, controls }: Props = $props();

  let chart = $state<Chart>();
  const filename = $derived(`forgepulse-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`);
</script>

<section class="panel activity-panel" class:wide>
  <div class="panel-title">
    <div><h3>{title}</h3><span>{subtitle}</span></div>
    <div class="panel-actions">
      {@render controls?.()}
      {#if !empty}<button type="button" class="button chart-csv" title="Save this chart as an image" aria-label={`Save ${title} as PNG`} onclick={() => downloadFile(chart?.png() ?? '', filename)}><ImageDown size={14} />PNG</button>{/if}
    </div>
  </div>
  {#if empty}<p class="activity-empty">{emptyText}</p>
  {:else}<div class="activity-chart"><Chart bind:this={chart} {option} {height} {onselect} label={`${title}. ${subtitle}`} /></div>{/if}
</section>
