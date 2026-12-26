<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import type { FunctionDetail, FunctionSummary } from '$lib/agents';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import * as Card from '$lib/components/ui/card';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Switch } from '$lib/components/ui/switch';
	import { Textarea } from '$lib/components/ui/textarea';
	import { LoaderCircle, Plus, Trash2, TriangleAlert } from '@lucide/svelte';

	let { data } = $props();

	const projectId = $derived(data.projectId);
	const overview = $derived(data.overview);
	const adminBase = $derived(`/api/projects/${projectId}/functions/admin`);

	let selected = $state<string | null>(null);
	let name = $state('');
	let code = $state('Deno.serve(async (req) => {\n  return Response.json({ ok: true });\n});\n');
	let verifyJwt = $state(true);
	let busy = $state(false);
	let error = $state('');
	let notice = $state('');

	let envKey = $state('');
	let envValue = $state('');

	async function errorOf(response: Response, fallback: string): Promise<string> {
		const body = (await response.json().catch(() => null)) as { error?: string } | null;
		return body?.error ?? fallback;
	}

	async function selectFunction(fn: FunctionSummary) {
		error = '';
		notice = '';
		selected = fn.name;
		name = fn.name;
		verifyJwt = fn.verifyJwt;
		busy = true;
		const response = await fetch(`${adminBase}/functions/${encodeURIComponent(fn.name)}`);
		busy = false;
		if (!response.ok) {
			error = await errorOf(response, 'could not load the function');
			return;
		}
		const body = (await response.json()) as { function: FunctionDetail };
		code =
			body.function.modules[body.function.mainModule] ??
			Object.values(body.function.modules)[0] ??
			'';
	}

	function newFunction() {
		selected = null;
		name = '';
		code = 'Deno.serve(async (req) => {\n  return Response.json({ ok: true });\n});\n';
		verifyJwt = true;
		error = '';
		notice = '';
	}

	async function deploy() {
		error = '';
		notice = '';
		if (!name.trim()) {
			error = 'give the function a name';
			return;
		}
		busy = true;
		const response = await fetch(`${adminBase}/functions/${encodeURIComponent(name.trim())}`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ code, verifyJwt })
		});
		busy = false;
		if (!response.ok) {
			error = await errorOf(response, 'deploy failed');
			return;
		}
		selected = name.trim();
		notice = `deployed ${name.trim()}`;
		await invalidateAll();
	}

	async function removeFunction(fnName: string) {
		error = '';
		notice = '';
		busy = true;
		const response = await fetch(`${adminBase}/functions/${encodeURIComponent(fnName)}`, {
			method: 'DELETE'
		});
		busy = false;
		if (!response.ok) {
			error = await errorOf(response, 'delete failed');
			return;
		}
		if (selected === fnName) newFunction();
		notice = `deleted ${fnName}`;
		await invalidateAll();
	}

	async function setEnv() {
		error = '';
		notice = '';
		if (!envKey.trim()) {
			error = 'give the env var a key';
			return;
		}
		busy = true;
		const response = await fetch(`${adminBase}/env/${encodeURIComponent(envKey.trim())}`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ value: envValue })
		});
		busy = false;
		if (!response.ok) {
			error = await errorOf(response, 'could not set the env var');
			return;
		}
		envKey = '';
		envValue = '';
		notice = 'env saved';
		await invalidateAll();
	}

	async function removeEnv(key: string) {
		error = '';
		notice = '';
		busy = true;
		const response = await fetch(`${adminBase}/env/${encodeURIComponent(key)}`, {
			method: 'DELETE'
		});
		busy = false;
		if (!response.ok) {
			error = await errorOf(response, 'could not remove the env var');
			return;
		}
		await invalidateAll();
	}
</script>

<div
	class="mx-auto max-w-7xl space-y-5 px-3 py-5 sm:space-y-6 sm:px-6 sm:py-8"
	data-testid="functions-page"
>
	<div class="flex items-start justify-between gap-4">
		<div>
			<h1 class="text-2xl font-semibold">Functions</h1>
			<p class="text-sm text-muted-foreground">
				Deploy JavaScript bundles on Cloudflare Dynamic Workers and invoke them over HTTP. Each
				function sees the project env as <code>Deno.env.get("KEY")</code>.
			</p>
		</div>
		{#if !overview.demo}
			<Button variant="outline" data-testid="new-function" onclick={newFunction}>
				<Plus class="size-4" /> New function
			</Button>
		{/if}
	</div>

	{#if overview.demo}
		<div class="rounded-md border p-3 text-sm" data-testid="functions-demo">
			Functions are not available on demo projects - create a real project to deploy and invoke
			them.
		</div>
	{/if}

	{#if !overview.configured && !overview.demo}
		<div
			class="flex items-start gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
			data-testid="functions-not-configured"
		>
			<TriangleAlert class="mt-0.5 size-4 shrink-0 text-destructive" />
			<div>
				This deployment has no Worker Loader binding. Dynamic Workers require the Cloudflare Workers <strong
					>Paid</strong
				>
				plan and <code>"worker_loaders": [&#123;"binding": "LOADER"&#125;]</code>
				in the agent's wrangler config.
			</div>
		</div>
	{/if}

	{#if error}
		<div
			class="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
			data-testid="functions-error"
		>
			{error}
		</div>
	{/if}
	{#if notice}
		<div class="rounded-md border p-3 text-sm" data-testid="functions-notice">{notice}</div>
	{/if}

	{#if !overview.demo}
		<div class="grid gap-5 lg:grid-cols-[240px_minmax(0,1fr)] lg:items-start lg:gap-6">
			<Card.Root>
				<Card.Header>
					<Card.Title class="text-base">Deployed</Card.Title>
				</Card.Header>
				<Card.Content class="flex flex-col gap-1" data-testid="function-list">
					{#if overview.functions.length === 0}
						<p class="text-sm text-muted-foreground">No functions yet.</p>
					{/if}
					{#each overview.functions as fn (fn.name)}
						<div class="flex items-center justify-between gap-2">
							<button
								type="button"
								class="flex-1 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted {selected ===
								fn.name
									? 'bg-muted font-medium'
									: ''}"
								data-testid={`function-row-${fn.name}`}
								onclick={() => selectFunction(fn)}
							>
								{fn.name}
							</button>
							<Button
								size="icon"
								variant="ghost"
								aria-label={`Delete ${fn.name}`}
								data-testid={`delete-function-${fn.name}`}
								onclick={() => removeFunction(fn.name)}
							>
								<Trash2 class="size-4" />
							</Button>
						</div>
					{/each}
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header>
					<Card.Title class="text-base">{selected ? `Edit ${selected}` : 'New function'}</Card.Title
					>
				</Card.Header>
				<Card.Content class="flex flex-col gap-4">
					<div class="grid gap-2">
						<Label for="function-name">Name</Label>
						<Input
							id="function-name"
							data-testid="function-name"
							placeholder="food-analyze"
							bind:value={name}
						/>
					</div>
					<div class="flex items-center gap-3">
						<Switch
							id="function-verify-jwt"
							data-testid="function-verify-jwt"
							bind:checked={verifyJwt}
						/>
						<Label for="function-verify-jwt">
							Require project JWT (turn off for webhooks that verify their own signature)
						</Label>
					</div>
					<div class="grid gap-2">
						<Label for="function-code">Code</Label>
						<Textarea
							id="function-code"
							data-testid="function-code"
							class="min-h-72 font-mono text-xs"
							bind:value={code}
						/>
						<p class="text-xs text-muted-foreground">
							Plain JS (one module) or <code>export default &#123; fetch &#125;</code> — use the CLI to
							bundle TypeScript and npm dependencies.
						</p>
					</div>
					<div class="flex items-center gap-2">
						<Button data-testid="deploy-function" disabled={busy} onclick={deploy}>
							{#if busy}<LoaderCircle class="size-4 animate-spin" />{/if}
							Deploy
						</Button>
						{#if selected}
							<Badge variant="secondary"
								>v {overview.functions.find((f) => f.name === selected)?.version.slice(0, 8)}</Badge
							>
						{/if}
					</div>
				</Card.Content>
			</Card.Root>
		</div>

		<Card.Root>
			<Card.Header>
				<Card.Title class="text-base">Project env</Card.Title>
			</Card.Header>
			<Card.Content class="flex flex-col gap-3">
				<p class="text-sm text-muted-foreground">
					Shared by every function. Values are write-only here — set or replace a key, then it is
					readable inside functions as <code>Deno.env.get(KEY)</code>.
				</p>
				<div class="flex flex-wrap items-end gap-2">
					<div class="grid gap-1">
						<Label for="env-key">Key</Label>
						<Input id="env-key" data-testid="env-key" placeholder="llm_key" bind:value={envKey} />
					</div>
					<div class="grid flex-1 gap-1">
						<Label for="env-value">Value</Label>
						<Input id="env-value" data-testid="env-value" type="password" bind:value={envValue} />
					</div>
					<Button data-testid="env-set" disabled={busy} onclick={setEnv}>Set</Button>
				</div>
				<div class="flex flex-col gap-1" data-testid="env-list">
					{#if overview.env.length === 0}
						<p class="text-sm text-muted-foreground">No env vars yet.</p>
					{/if}
					{#each overview.env as item (item.key)}
						<div class="flex items-center justify-between gap-2 rounded-md border px-3 py-1.5">
							<span class="font-mono text-sm" data-testid={`env-row-${item.key}`}>{item.key}</span>
							<Button
								size="icon"
								variant="ghost"
								aria-label={`Remove ${item.key}`}
								data-testid={`env-remove-${item.key}`}
								onclick={() => removeEnv(item.key)}
							>
								<Trash2 class="size-4" />
							</Button>
						</div>
					{/each}
				</div>
			</Card.Content>
		</Card.Root>
	{/if}
</div>
