<script lang="ts">
	import { statuses } from "$lib/ws.svelte";
	import { nav } from "$lib/router";
	import { api } from "$lib/api";
	import { Card, CardContent } from "$lib/components/ui/card";
	import { Button } from "$lib/components/ui/button";
	import { Badge } from "$lib/components/ui/badge";
	import { Switch } from "$lib/components/ui/switch";
	import Plus from "@lucide/svelte/icons/plus";
	import Pencil from "@lucide/svelte/icons/pencil";
	import Trash from "@lucide/svelte/icons/trash";

	async function remove(id: string) {
		await api.remove(id);
		const list = await api.list();
		statuses.set(list);
	}

	/// Toggle enabled = visibility on wall (disabled = hidden). Does NOT affect probing.
	async function toggleEnabled(id: string) {
		await api.toggle(id);
		const list = await api.list();
		statuses.set(list);
	}
</script>

<div class="space-y-4">
	<div class="flex items-center gap-3">
		<div class="flex-1">
			<h1 class="tracking-tight text-2xl font-semibold">Targets</h1>
			<p class="text-sm text-muted-foreground">Endpoints probed on the Wall. Toggle visibility, adjust intervals, or add custom targets.</p>
		</div>
		<Button size="sm" onclick={nav("form")}><Plus class="size-4" /> Add</Button>
	</div>

	{#if $statuses.filter((s) => s.target.source === "manual").length === 0}
		<Card>
			<CardContent class="p-6 text-center text-muted-foreground">
				No custom targets yet. Click Add to create one, or enable discovered agents from the Wall.
			</CardContent>
		</Card>
	{:else}
		<div class="grid gap-2">
			{#each $statuses.filter((s) => s.target.source === "manual") as s (s.target.id)}
				<Card class={
					"transition-[box-shadow] duration-200 " +
					(s.target.enabled ? "" : "opacity-60")
				}>
					<CardContent class="flex items-center gap-3 p-4">
						<!-- Left: name + meta -->
						<div class="min-w-0 flex-1">
							<div class="flex items-center gap-2">
								<p class="truncate font-medium">{s.target.providerName} / {s.target.model}</p>
								<Badge variant={s.target.source === "agent" ? "secondary" : "outline"} class="shrink-0 text-xs">
									{s.target.source}
								</Badge>
							</div>
							<p class="truncate text-xs text-muted-foreground">{s.target.baseUrl}</p>
							<p class="mt-0.5 text-xs text-muted-foreground">
								ok: {s.target.onSuccessSec}s · fail: {s.target.onFailSec}s · chart: {s.target.chartPeriod ?? "inherit"}
							</p>
							{#if s.target.paused}
								<p class="mt-0.5 text-xs text-amber-500">paused (not probing)</p>
							{/if}
						</div>
						<!-- Right: controls column -->
						<div class="flex shrink-0 items-center gap-3">
							<div class="flex flex-col items-center gap-1">
								<Switch checked={s.target.enabled} onclick={() => toggleEnabled(s.target.id)} />
								<span class="text-[10px] text-muted-foreground">{s.target.enabled ? "visible" : "hidden"}</span>
							</div>
							<Button size="sm" variant="outline" onclick={nav("form", s.target.id)}>
								<Pencil class="size-3.5" /> Edit
							</Button>
							{#if s.target.source === "manual"}
								<Button size="sm" variant="ghost" onclick={() => remove(s.target.id)}>
									<Trash class="size-3.5" />
								</Button>
							{/if}
						</div>
					</CardContent>
				</Card>
			{/each}
		</div>
	{/if}
</div>
