<script lang="ts">
	/*
	 * EndpointForm — create or edit a probe target.
	 *
	 * Apple Design principles applied:
	 *   - Simplicity: progressive disclosure — show common path first,
	 *     advanced config (intervals, chart window) below the fold.
	 *   - Wayfinding: clear title + context + back navigation.
	 *   - Grouping & mapping: fields are grouped by concern (identity →
	 *     connection → schedule), controls sit next to what they affect.
	 *   - Feedback: inline validation (Save disabled until required fields
	 *     are filled), loading state on save.
	 *   - Craft: consistent spacing, tracking-tight headings, shadow depth.
	 */

	import { go, nav } from "$lib/router";
	import { statuses, agentProviders as agentProvidersStore } from "$lib/ws.svelte";
	import { api } from "$lib/api";
	import { Card } from "$lib/components/ui/card";
	import { Button } from "$lib/components/ui/button";
	import { Input } from "$lib/components/ui/input";
	import { Label } from "$lib/components/ui/label";
	import { Badge } from "$lib/components/ui/badge";
	import { InputGroup, InputGroupInput, InputGroupButton } from "$lib/components/ui/input-group";
	import * as Command from "$lib/components/ui/command";
	import * as Popover from "$lib/components/ui/popover";
	import { cn, maskApiKey, hostFromUrl } from "$lib/utils";
	import ChevronLeft from "@lucide/svelte/icons/chevron-left";
	import ChevronsUpDown from "@lucide/svelte/icons/chevrons-up-down";
	import Check from "@lucide/svelte/icons/check";
	import {
		STANDARD_LIST,
		inferStandard,
		type ProbeTargetInput,
		type AgentProvider,
		type Standard,
	} from "@api-monitor/shared";

	let { editId = undefined }: { editId?: string } = $props();

	const editing = $derived(editId !== undefined ? $statuses.find((s) => s.target.id === editId)?.target : undefined);
	const isReadOnly = $derived(!!editing && editing.source !== "manual");

	// ── form state ──
	type SourceType = "manual" | "agent";
	let source = $state<SourceType>("manual");
	let providerName = $state("");
	let baseUrl = $state("https://api.openai.com/v1");
	let apiKey = $state("");
	let model = $state("");
	let standard = $state<Standard>("openai-responses");
	let onSuccessVal = $state(5);
	let onSuccessUnit = $state<"sec" | "min">("min");
	let onFailVal = $state(30);
	let onFailUnit = $state<"sec" | "min">("sec");
	let chartPeriod = $state<string>("inherit");
	const periodOptions = ["inherit", "1h", "3h", "12h", "1d", "3d", "7d"];

	// ── discovered providers：从 wall 投影读取（实时同步，替代 api.agents() HTTP 拉）──
	let agentProviders = $derived($agentProvidersStore as AgentProvider[]);

	// ── backfill from editing target ──
	let formPopulated = $state(false);
	$effect(() => {
		if (formPopulated || !editing) return;
		source = editing.source as SourceType;
		providerName = editing.providerName;
		baseUrl = editing.baseUrl;
		apiKey = editing.apiKey;
		model = editing.model;
		standard = editing.standard;
		const ok = fromSeconds(editing.onSuccessSec);
		onSuccessVal = ok.val; onSuccessUnit = ok.unit;
		const fail = fromSeconds(editing.onFailSec);
		onFailVal = fail.val; onFailUnit = fail.unit;
		chartPeriod = editing.chartPeriod ?? "inherit";
		formPopulated = true;
	});

	// ── provider combobox：直接从 WS 投影派生，无需缓存（Command 自带模糊匹配）──
	const providerList = $derived(agentProviders);
	const selectedProvider = $derived(providerList.find((p) => providerValue(p) === providerName) ?? null);
	let providerOpen = $state(false);

	/// provider 的唯一标识。同名 provider（如 z.ai 国内/国际镜像）用 baseUrl 消歧。
	function providerValue(p: AgentProvider): string {
		return `${p.agentName}/${p.name}/${p.baseUrl}`;
	}

	// Model suggestions: computed from providerName + loaded agent providers.
	const availableModels = $derived.by(() => {
		if (source !== "agent") return [];
		const found = agentProviders.find((p) => providerValue(p) === providerName);
		return found?.models ?? [];
	});

	// 选 agent provider 时自动预填推断的 standard（kind + agentId 双重推断）。
	$effect(() => {
		if (source !== "agent") return;
		const found = agentProviders.find((p) => providerValue(p) === providerName);
		if (found) standard = inferStandard(found.kind, found.agentId);
	});

	// ── helpers ──
	function toSeconds(val: number, unit: "sec" | "min"): number {
		return unit === "min" ? val * 60 : val;
	}
	function fromSeconds(sec: number): { val: number; unit: "sec" | "min" } {
		if (sec >= 60 && sec % 60 === 0) return { val: sec / 60, unit: "min" };
		return { val: sec, unit: "sec" };
	}

	const input = $derived<ProbeTargetInput>({
		source,
		providerName: providerName.trim(),
		baseUrl: baseUrl.trim(),
		apiKey: apiKey.trim(),
		model: model.trim(),
		standard,
		onSuccessSec: Math.max(5, Math.min(3600, toSeconds(onSuccessVal, onSuccessUnit))),
		onFailSec: Math.max(5, Math.min(3600, toSeconds(onFailVal, onFailUnit))),
		enabled: editing?.enabled ?? true,
		paused: editing?.paused ?? false,
		chartPeriod: chartPeriod as ProbeTargetInput["chartPeriod"],
	});

	const canSave = $derived(providerName.trim().length > 0 && model.trim().length > 0);
	let saving = $state(false);
	let error = $state("");

	async function save() {
		saving = true;
		error = "";
		try {
			if (editId !== undefined) await api.update(editId, input);
			else await api.create(input);
			go("config");
		} catch (e) {
			error = e instanceof Error ? e.message : String(e);
			saving = false;
		}
	}

</script>

<div class="mx-auto max-w-lg space-y-5">
	<!-- header -->
	<div class="flex items-center gap-2">
		<Button size="icon-sm" variant="ghost" onclick={nav("config")} title="Back to Targets">
			<ChevronLeft class="size-4" />
		</Button>
		<div class="flex-1">
			<h1 class="tracking-tight text-2xl font-semibold">
				{editId !== undefined ? "Edit Target" : "New Target"}
			</h1>
			<p class="text-sm text-muted-foreground">
				{editId !== undefined ? "Adjust model, intervals, or chart window." : "Configure an endpoint to monitor."}
			</p>
		</div>
		{#if editing}<Badge variant="secondary">{editing.source}</Badge>{/if}
	</div>

	<!-- ── Section: Identity ── -->
	{#if !editId}
		<div class="space-y-3">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Source</p>
			<div class="grid grid-cols-2 gap-2">
				{#each [["manual", "Manual", "Custom endpoint"], ["agent", "Agent", "Auto-discovered (Codex, Claude Code, ZCode…)"]] as [val, label, desc] (val)}
					<button
						class="rounded-xl border p-3 text-left transition-all duration-200 ease-out active:scale-[0.97] {source === val ? 'border-primary bg-primary/5 shadow-[var(--shadow-sm)]' : 'border-border hover:border-foreground/20'}"
						onclick={() => { source = val as SourceType; providerName = ""; model = ""; }}
					>
						<p class="text-sm font-medium">{label}</p>
						<p class="mt-0.5 text-xs text-muted-foreground">{desc}</p>
					</button>
				{/each}
			</div>
		</div>
	{/if}

	<Card class="space-y-5 p-5">
		<!-- ── Provider ── -->
		<div class="space-y-1.5">
			<Label for="provider">Provider</Label>
			{#if source === "agent" && !editId}
				<Popover.Root bind:open={providerOpen}>
					<Popover.Trigger class="w-full">
						<Button
							variant="outline"
							class="h-auto w-full justify-between py-2 font-normal"
							role="combobox"
							aria-expanded={providerOpen}
						>
							{#if selectedProvider}
								<span class="flex items-center gap-2 truncate">
									<span class="truncate">{selectedProvider.agentName} / {selectedProvider.name}</span>
									{#if selectedProvider.kind}
										<Badge variant="secondary" class="shrink-0 text-[10px]">{selectedProvider.kind}</Badge>
									{/if}
								</span>
							{:else}
								<span class="text-muted-foreground">
									{providerList.length === 0 ? "Loading agent providers…" : "Select a provider…"}
								</span>
							{/if}
							<ChevronsUpDown class="size-4 shrink-0 opacity-50" />
						</Button>
					</Popover.Trigger>
					<Popover.Content class="w-(--bits-anchor-width) p-0" align="start">
						<Command.Root>
							<Command.Input placeholder="Search provider, URL, or type…" />
							<Command.List class="max-h-72">
								<Command.Empty>
									{providerList.length === 0 ? "Loading…" : "No provider found."}
								</Command.Empty>
								<Command.Group>
									{#each providerList as p, i (`${p.agentId}/${p.name}/${i}`)}
										{@const value = providerValue(p)}
										<Command.Item
											value={`${p.agentName} ${p.name} ${p.baseUrl} ${p.kind ?? ""}`}
											onSelect={() => {
												providerName = value;
												providerOpen = false;
											}}
											class="flex flex-col items-stretch gap-0.5 py-2"
										>
											<div class="flex items-center justify-between gap-2">
												<span class="flex items-center gap-1.5 text-sm font-medium">
													<Check
														class={cn("size-3.5", selectedProvider === p ? "opacity-100" : "opacity-0")}
													/>
													{p.agentName} / {p.name}
												</span>
												{#if p.kind}
													<Badge variant="secondary" class="shrink-0 text-[10px]">{p.kind}</Badge>
												{/if}
											</div>
											<div class="flex items-center gap-1.5 pl-5 text-xs text-muted-foreground">
												<span class="truncate">{hostFromUrl(p.baseUrl)}</span>
												{#if p.apiKey}
													<span class="shrink-0 font-mono opacity-70">{maskApiKey(p.apiKey)}</span>
												{/if}
												{#if p.models.length > 0}
													<span class="shrink-0 opacity-50">{p.models.length} models</span>
												{/if}
											</div>
										</Command.Item>
									{/each}
								</Command.Group>
							</Command.List>
						</Command.Root>
					</Popover.Content>
				</Popover.Root>
			{:else}
				<Input id="provider" bind:value={providerName} placeholder="My-OpenAI" disabled={isReadOnly} />
			{/if}
		</div>

		<!-- ── Connection (manual only) ── -->
		{#if source === "manual"}
			<div class="space-y-1.5">
				<Label for="baseUrl">Base URL</Label>
				<Input id="baseUrl" bind:value={baseUrl} placeholder="https://api.openai.com/v1" />
			</div>
			<div class="space-y-1.5">
				<Label for="apiKey">API Key</Label>
				<Input id="apiKey" type="password" bind:value={apiKey} placeholder="sk-..." />
			</div>
		{/if}

		<!-- ── Model ── -->
		<div class="space-y-1.5">
			<Label for="model">Model</Label>
			<Input
				id="model"
				bind:value={model}
				placeholder="gpt-4o-mini"
				list={availableModels.length > 0 ? "model-list" : undefined}
			/>
			{#if availableModels.length > 0}
				<datalist id="model-list">
					{#each availableModels as m, mi (mi + "_" + m)}
						<option value={m} />
					{/each}
				</datalist>
				<p class="text-xs text-muted-foreground">Suggested models — click to use:</p>
				<div class="flex flex-wrap gap-1">
					{#each [...new Set(availableModels)].slice(0, 6) as m (m)}
						<button
							class="rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground active:scale-[0.97]"
							onclick={() => (model = m)}
						>
							{m}
						</button>
					{/each}
				</div>
			{/if}
		</div>

		<!-- ── Schedule ── -->
		<div class="space-y-3 border-t border-border/60 pt-4">
			<p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">Schedule</p>
			<div class="grid grid-cols-2 gap-3">
				<div class="space-y-1.5">
					<Label>On Success</Label>
					<InputGroup>
						<InputGroupInput type="number" min="1" bind:value={onSuccessVal} />
						<InputGroupButton variant={onSuccessUnit === "sec" ? "default" : "outline"} onclick={() => (onSuccessUnit = "sec")}>sec</InputGroupButton>
						<InputGroupButton variant={onSuccessUnit === "min" ? "default" : "outline"} onclick={() => (onSuccessUnit = "min")}>min</InputGroupButton>
					</InputGroup>
				</div>
				<div class="space-y-1.5">
					<Label>On Fail</Label>
					<InputGroup>
						<InputGroupInput type="number" min="1" bind:value={onFailVal} />
						<InputGroupButton variant={onFailUnit === "sec" ? "default" : "outline"} onclick={() => (onFailUnit = "sec")}>sec</InputGroupButton>
						<InputGroupButton variant={onFailUnit === "min" ? "default" : "outline"} onclick={() => (onFailUnit = "min")}>min</InputGroupButton>
					</InputGroup>
				</div>
			</div>
		</div>

		<!-- ── Standard (协议标准) ── -->
		<div class="space-y-2 border-t border-border/60 pt-4">
			<Label>API Standard</Label>
			<div class="flex flex-wrap gap-1">
				{#each STANDARD_LIST as s (s.value)}
					<Button
						size="sm"
						class="h-7 px-2.5 text-xs"
						variant={standard === s.value ? "default" : "outline"}
						onclick={() => (standard = s.value)}
					>
						{s.label}
					</Button>
				{/each}
			</div>
			<p class="text-xs text-muted-foreground">
				Determines the probe endpoint, request shape, and auth scheme. Agent providers auto-infer this from their config; override if needed.
			</p>
		</div>

		<!-- ── Chart window ── -->
		<div class="space-y-2 border-t border-border/60 pt-4">
			<Label>Chart Time Window</Label>
			<div class="flex flex-wrap gap-1">
				{#each periodOptions as p (p)}
					<Button
						size="sm"
						class="h-7 px-2.5 text-xs"
						variant={chartPeriod === p ? "default" : "outline"}
						onclick={() => (chartPeriod = p)}
					>
						{p === "inherit" ? "Inherit Global" : p}
					</Button>
				{/each}
			</div>
		</div>

		<!-- ── Error ── -->
		{#if error}
			<p class="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
		{/if}
	</Card>

	<!-- ── Actions ── -->
	<div class="flex justify-end gap-2">
		<Button variant="ghost" onclick={nav("config")}>Cancel</Button>
		<Button disabled={!canSave || saving} onclick={save}>
			{saving ? "Saving…" : editId !== undefined ? "Save Changes" : "Create Target"}
		</Button>
	</div>
</div>
