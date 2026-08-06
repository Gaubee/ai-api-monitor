<script lang="ts">
	import { nav } from "$lib/router";
	import { monitor } from "$lib/ws.svelte";
	import { api } from "$lib/api";
	import { Card, CardContent, CardHeader, CardTitle } from "$lib/components/ui/card";
	import { Button } from "$lib/components/ui/button";
	import { ButtonGroup } from "$lib/components/ui/button-group";
	import StatusBar from "$lib/components/StatusBar.svelte";
	import ChevronLeft from "@lucide/svelte/icons/chevron-left";
	import type { PeriodKey, Sample } from "@api-monitor/shared";
	import { writable, type Writable } from "svelte/store";
	import { onMount } from "svelte";

	let { endpointId }: { endpointId: number } = $props();

	const samples: Writable<Sample[]> = writable([]);
	const loaded = writable(false);
	const histError = writable("");

	onMount(() => {
		api.history(endpointId).then((data) => {
			samples.set(data);
			loaded.set(true);
		}).catch((e) => {
			histError.set(String(e));
			loaded.set(true);
		});
	});

	const status = monitor.statuses.find((s) => s.endpoint.id === endpointId);
	let period = $state<PeriodKey>("1h");
	const periods: PeriodKey[] = ["1h", "3h", "12h", "1d", "3d", "7d"];
</script>

<div class="space-y-4">
	<div class="flex items-center gap-3">
		<Button size="sm" variant="ghost" onclick={nav("wall")}><ChevronLeft class="size-4" /> Back</Button>
		<h1 class="flex-1 text-xl font-bold">{status?.endpoint.name ?? `#${endpointId}`}</h1>
		{#if status?.probed}
			<span class="text-sm tabular-nums text-muted-foreground">
				{#if status.lastOk}
					{#if status.lastLatencyMs >= 0}{status.lastLatencyMs} ms{:else}ok{/if}
				{:else}down{/if}
			</span>
		{:else}<span class="text-sm text-muted-foreground">—</span>{/if}
	</div>

	<Card>
		<CardHeader class="pb-2">
			<div class="flex items-center justify-between">
				<CardTitle class="text-base">History</CardTitle>
				<ButtonGroup>
					{#each periods as p (p)}
						<Button size="sm" variant={period === p ? "default" : "outline"} onclick={() => (period = p)}>{p}</Button>
					{/each}
				</ButtonGroup>
			</div>
		</CardHeader>
		<CardContent>
			{#if !$loaded}
				<p class="text-sm text-muted-foreground">Loading history…</p>
			{:else if $histError}
				<p class="text-sm text-destructive">Failed to load history.</p>
			{:else if $samples.length === 0}
				<p class="py-8 text-center text-sm text-muted-foreground">No probes yet.</p>
			{:else}
				<StatusBar samples={$samples} {period} />
			{/if}
		</CardContent>
	</Card>

	{#if status}
		<Card>
			<CardContent class="grid grid-cols-3 gap-4 p-4 text-center">
				<div><p class="text-2xl font-bold tabular-nums">{status.probeCount}</p><p class="text-xs text-muted-foreground">total probes</p></div>
				<div><p class="text-2xl font-bold tabular-nums">{status.consecutiveFailures}</p><p class="text-xs text-muted-foreground">fail streak</p></div>
				<div><p class="text-2xl font-bold tabular-nums">{status.lastLatencyMs >= 0 ? status.lastLatencyMs : "—"}</p><p class="text-xs text-muted-foreground">last latency (ms)</p></div>
			</CardContent>
		</Card>
	{/if}
</div>
