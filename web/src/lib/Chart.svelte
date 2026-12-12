<script lang="ts">
  import { onMount } from 'svelte';
  import * as echarts from 'echarts';

  interface Props {
    option: echarts.EChartsCoreOption;
    /** Read out instead of the canvas. */
    label: string;
    height?: number;
    onselect?: (event: echarts.ECElementEvent) => void;
  }
  let { option, label, height = 300, onselect }: Props = $props();

  let element: HTMLDivElement;
  let chart = $state.raw<echarts.ECharts>();

  onMount(() => {
    const instance = echarts.init(element, 'dark');
    instance.on('click', (event) => onselect?.(event));
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(element);
    chart = instance;
    return () => { observer.disconnect(); instance.dispose(); };
  });

  // Replaces rather than merges: a filter can remove series.
  $effect(() => { chart?.setOption(option, true); });

  export function png(): string {
    return chart?.getDataURL({ pixelRatio: 2, backgroundColor: '#10161d', excludeComponents: ['dataZoom'] }) ?? '';
  }
</script>

<div bind:this={element} style:height={`${height}px`} role="img" aria-label={label}></div>
