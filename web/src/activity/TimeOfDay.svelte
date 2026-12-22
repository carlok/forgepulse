<script lang="ts">
  import type { ActivityContext } from './context';
  import ChartPanel from './ChartPanel.svelte';
  import { isWork } from '../lib/activity';
  import { calendarHeight, calendarOption, constellationOption, dayCurveOption, hasDayCurve, hoursOption, sessionOption, starGroups, weekHoursOption } from './rhythm';

  let { context }: { context: ActivityContext } = $props();
  function openCommit({ seriesIndex, dataIndex }: { seriesIndex?: number; dataIndex: number }) {
    const commit = starGroups(context.commits)[seriesIndex ?? -1]?.[1][dataIndex];
    if (commit) window.open(`https://github.com/${commit.repo}/commit/${commit.oid}`, '_blank', 'noopener');
  }
  const noWork = $derived(!context.commits.some(isWork));
</script>

<h2 class="activity-section" id="time">Time of day</h2>
<p>In your local time, from 04:00 to 04:00. Bots run on schedules, so they only count as their own dots and their own line.</p>
<div class="activity-grid">
  <ChartPanel wide title="Every commit" subtitle="One dot each: the date across, the hour down, bigger for more lines. Click one to open it on GitHub." height={420}
    option={constellationOption(context.commits, context.from, context.now)} empty={!context.commits.length} onselect={openCommit} />
  <ChartPanel title="Around the clock" subtitle="Commits an hour on an average day of each kind, smoothed. The area is commits a day." option={dayCurveOption(context.commits, context.from, context.now)} empty={!hasDayCurve(context.commits)} />
  <ChartPanel title="Weekday and hour" subtitle="Commits" option={weekHoursOption(context.commits)} empty={noWork} />
  <ChartPanel wide title="Active and quiet days" subtitle="Commits per day" option={calendarOption(context.commits, context.from, context.now)} height={calendarHeight(context.from, context.now)} empty={noWork} />
  <ChartPanel title={`Estimated hours per ${context.bucket}`} subtitle="Commits under 2 hours apart, plus 30 minutes before the first" option={hoursOption(context.slices, context.buckets, context.bucket)} empty={noWork} />
  <ChartPanel title="Session lengths" subtitle={context.repository ? 'Time given to this repository per session' : 'Number of sessions'} option={sessionOption(context.slices)} empty={noWork} />
</div>
