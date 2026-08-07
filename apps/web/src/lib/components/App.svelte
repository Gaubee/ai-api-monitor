<script lang="ts">
	import { readRoute, nav } from "$lib/router";
	import { statuses, connected, connect, recoveries, failures, notifyEnabled, setNotifyEnabled } from "$lib/ws.svelte";
	import { Button } from "$lib/components/ui/button";
	import WallRoute from "$lib/components/WallRoute.svelte";
	import ConfigRoute from "$lib/components/ConfigRoute.svelte";
	import EndpointForm from "$lib/components/EndpointForm.svelte";
	import Sun from "@lucide/svelte/icons/sun";
	import Moon from "@lucide/svelte/icons/moon";
	import Bell from "@lucide/svelte/icons/bell";
	import BellOff from "@lucide/svelte/icons/bell-off";
	import { toggleMode } from "mode-watcher";
	import { writable, get } from "svelte/store";
	import { toast } from "../toast";

	const route = readRoute();
	const loaded = writable(false);
	const errorMsg = writable("");

	// 连接 WS 订阅 wall 投影：连接后自动推送全量状态快照。
	connect();
	// 投影到达后标记 loaded。首个 wall 投影快照可能 targets 为空（合法），
	// 所以用 connected + 首次 statuses 写入双重判断。
	// 兜底：若 WS 不可用，5s 后强制 loaded（离线降级）。
	let loadedTimer = setTimeout(() => loaded.set(true), 5000);
	let projectionReceived = false;
	statuses.subscribe((list) => {
		if (!projectionReceived && list.length >= 0 && $connected) {
			projectionReceived = true;
			clearTimeout(loadedTimer);
			loaded.set(true);
		}
	});

	let okCount = $derived($statuses.filter((s) => s.probed && s.lastOk).length);
	let totalCount = $derived($statuses.length);

	// Recovery notification (down→ok): toast only. Sound is played by the daemon.
	$effect(() => {
		const ev = $recoveries;
		if (!ev) return;
		if (!get(notifyEnabled)) return;
		toast.success(`✅ Recovered: ${ev.providerName} / ${ev.model}`);
	});

	// Failure notification (ok→down): toast only. Sound is played by the daemon.
	$effect(() => {
		const ev = $failures;
		if (!ev) return;
		if (!get(notifyEnabled)) return;
		toast.error(`🔴 Down: ${ev.providerName} / ${ev.model}`);
	});

	function toggleNotify() {
		setNotifyEnabled(!get(notifyEnabled));
	}
</script>

<div class="min-h-screen bg-background text-foreground">
	<header class="material-blur sticky top-0 z-50 border-b border-border/40 px-6 py-3 backdrop-blur-xl backdrop-saturate-150" style="background-color: var(--material-bg);">
		<div class="mx-auto flex max-w-5xl items-center gap-3">
			<!-- Logo: always clickable back to wall -->
			<button class="text-lg font-bold tracking-tight transition-opacity duration-150 hover:opacity-80" onclick={nav("wall")}>API Monitor</button>
			<span class="text-sm tabular-nums text-muted-foreground">{okCount}/{totalCount} ok</span>
			<!-- WS connection indicator: green dot = live push connected -->
			<span class="inline-flex items-center gap-1 text-xs text-muted-foreground" title={$connected ? "Live" : "Reconnecting…"}>
				<span class="size-2 rounded-full {$connected ? 'bg-success shadow-[0_0_6px_rgba(34,197,94,0.5)]' : 'animate-pulse bg-amber-500'}"></span>
				{$connected ? "live" : "…"}
			</span>
			<span class="ml-auto inline-flex items-center gap-2">
				{#if route.name === "wall"}
					<Button size="sm" variant="secondary" onclick={nav("config")}>Configure</Button>
				{:else}
					<Button size="sm" variant="ghost" onclick={nav("wall")}>← Back to Wall</Button>
				{/if}
				<!-- Recovery notification toggle: bell icon, highlights when enabled -->
				<Button
					size="sm"
					variant={$notifyEnabled ? "default" : "ghost"}
					onclick={toggleNotify}
					title={$notifyEnabled ? "Notifications on (sound on recovery)" : "Notifications off"}
				>
					{#if $notifyEnabled}
						<Bell class="size-4" />
					{:else}
						<BellOff class="size-4" />
					{/if}
				</Button>
				<Button size="sm" variant="ghost" onclick={toggleMode}>
					<Sun class="size-4 dark:hidden" />
					<Moon class="hidden size-4 dark:block" />
				</Button>
			</span>
		</div>
	</header>

	<main class="mx-auto max-w-5xl p-6">
		{#if !$loaded}
			<p class="text-muted-foreground">Loading…</p>
		{:else if $errorMsg}
			<p class="text-destructive">Failed to load: {$errorMsg}</p>
		{:else if route.name === "wall"}
			<WallRoute />
		{:else if route.name === "config"}
			<ConfigRoute />
		{:else if route.name === "form"}
			<EndpointForm editId={route.id} />
			{/if}
		</main>
	</div>
