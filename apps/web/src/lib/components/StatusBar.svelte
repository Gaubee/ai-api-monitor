<script lang="ts">
	/*
	 * StatusBar — sparkline-style health bar chart for a single probe target.
	 *
	 * Intent (orthogonal):
	 *   1. Render bucketized probe history via shadcn-svelte Chart (layerchart)
	 *
	 * Stack: ChartContainer (shadcn) + Chart/Bars (layerchart/svg).
	 * We use the lower-level <Chart> + <Bars> (not the simplified <BarChart>)
	 * because BarChart forces a single c-accessor tied to y, which makes all
	 * bars the same color. Here each bucket's color is driven by its `severity`
	 * through a scaleOrdinal (cDomain=[0..5], cRange=[grey,green,...,red]).
	 *
	 * `bandPadding` switches x to a d3 scaleBand so bars auto-size to the
	 * container — no manual SVG coordinates.
	 */

	import type { Sample, PeriodKey } from "@api-monitor/shared";
	import { bucketizeAt, windowMsFor } from "@api-monitor/shared";
	import { ChartContainer, type ChartConfig } from "$lib/components/ui/chart";
	import { Chart, Bars } from "layerchart/svg";
	import { onDestroy } from "svelte";

	let {
		samples,
		period = "1h" as PeriodKey,
		/// Upper bound of the time window. Defaults to "now"; auto-tracks the
		/// newest sample so newly arrived probes always fall inside the window
		/// (a fixed `now` set at component mount would drop samples that arrive
		/// later, since bucketizeAt ignores t > nowMs).
		now,
	}: { samples: Sample[]; period?: PeriodKey; now?: number } = $props();

	// ── 1Hz 时钟：驱动 chart 时间窗口沿时间线推进 ──
	// 无新数据时，bucketizeAt 的 nowMs 推进让旧的 bucket 滑出窗口、
	// 新的 "no data" bucket 滑入，chart 视觉上保持"活的"。
	// $derived 链条保证：buckets 内容不变时 chartData 不变 → 不重绘。
	let nowTick = $state(Date.now());
	const tickInterval = setInterval(() => (nowTick = Date.now()), 1000);
	onDestroy(() => clearInterval(tickInterval));

	const effectiveNow = $derived(
		now ?? Math.max(nowTick, ...samples.map((s) => s.t)),
	);

	const winMs = $derived(windowMsFor(period, 0, 0));
	const buckets = $derived(bucketizeAt(samples, winMs, effectiveNow));

	const chartData = $derived(
		buckets.map((b, i) => ({
			index: String(i),
			severity: b.severity,
			label: b.label || "no data",
		}))
	);

	const chartConfig = {
		severity: { label: "Status", color: "hsl(var(--primary))" },
	} satisfies ChartConfig;

	// severity -> color (0 = no data, 1+ = escalating severity)
	// cDomain maps each severity value to an index in cRange (scaleOrdinal)
	const cDomain = [0, 1, 2, 3, 4, 5];
	const cRange = [
		"hsl(0 0% 85%)", // 0 no data — faint grey
		"hsl(142 71% 45%)", // 1 ok — green
		"hsl(120 60% 50%)", // 2 ok-ish — brighter green
		"hsl(45 93% 47%)", // 3 slow — amber
		"hsl(25 95% 53%)", // 4 error-ish — orange
		"hsl(0 84% 50%)", // 5 down — red
	];
</script>

<ChartContainer {chartConfig} class="h-10 w-full">
	<Chart
		data={chartData}
		x="index"
		y="severity"
		c="severity"
		{cDomain}
		{cRange}
		yDomain={[0, 5]}
		bandPadding={0.15}
		axis={false}
		grid={false}
		rule={false}
		highlight={false}
		padding={{ left: 0, right: 0, top: 2, bottom: 0 }}
	>
		{#snippet marks()}
			<Bars rounded="top" radius={1} strokeWidth={0} />
		{/snippet}
	</Chart>
</ChartContainer>
<div class="mt-1 flex justify-between text-[10px] text-muted-foreground">
	<span>oldest</span>
	<span>now</span>
</div>
