<script lang="ts">
	/*
	 * TargetCards — the wall: responsive card grid of enabled probe targets.
	 *
	 * Intents (orthogonal):
	 *   1. Card grid with status dot, latency, chart, stats footer
	 *   2. Per-card actions: pause/resume, manual probe (loading), settings dialog
	 *   3. Edit dialog: model + intervals + chart window
	 *   4. Last-probe detail dialog: full request/response for debugging
	 */

	import * as Dialog from "$lib/components/ui/dialog";
	import * as Tooltip from "$lib/components/ui/tooltip";
	import { Button } from "$lib/components/ui/button";
	import { ButtonGroup } from "$lib/components/ui/button-group";
	import { Badge } from "$lib/components/ui/badge";
	import { Card } from "$lib/components/ui/card";
	import { Input } from "$lib/components/ui/input";
	import { Label } from "$lib/components/ui/label";
	import { InputGroup, InputGroupInput, InputGroupButton } from "$lib/components/ui/input-group";
	import StatusBar from "$lib/components/StatusBar.svelte";
	import { statuses, latest, histories, setHistory } from "$lib/ws.svelte";
	import { get } from "svelte/store";
	import { api } from "$lib/api";
	import { toast } from "../toast";
	import Activity from "@lucide/svelte/icons/activity";
	import Pause from "@lucide/svelte/icons/pause";
	import Play from "@lucide/svelte/icons/play";
	import Settings from "@lucide/svelte/icons/settings";
	import FileText from "@lucide/svelte/icons/file-text";
	import type { PeriodKey, ProbeTargetInput, ProbeDetail } from "@api-monitor/shared";
	import type { TargetStatus } from "$lib/api";

	// ── global default period ──
	let globalPeriod = $state<PeriodKey>("1h");
	const periods: PeriodKey[] = ["1h", "3h", "12h", "1d", "3d", "7d"];

	function effectivePeriod(chartPeriod: string): PeriodKey {
		return chartPeriod === "inherit" ? globalPeriod : (chartPeriod as PeriodKey);
	}

	// ── per-card history: seed initial load ──
	// Real-time appends are handled centrally in ws.svelte.ts (WS handler).
	// Here we only fetch the initial history for each target on first render.
	$effect(() => {
		for (const s of $statuses) {
			const id = s.target.id;
			if (get(histories)[id]) continue;
			setHistory(id, { samples: [], loaded: false });
			api.history(id).then((data) => {
				setHistory(id, { samples: data, loaded: true });
			}).catch(() => {
				setHistory(id, { samples: [], loaded: true });
			});
		}
	});

	// ── probe ──
	let probing = $state<Set<string>>(new Set());
	/// Tracks the timestamp of the most recent probe per target, for the
	/// probe-pulse animation. Keyed by targetId, value is the probe `at` ms.
	let pulseAt = $state<Record<string, number>>({});

	// Watch WS latest for new probe results → trigger pulse animation.
	// History appending is handled centrally in ws.svelte.ts; here we only
	// track the pulse trigger for visual feedback.
	latest.subscribe((latestMap) => {
		for (const [id, result] of latestMap) {
			pulseAt = { ...pulseAt, [id]: result.at };
			setTimeout(() => {
				pulseAt = { ...pulseAt, [id]: 0 };
			}, 700);
		}
	});

	async function probe(s: TargetStatus) {
		const id = s.target.id;
		probing = new Set([...Array.from(probing), id]);
		await api.probe(id);
		const label = `${s.target.providerName} / ${s.target.model}`;
		const result = await waitForResult(id, 30_000);
		probing = new Set(Array.from(probing).filter((x) => x !== id));
		if (result === null) toast.error(`${label}: probe timed out`);
		else if (result.ok) toast.success(`${label}: ok (${result.latencyMs} ms)`);
		else toast.error(`${label}: ${result.reason || "failed"}`);
	}

	function waitForResult(id: string, timeoutMs: number): Promise<{ ok: boolean; latencyMs: number; reason: string } | null> {
		const before = get(latest).get(id)?.at ?? 0;
		return new Promise((resolve) => {
			const deadline = Date.now() + timeoutMs;
			const check = () => {
				const l = get(latest).get(id);
				if (l && l.at > before) resolve({ ok: l.ok, latencyMs: l.latencyMs, reason: l.reason });
				else if (Date.now() > deadline) resolve(null);
				else setTimeout(check, 200);
			};
			check();
		});
	}

	async function toggle(id: string) {
		await api.togglePause(id);
		const list = await api.list();
		statuses.set(list);
	}

	// ── edit dialog ──
	let dialogOpen = $state(false);
	let editingId = $state<string | null>(null);
	let dlgModel = $state("");
	let dlgOnSuccessVal = $state(5);
	let dlgOnSuccessUnit = $state<"sec" | "min">("min");
	let dlgOnFailVal = $state(30);
	let dlgOnFailUnit = $state<"sec" | "min">("sec");
	let dlgChartPeriod = $state<string>("inherit");
	const periodOptions = ["inherit", "1h", "3h", "12h", "1d", "3d", "7d"];

	function toSeconds(val: number, unit: "sec" | "min"): number {
		return unit === "min" ? val * 60 : val;
	}
	function fromSeconds(sec: number): { val: number; unit: "sec" | "min" } {
		if (sec >= 60 && sec % 60 === 0) return { val: sec / 60, unit: "min" };
		return { val: sec, unit: "sec" };
	}

	function openDialog(s: TargetStatus) {
		editingId = s.target.id;
		dlgModel = s.target.model;
		const ok = fromSeconds(s.target.onSuccessSec);
		dlgOnSuccessVal = ok.val;
		dlgOnSuccessUnit = ok.unit;
		const fail = fromSeconds(s.target.onFailSec);
		dlgOnFailVal = fail.val;
		dlgOnFailUnit = fail.unit;
		dlgChartPeriod = s.target.chartPeriod ?? "inherit";
		dialogOpen = true;
	}

	async function saveDialog() {
		if (!editingId) return;
		const current = $statuses.find((s) => s.target.id === editingId);
		if (!current) return;
		const input: ProbeTargetInput = {
			source: current.target.source,
			providerName: current.target.providerName,
			baseUrl: current.target.baseUrl,
			apiKey: current.target.apiKey,
			model: dlgModel.trim(),
			onSuccessSec: Math.max(5, Math.min(3600, toSeconds(dlgOnSuccessVal, dlgOnSuccessUnit))),
			onFailSec: Math.max(5, Math.min(3600, toSeconds(dlgOnFailVal, dlgOnFailUnit))),
			enabled: current.target.enabled,
			paused: current.target.paused,
			chartPeriod: dlgChartPeriod,
		};
		await api.update(editingId, input);
		const list = await api.list();
		statuses.set(list);
		dialogOpen = false;
		toast.success("Settings saved");
	}

	// ── last-probe detail dialog ──
	let detailOpen = $state(false);
	let detailLoading = $state(false);
	let detailData = $state<ProbeDetail | null>(null);
	let detailTitle = $state("");

	async function openDetail(s: TargetStatus) {
		detailTitle = `${s.target.providerName} / ${s.target.model}`;
		detailOpen = true;
		detailLoading = true;
		detailData = null;
		try {
			detailData = await api.lastProbe(s.target.id);
		} catch {
			detailData = null;
		}
		detailLoading = false;
	}

	/// Pretty-print JSON body for display; pass-through if not JSON.
	function prettyJson(raw: string): string {
		try { return JSON.stringify(JSON.parse(raw), null, 2); } catch { return raw; }
	}

	/// Human-readable timestamp.
	function fmtTime(ms: number): string {
		return new Date(ms).toLocaleString();
	}

	function statusText(s: TargetStatus): string {
		if (!s.probed) return "—";
		if (!s.lastOk) return "down";
		if (s.lastLatencyMs >= 0) return `${s.lastLatencyMs} ms`;
		return "ok";
	}
</script>

<Tooltip.Provider>
	<div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
		{#each $statuses.filter((s) => s.target.enabled) as s (s.target.id)}
			<Card class={
				"card-enter flex flex-col overflow-hidden transition-[box-shadow,transform] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-[var(--shadow-md)] " +
				(pulseAt[s.target.id] ? "probe-pulse " : "") +
				(s.target.paused
					? "border-l-2 border-l-amber-500/60 bg-amber-500/[0.03]"
					: s.probed && !s.lastOk
						? "border-l-2 border-l-destructive/60 bg-destructive/[0.03]"
						: ""
				)
			}>
				<!-- header -->
				<div class="flex items-start justify-between gap-2 p-4 pb-2">
					<div class="min-w-0 flex-1">
						<div class="flex items-center gap-2">
							<span class="truncate text-sm font-semibold">{s.target.providerName}</span>
							<Badge variant={s.target.source === "agent" ? "secondary" : "outline"} class="shrink-0 text-[10px]">
								{s.target.source}
							</Badge>
						</div>
						<p class="truncate text-xs text-muted-foreground">{s.target.model}</p>
					</div>
					{#if s.target.paused}
						<span class="mt-0.5 size-3 shrink-0 rounded-full bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]" title="paused"></span>
					{:else if s.probed}
						<span class="mt-0.5 size-3 shrink-0 rounded-full {s.lastOk ? 'bg-success shadow-[0_0_8px_rgba(34,197,94,0.4)]' : 'bg-destructive shadow-[0_0_8px_rgba(239,68,68,0.5)]'}"></span>
					{:else}
						<span class="mt-0.5 size-3 shrink-0 rounded-full bg-muted-foreground/40"></span>
					{/if}
				</div>

				<!-- latency + actions -->
				<div class="flex items-center gap-2 px-4 pb-2">
					<span class="text-lg font-bold tracking-tight tabular-nums">{statusText(s)}</span>
					{#if s.target.paused}
						<Badge variant="outline" class="text-[10px] text-amber-500">paused</Badge>
					{/if}
					<div class="ml-auto flex items-center gap-1">
						<Button size="sm" variant="ghost" class="h-7 w-7 p-0" onclick={() => toggle(s.target.id)}>
							{#if !s.target.paused}<Pause class="size-3" />{:else}<Play class="size-3" />{/if}
						</Button>
						<Button size="sm" variant="ghost" class="h-7 w-7 p-0" disabled={probing.has(s.target.id)} onclick={() => probe(s)}>
							<Activity class="size-3 {probing.has(s.target.id) ? 'animate-pulse' : ''}" />
						</Button>
						<Button size="sm" variant="ghost" class="h-7 w-7 p-0" onclick={() => openDetail(s)}>
							<FileText class="size-3" />
						</Button>
						<Button size="sm" variant="ghost" class="h-7 w-7 p-0" onclick={() => openDialog(s)}>
							<Settings class="size-3" />
						</Button>
					</div>
				</div>

				<!-- chart -->
				<div class="flex-1 border-t border-border px-4 py-3">
					{#if !$histories[s.target.id]?.loaded}
						<p class="text-xs text-muted-foreground">Loading…</p>
					{:else if ($histories[s.target.id]?.samples.length ?? 0) === 0}
						<p class="py-3 text-center text-xs text-muted-foreground">No probes yet.</p>
					{:else}
						<StatusBar samples={$histories[s.target.id].samples} period={effectivePeriod(s.target.chartPeriod)} />
						<p class="mt-1 text-right text-[10px] text-muted-foreground">
							{s.target.chartPeriod === "inherit" ? "global " + globalPeriod : s.target.chartPeriod}
						</p>
					{/if}
				</div>

				<!-- stats footer -->
				<div class="grid grid-cols-4 gap-2 border-t border-border px-4 py-2 text-center">
					<div><p class="tracking-tight text-sm font-bold tabular-nums">{s.probeCount}</p><p class="text-[10px] text-muted-foreground">total</p></div>
					<div><p class="tracking-tight text-sm font-bold tabular-nums">{s.consecutiveFailures}</p><p class="text-[10px] text-muted-foreground">streak</p></div>
					<div><p class="tracking-tight text-sm font-bold tabular-nums">{s.target.onSuccessSec}s</p><p class="text-[10px] text-muted-foreground">on ok</p></div>
					<div><p class="tracking-tight text-sm font-bold tabular-nums">{s.target.onFailSec}s</p><p class="text-[10px] text-muted-foreground">on fail</p></div>
				</div>
			</Card>
		{/each}
	</div>

	<!-- global period -->
	<div class="mt-4 flex items-center gap-2">
		<span class="text-xs text-muted-foreground">Global Window</span>
		<ButtonGroup>
			{#each periods as p (p)}
				<Button size="sm" class="h-6 px-2 text-xs" variant={globalPeriod === p ? "default" : "outline"} onclick={() => (globalPeriod = p)}>{p}</Button>
			{/each}
		</ButtonGroup>
	</div>
</Tooltip.Provider>

<!-- Edit Dialog -->
<Dialog.Root bind:open={dialogOpen}>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header>
			<Dialog.Title>Edit Target</Dialog.Title>
			<Dialog.Description>Configure model, intervals, and chart window.</Dialog.Description>
		</Dialog.Header>
		<div class="space-y-4 py-2">
			<div class="grid gap-2">
				<Label for="dlg-model">Model</Label>
				<Input id="dlg-model" bind:value={dlgModel} placeholder="gpt-4o-mini" />
			</div>
			<div class="grid gap-2">
				<Label>On Success Interval</Label>
				<InputGroup>
					<InputGroupInput type="number" min="1" bind:value={dlgOnSuccessVal} />
					<InputGroupButton variant={dlgOnSuccessUnit === "sec" ? "default" : "outline"} onclick={() => (dlgOnSuccessUnit = "sec")}>sec</InputGroupButton>
					<InputGroupButton variant={dlgOnSuccessUnit === "min" ? "default" : "outline"} onclick={() => (dlgOnSuccessUnit = "min")}>min</InputGroupButton>
				</InputGroup>
			</div>
			<div class="grid gap-2">
				<Label>On Fail Interval</Label>
				<InputGroup>
					<InputGroupInput type="number" min="1" bind:value={dlgOnFailVal} />
					<InputGroupButton variant={dlgOnFailUnit === "sec" ? "default" : "outline"} onclick={() => (dlgOnFailUnit = "sec")}>sec</InputGroupButton>
					<InputGroupButton variant={dlgOnFailUnit === "min" ? "default" : "outline"} onclick={() => (dlgOnFailUnit = "min")}>min</InputGroupButton>
				</InputGroup>
			</div>
			<div class="grid gap-2">
				<Label>Chart Time Window</Label>
				<div class="flex flex-wrap gap-1">
					{#each periodOptions as p (p)}
						<Button size="sm" class="h-6 px-2 text-xs" variant={dlgChartPeriod === p ? "default" : "outline"} onclick={() => (dlgChartPeriod = p)}>
							{p === "inherit" ? "Inherit Global" : p}
						</Button>
					{/each}
				</div>
			</div>
		</div>
		<Dialog.Footer>
			<Button variant="ghost" onclick={() => (dialogOpen = false)}>Cancel</Button>
			<Button onclick={saveDialog}>Save</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>

<!-- Last Probe Detail Dialog -->
<Dialog.Root bind:open={detailOpen}>
	<Dialog.Content class="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
		<Dialog.Header>
			<Dialog.Title>Last Probe Detail</Dialog.Title>
			<Dialog.Description>{detailTitle}</Dialog.Description>
		</Dialog.Header>

		{#if detailLoading}
			<p class="py-8 text-center text-sm text-muted-foreground">Loading…</p>
		{:else if !detailData}
			<p class="py-8 text-center text-sm text-muted-foreground">No probe data yet.</p>
		{:else}
			<div class="space-y-3 py-2">
				<!-- summary -->
				<div class="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
					<div>
						<p class="text-[10px] uppercase text-muted-foreground">Status</p>
						<p class="font-bold {detailData.ok ? 'text-success' : 'text-destructive'}">{detailData.status || "—"}</p>
					</div>
					<div>
						<p class="text-[10px] uppercase text-muted-foreground">Latency</p>
						<p class="font-bold tabular-nums">{detailData.latencyMs} ms</p>
					</div>
					<div>
						<p class="text-[10px] uppercase text-muted-foreground">Result</p>
						<p class="font-bold">{detailData.ok ? "ok" : detailData.reason || "failed"}</p>
					</div>
					<div>
						<p class="text-[10px] uppercase text-muted-foreground">At</p>
						<p class="text-xs">{fmtTime(detailData.at)}</p>
					</div>
				</div>

				<!-- request URL + method -->
				<div>
					<p class="mb-1 text-[10px] uppercase text-muted-foreground">Request</p>
					<pre class="scrollbar-thin scrollbar-track-transparent scrollbar-thumb-[color-mix(in_srgb,currentColor,transparent)] overflow-x-auto rounded-lg bg-muted p-3 text-xs"><span class="font-bold text-primary">{detailData.method}</span> {detailData.url}</pre>
				</div>

				<!-- request headers -->
				<div>
					<p class="mb-1 text-[10px] uppercase text-muted-foreground">Request Headers</p>
					<pre class="scrollbar-thin scrollbar-track-transparent scrollbar-thumb-[color-mix(in_srgb,currentColor,transparent)] max-h-32 overflow-auto rounded-lg bg-muted p-3 text-xs">{Object.entries(detailData.requestHeaders).map(([k, v]) => `${k}: ${v}`).join("\n")}</pre>
				</div>

				<!-- request body -->
				<div>
					<p class="mb-1 text-[10px] uppercase text-muted-foreground">Request Body</p>
					<pre class="scrollbar-thin scrollbar-track-transparent scrollbar-thumb-[color-mix(in_srgb,currentColor,transparent)] overflow-x-auto rounded-lg bg-muted p-3 text-xs">{prettyJson(detailData.requestBody)}</pre>
				</div>

				<!-- response body -->
				<div>
					<p class="mb-1 text-[10px] uppercase text-muted-foreground">Response Body</p>
					<pre class="scrollbar-thin scrollbar-track-transparent scrollbar-thumb-[color-mix(in_srgb,currentColor,transparent)] max-h-64 overflow-auto rounded-lg bg-muted p-3 text-xs">{prettyJson(detailData.responseBody)}</pre>
				</div>
			</div>
		{/if}

		<Dialog.Footer>
			<Button variant="ghost" onclick={() => (detailOpen = false)}>Close</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
