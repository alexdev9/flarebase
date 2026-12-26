/**
 * The ADMIN client for `@flarebase/functions` - deploy functions and manage
 * project env from a server.
 *
 * Targets the CONSOLE's operator proxy (a service key is verified in the
 * console guard and never reaches the agent as a bearer), so it is
 * admin-grade and server-only.
 */

export interface FunctionsAdminOptions {
	/** The console origin - e.g. `https://flarebase.dev`.
	 * Falls back to `FLAREBASE_URL` / `CLOUDFLAREBASE_URL`. */
	url?: string;
	/** Falls back to `FLAREBASE_PROJECT` / `CLOUDFLAREBASE_PROJECT`. */
	projectId?: string;
	/** A service key (`fsb_`, or a legacy `cfbs_`). Falls back to `FLAREBASE_SERVICE_KEY` /
	 * `CLOUDFLAREBASE_SERVICE_KEY`. */
	key?: string;
	fetch?: typeof fetch;
	/** Explicit environment, for Workers - where secrets arrive on `env`. */
	env?: Record<string, string | undefined>;
}

export class FunctionsAdminError extends Error {
	constructor(
		public readonly status: number,
		message: string
	) {
		super(message);
		this.name = 'FunctionsAdminError';
	}
}

export interface FunctionSummary {
	name: string;
	verifyJwt: boolean;
	version: string;
	createdAt: string;
	updatedAt: string;
}

export interface FunctionDetail extends FunctionSummary {
	mainModule: string;
	modules: Record<string, string>;
}

export interface DeployFunctionInput {
	/** One JS module named index.js. */
	code?: string;
	/** Pre-bundled module map (the CLI path). */
	mainModule?: string;
	modules?: Record<string, string>;
	verifyJwt?: boolean;
}

function assertServerOnly(): void {
	if (typeof (globalThis as { document?: unknown }).document !== 'undefined') {
		throw new Error(
			'@flarebase/functions/admin is server-only: it carries a service key, which can deploy ' +
				'and overwrite functions. Never import it into browser code.'
		);
	}
}

export class FunctionsAdmin {
	private readonly origin: string;
	private readonly projectId: string;
	private readonly key: string;
	private readonly fetcher: typeof fetch;

	constructor(options: FunctionsAdminOptions = {}) {
		assertServerOnly();
		const env = options.env ?? (process.env as Record<string, string | undefined>);
		const origin = options.url ?? env.FLAREBASE_URL ?? env.CLOUDFLAREBASE_URL ?? '';
		const projectId =
			options.projectId ?? env.FLAREBASE_PROJECT ?? env.CLOUDFLAREBASE_PROJECT ?? '';
		const key = options.key ?? env.FLAREBASE_SERVICE_KEY ?? env.CLOUDFLAREBASE_SERVICE_KEY ?? '';
		if (!origin || !projectId || !key) {
			throw new FunctionsAdminError(
				0,
				'FunctionsAdmin needs url, projectId, and key (or FLAREBASE_URL / FLAREBASE_PROJECT / FLAREBASE_SERVICE_KEY).'
			);
		}
		this.origin = origin.replace(/\/$/, '');
		this.projectId = projectId;
		this.key = key;
		this.fetcher = options.fetch ?? fetch;
	}

	private url(path: string): string {
		return `${this.origin}/api/projects/${encodeURIComponent(this.projectId)}/functions/admin${path}`;
	}

	private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
		const response = await this.fetcher(this.url(path), {
			...init,
			headers: {
				authorization: `Bearer ${this.key}`,
				...(init.body !== undefined ? { 'content-type': 'application/json' } : {})
			}
		});
		const body = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
		if (!response.ok) {
			throw new FunctionsAdminError(
				response.status,
				body?.error ?? `the console responded ${response.status}`
			);
		}
		return body as T;
	}

	async list(): Promise<FunctionSummary[]> {
		const body = await this.request<{ functions: FunctionSummary[] }>('/functions');
		return body.functions;
	}

	async get(name: string): Promise<FunctionDetail> {
		const body = await this.request<{ function: FunctionDetail }>(
			`/functions/${encodeURIComponent(name)}`
		);
		return body.function;
	}

	async deploy(name: string, input: DeployFunctionInput): Promise<FunctionSummary> {
		const body = await this.request<{ function: FunctionSummary }>(
			`/functions/${encodeURIComponent(name)}`,
			{ method: 'PUT', body: JSON.stringify(input) }
		);
		return body.function;
	}

	async remove(name: string): Promise<void> {
		await this.request(`/functions/${encodeURIComponent(name)}`, { method: 'DELETE' });
	}

	async envList(): Promise<Array<{ key: string; updatedAt: string }>> {
		const body = await this.request<{ env: Array<{ key: string; updatedAt: string }> }>('/env');
		return body.env;
	}

	async envSet(key: string, value: string): Promise<void> {
		await this.request(`/env/${encodeURIComponent(key)}`, {
			method: 'PUT',
			body: JSON.stringify({ value })
		});
	}

	async envRemove(key: string): Promise<void> {
		await this.request(`/env/${encodeURIComponent(key)}`, { method: 'DELETE' });
	}
}
