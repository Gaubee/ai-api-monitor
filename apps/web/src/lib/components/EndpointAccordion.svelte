<script lang="ts">
	import * as Accordion from "$lib/components/ui/accordion";
	import * as Tooltip from "$lib/components/ui/tooltip";
	import { Button } from "$lib/components/ui/button";
	import { ButtonGroup } from "$lib/components/ui/button-group";
	import { Badge } from "$lib/components/ui/badge";
	import { Card } from "$lib/components/ui/card";
	import StatusBar from "$lib/components/StatusBar.svelte";
	import { monitor } from "$lib/ws.svelte";
	import { api } from "$lib/api";
	import { nav } from "$lib/router";
	import Activity from "@lucide/svelte/icons/activity";
	import Pause from "@lucide/svelte/icons/pause";
	import Play from "@lucide/svelte/icons/play";
	import type { PeriodKey, Sample } from "@api-monitor/shared";
	import type { TargetStatus } from "$lib/api";
	import { toast } from "$lib/toast";
	import Loader2 from "@lucide/svelte/icons/loader-circle";

	interface LoadedHistory {
		samples: Sample[];
		loaded: boolean;
		error: string;
	}

	let period = $state<PeriodKey>("1h");
	const periods: PeriodKey[] = ["1h", "3h", "12h", "1d", "3d", "7d"];
	const histories = $state<Record<string, LoadedHistory>>({});
	let probing = $state<Set<string>>(new Set());

	async function onAccordionChange(value: string | undefined) {
		if (!value) return;
		if (histories[value]) return;
		histories[value] = { samples: [], loaded: false, error: "" };
		try {
			const data = await api.history(value);
			histories[value] = { samples: data, loaded: true, error: "" };
		} catch (e) {
			histories[value] = { samples: [], loaded: true, error: String(e) };
		}
	}

	function statusText(s: TargetStatus): string {
		if (!s.probed) return "—";
		if (!s.lastOk) return "down";
		if (s.lastLatencyMs >= 0) return `${s.lastLatencyMs} ms`;
		return "ok";
	}

	async function probe(s: TargetStatus) {
		const id = s.target.id;
		// Svelte 5 $state: reassign the whole Set to trigger reactivity.
		const next = new Set(Array.from(probing));
		next.add(id);
		probing = next;

		await api.probe(id);

		// Wait for the WS result (or timeout after 30s).
		const label = `${s.target.providerName} / ${s.target.model}`;
		const result = await waitForResult(id, 30_000);
		const done = new Set(probing);
		done.delete(id);
		probing = done;

		if (result === null) {
			toast.error(`${label}: probe timed out`);
		} else if (result.ok) {
			toast.success(`${label}: ok (${result.latencyMs} ms)`);
		} else {
			toast.error(`${label}: ${result.reason || "failed"}`);
		}
	}

	/// Wait for the WS store to receive a fresh probe-result for this target.
	function waitForResult(id: string, timeoutMs: number): Promise<{ ok: boolean; latencyMs: number; reason: string } | null> {
		const before = monitor.latest.get(id)?.at ?? 0;
		return new Promise((resolve) => {
			const deadline = Date.now() + timeoutMs;
			const check = () => {
				const latest = monitor.latest.get(id);
				if (latest && latest.at > before) {
					resolve({ ok: latest.ok, latencyMs: latest.latencyMs, reason: latest.reason });
				} else if (Date.now() > deadline) {
					resolve(null);
				} else {
					setTimeout(check, 200);
				}
			};
			check();
		});
	}

	async function toggle(id: string) {
		await api.toggle(id);
		const list = await api.list();
		monitor.statuses = list;
	}
</script>

<Tooltip.Provider>
	<Accordion.Root type="multiple" class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" onValueChange={onAccordionChange}>
		{#each monitor.statuses as s (s.target.id)}
			<Card class="overflow-hidden">
				<Accordion.Item value={s.target.id} class="border-0">
					<!-- Card header: always visible -->
					<Accordion.Trigger class="block w-full p-4 text-left hover:bg-accent/50 hover:no-underline">
						<div class="flex items-start justify-between gap-2">
							<div class="min-w-0 flex-1">
								<div class="flex items-center gap-2">
									<span class="truncate text-sm font-semibold">{s.target.providerName}</span>
									<Badge variant={s.target.source === "codex" ? "secondary" : "outline"} class="shrink-0 text-[10px]">
										{s.target.source}
									</Badge>
								</div>
								<p class="truncate text-xs text-muted-foreground">{s.target.model}</p>
							</div>
							<!-- status dot -->
							{#if !s.target.enabled}
								<span class="mt-0.5 size-2.5 shrink-0 rounded-full bg-muted-foreground"></span>
							{:else if s.probed}
								{#if s.lastOk}
									<span class="mt-0.5 size-2.5 shrink-0 rounded-full bg-success"></span>
								{:else}
									<span class="mt-0.5 size-2.5 shrink-0 rounded-full bg-destructive"></span>
								{/if}
							{:else}
								<span class="mt-0.5 size-2.5 shrink-0 rounded-full bg-muted-foreground/40"></span>
							{/if}
						</div>
						<div class="mt-2 flex items-center gap-2">
							<span class="text-lg font-bold tabular-nums">{statusText(s)}</span>
							{#if !s.target.enabled}
								<Badge variant="outline" class="text-[10px]">paused</Badge>
							{/if}
						</div>
					</Accordion.Trigger>

					<!-- Card actions row -->
					<div class="flex items-center gap-1 border-t border-border px-4 py-2">
						<Button size="sm" variant="ghost" class="h-7 px-2 text-xs" onclick={(e) => { e.stopPropagation(); toggle(s.target.id); }}>
							{#if s.target.enabled}
								<Pause class="size-3" /> Pause
							{:else}
								<Play class="size-3" /> Resume
							{/if}
						</Button>
						<Button size="sm" variant="ghost" class="h-7 px-2 text-xs" disabled={probing.has(s.target.id)} onclick={(e) => { e.stopPropagation(); probe(s); }}>
							{#if probing.has(s.target.id)}
								<Loader2 class="size-3 animate-spin" /> Probing…
							{:else}
								<Activity class="size-3" /> Probe
							{/if}
						</Button>
					</div>

					<!-- Expandable detail -->
					<Accordion.Content>
						<div class="space-y-3 p-4 pt-2">
							<!-- period selector -->
							<div class="flex flex-wrap items-center gap-1">
								<span class="mr-1 text-xs text-muted-foreground">Window</span>
								<ButtonGroup>
									{#each periods as p (p)}
										<Button size="sm" class="h-6 px-2 text-xs" variant={period === p ? "default" : "outline"} onclick={() => (period = p)}>
											{p}
										</Button>
									{/each}
								</ButtonGroup>
							</div>

							<!-- status chart -->
							{#if histories[s.target.id]?.error}
								<p class="text-xs text-destructive">Failed to load history.</p>
							{:else if !histories[s.target.id]?.loaded}
								<p class="text-xs text-muted-foreground">Loading…</p>
							{:else if histories[s.target.id]?.samples.length === 0}
								<p class="py-2 text-center text-xs text-muted-foreground">No probes yet.</p>
							{:else}
								<StatusBar samples={histories[s.target.id].samples} {period} />
							{/if}

							<!-- stats -->
							<div class="grid grid-cols-4 gap-2 text-center">
								<div>
									<p class="text-base font-bold tabular-nums">{s.probeCount}</p>
									<p class="text-[10px] text-muted-foreground">total</p>
								</div>
								<div>
									<p class="text-base font-bold tabular-nums">{s.consecutiveFailures}</p>
									<p class="text-[10px] text-muted-foreground">streak</p>
								</div>
								<div>
									<p class="text-base font-bold tabular-nums">{s.target.onSuccessSec}s</p>
									<p class="text-[10px] text-muted-foreground">on ok</p>
								</div>
								<div>
									<p class="text-base font-bold tabular-nums">{s.target.onFailSec}s</p>
									<p class="text-[10px] text-muted-foreground">on fail</p>
								</div>
							</div>
						</div>
					</Accordion.Content>
				</Accordion.Item>
			</Card>
		{/each}
	</Accordion.Root>
</Tooltip.Provider>
