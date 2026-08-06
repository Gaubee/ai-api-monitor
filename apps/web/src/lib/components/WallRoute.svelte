<script lang="ts">
	import { statuses } from "$lib/ws.svelte";
	import { nav } from "$lib/router";
	import { Card, CardContent } from "$lib/components/ui/card";
	import TargetCards from "$lib/components/TargetCards.svelte";
</script>

{#if $statuses.length === 0}
	<Card>
		<CardContent class="p-6 text-center text-muted-foreground">
			No targets configured. Click <button class="text-primary underline" onclick={nav("config")}>Configure</button> to add one.
		</CardContent>
	</Card>
{:else}
	<TargetCards />
{/if}
