<script lang="ts" generics="T extends string">
  interface Props { label: string; options: [T, string][]; value: T; onchange: (value: T) => void; }
  let { label, options, value, onchange }: Props = $props();
</script>

<div class="segmented" role="group" aria-label={label}>
  {#each options as [key, name] (key)}<button type="button" class:active={key === value} aria-pressed={key === value} onclick={() => onchange(key)}>{name}</button>{/each}
</div>
