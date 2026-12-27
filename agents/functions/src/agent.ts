import * as Sentry from '@sentry/cloudflare';
import { Agent, type AgentContext } from 'agents';
import { asc, eq } from 'drizzle-orm';
import { drizzle, type DrizzleSqliteDODatabase } from 'drizzle-orm/durable-sqlite';
import { migrate } from 'drizzle-orm/durable-sqlite/migrator';
import * as schema from './db/schema.js';
import { functionEnv, functions, type FunctionRecord } from './db/schema.js';
import { drainUnusedBody } from './http.js';
import { verifyProjectJwt } from './jwt.js';
import migrations from './migrations.js';
import { buildEntryModules, ENTRY_MODULE } from './prelude.js';
import {
	DEMO_PROJECT_PATTERN,
	envKeySchema,
	envValueSchema,
	functionDeployInputSchema,
	functionEnvSetInputSchema,
	functionNameSchema,
	projectIdSchema,
	type FunctionDeployInput
} from './schemas.js';
import { codeVersion, workerCacheId } from './version.js';

/**
 * FlarebaseFunctionsAgent - one Durable Object per project: the function
 * registry, project env, and the invoke path. Each invoke resolves the
 * function bundle + env, derives a stable cache id from their content hash,
 * and runs it through `env.LOADER.get(id, cb)`.
 *
 * NEVER `LOADER.load()`: it creates (and bills) a new Dynamic Worker per call.
 * `get()` caches isolates by id, so identical code + env stays one creation.
 *
 * ponytail: one DO per project means the platform's 10-concurrent-Dynamic-
 * Workers-per-DO-I/O-context ceiling is the project's concurrency cap. Shard
 * the DO per function (or per region) if that becomes the limit.
 */

/** Compatibility date for the loaded function Workers. */
export const FUNCTIONS_COMPAT_DATE = '2026-07-10';

export interface FunctionsAgentState {
	projectId: string;
	provisionedAt: string | null;
}

function toSummary(row: FunctionRecord) {
	return {
		name: row.name,
		verifyJwt: row.verifyJwt,
		version: row.version,
		createdAt: row.createdAt.toISOString(),
		updatedAt: row.updatedAt.toISOString()
	};
}

function toDetail(row: FunctionRecord) {
	return { ...toSummary(row), mainModule: row.mainModule, modules: row.modules };
}

interface LoopbackExports {
	FunctionBackground(options: { props: Record<string, unknown> }): Fetcher;
}

interface BackgroundTracker {
	active: number;
	responseDone: boolean;
	resolve: () => void;
}

export class FlarebaseFunctionsAgent extends Agent<Env, FunctionsAgentState> {
	initialState: FunctionsAgentState = {
		projectId: '',
		provisionedAt: null
	};

	db: DrizzleSqliteDODatabase<typeof schema>;

	constructor(ctx: AgentContext, env: Env) {
		super(ctx, env);
		this.db = drizzle(ctx.storage, { schema });
	}

	async onStart(): Promise<void> {
		// Idempotent - drizzle tracks applied migrations in its own table.
		await migrate(this.db, migrations);
		if (!this.state.projectId) {
			this.setState({
				...this.state,
				projectId: this.name,
				provisionedAt: new Date().toISOString()
			});
		}
	}

	/**
	 * Erase fan-in target (`DELETE /internal/projects/:id`). Drops every row;
	 * a re-minted project id revives THIS Durable Object, so nothing may
	 * survive.
	 */
	async destroy(): Promise<void> {
		await this.db.delete(functions);
		await this.db.delete(functionEnv);
		this.setState({
			...this.initialState,
			projectId: this.name,
			provisionedAt: new Date().toISOString()
		});
	}

	// -------------------------------------------------------------------
	// HTTP surface

	async onRequest(request: Request): Promise<Response> {
		try {
			const response = await this.routeRequest(request);
			await drainUnusedBody(request);
			return response;
		} catch (error) {
			// The Agents SDK's own _tryCatch converts handler exceptions into a
			// bare 500 before Sentry's DO instrumentation sees them - capture the
			// real stack first, then let the SDK answer.
			Sentry.captureException(error);
			throw error;
		}
	}

	private async routeRequest(request: Request): Promise<Response> {
		if (!projectIdSchema.safeParse(this.name).success) {
			return Response.json({ error: 'invalid project id' }, { status: 400 });
		}
		const url = new URL(request.url);
		const subPath = url.pathname.match(/\/agents\/[^/]+\/[^/]+(\/.*)?$/)?.[1] ?? '/';

		// Demo projects get an empty read-only overview (the console page renders
		// a notice instead of a 502), and every other route refuses: anonymous
		// demo ids must never spend Dynamic Worker creations.
		if (DEMO_PROJECT_PATTERN.test(this.name)) {
			if (subPath === '/functions/overview' && request.method === 'GET') {
				return Response.json({
					projectId: this.name,
					provisionedAt: this.state.provisionedAt,
					functions: [],
					env: [],
					configured: Boolean(this.env.LOADER),
					demo: true
				});
			}
			return Response.json(
				{
					error: 'functions are not available on demo projects - create a real project to use them'
				},
				{ status: 403 }
			);
		}

		if (subPath === '/functions/overview' && request.method === 'GET') {
			return Response.json(await this.getOverview());
		}
		if (subPath === '/functions/admin/functions' && request.method === 'GET') {
			const rows = await this.db.select().from(functions).orderBy(asc(functions.name));
			return Response.json({ functions: rows.map(toSummary) });
		}

		const envRoute = subPath.match(/^\/functions\/admin\/env(?:\/([^/]+))?$/);
		if (envRoute) {
			if (envRoute[1] === undefined && request.method === 'GET') return this.listEnv();
			if (envRoute[1] !== undefined) {
				const key = decodeURIComponent(envRoute[1]);
				if (!envKeySchema.safeParse(key).success) {
					return Response.json({ error: 'invalid env key' }, { status: 400 });
				}
				if (request.method === 'PUT') return this.putEnv(key, request);
				if (request.method === 'DELETE') return this.deleteEnv(key);
			}
			return Response.json({ error: 'method not allowed' }, { status: 405 });
		}

		const adminRoute = subPath.match(/^\/functions\/admin\/functions\/([^/]+)$/);
		if (adminRoute) {
			const name = decodeURIComponent(adminRoute[1]);
			if (!functionNameSchema.safeParse(name).success) {
				return Response.json(
					{ error: 'function names are 1-48 lowercase letters, digits, and dashes' },
					{ status: 400 }
				);
			}
			if (request.method === 'GET') return this.getFunction(name);
			if (request.method === 'PUT') return this.deployFunction(name, request);
			if (request.method === 'DELETE') return this.deleteFunction(name);
			return Response.json({ error: 'method not allowed' }, { status: 405 });
		}

		const invokeRoute = subPath.match(/^\/functions\/([^/]+)$/);
		if (invokeRoute) {
			const name = decodeURIComponent(invokeRoute[1]);
			if (!functionNameSchema.safeParse(name).success) {
				return Response.json({ error: 'invalid function name' }, { status: 400 });
			}
			return this.invoke(name, request);
		}

		return Response.json({ error: 'not found' }, { status: 404 });
	}

	async getOverview(): Promise<Record<string, unknown>> {
		const rows = await this.db.select().from(functions).orderBy(asc(functions.name));
		const envRows = await this.db.select().from(functionEnv).orderBy(asc(functionEnv.key));
		return {
			projectId: this.name,
			provisionedAt: this.state.provisionedAt,
			functions: rows.map(toSummary),
			env: envRows.map((row) => ({ key: row.key, updatedAt: row.updatedAt.toISOString() })),
			// Honest config report: Dynamic Workers need the Worker Loader
			// binding (and the Workers Paid plan behind it).
			configured: Boolean(this.env.LOADER)
		};
	}

	// -------------------------------------------------------------------
	// Operator plane (console guard / service binding only)

	private async getFunction(name: string): Promise<Response> {
		const [row] = await this.db.select().from(functions).where(eq(functions.name, name)).limit(1);
		if (!row) return Response.json({ error: 'no such function' }, { status: 404 });
		return Response.json({ function: toDetail(row) });
	}

	private async deployFunction(name: string, request: Request): Promise<Response> {
		const body = await request.json().catch(() => null);
		const parsed = functionDeployInputSchema.safeParse(body);
		if (!parsed.success) {
			return Response.json(
				{ error: parsed.error.issues[0]?.message ?? 'invalid function deploy body' },
				{ status: 400 }
			);
		}
		const input: FunctionDeployInput = parsed.data;
		const mainModule = input.modules ? (input.mainModule ?? 'index.js') : 'index.js';
		const modules = input.modules ?? { 'index.js': input.code as string };
		const version = await codeVersion(mainModule, modules);

		const [existing] = await this.db
			.select()
			.from(functions)
			.where(eq(functions.name, name))
			.limit(1);
		const now = new Date();
		const verifyJwt = input.verifyJwt ?? existing?.verifyJwt ?? true;

		await this.db
			.insert(functions)
			.values({
				name,
				mainModule,
				modules,
				verifyJwt,
				version,
				createdAt: existing?.createdAt ?? now,
				updatedAt: now
			})
			.onConflictDoUpdate({
				target: functions.name,
				set: { mainModule, modules, verifyJwt, version, updatedAt: now }
			});

		const [row] = await this.db.select().from(functions).where(eq(functions.name, name)).limit(1);
		return Response.json({ function: toSummary(row as FunctionRecord) });
	}

	private async deleteFunction(name: string): Promise<Response> {
		const deleted = await this.db.delete(functions).where(eq(functions.name, name)).returning();
		if (!deleted.length) return Response.json({ error: 'no such function' }, { status: 404 });
		return Response.json({ deleted: true });
	}

	private async listEnv(): Promise<Response> {
		const rows = await this.db.select().from(functionEnv).orderBy(asc(functionEnv.key));
		return Response.json({
			env: rows.map((row) => ({ key: row.key, updatedAt: row.updatedAt.toISOString() }))
		});
	}

	private async putEnv(key: string, request: Request): Promise<Response> {
		const body = await request.json().catch(() => null);
		const parsed = functionEnvSetInputSchema.safeParse(body);
		if (!parsed.success) {
			return Response.json({ error: 'invalid env value' }, { status: 400 });
		}
		const now = new Date();
		await this.db
			.insert(functionEnv)
			.values({ key, value: parsed.data.value, updatedAt: now })
			.onConflictDoUpdate({
				target: functionEnv.key,
				set: { value: parsed.data.value, updatedAt: now }
			});
		return Response.json({ key, updatedAt: now.toISOString() });
	}

	private async deleteEnv(key: string): Promise<Response> {
		const deleted = await this.db.delete(functionEnv).where(eq(functionEnv.key, key)).returning();
		if (!deleted.length) return Response.json({ error: 'no such env key' }, { status: 404 });
		return Response.json({ deleted: true });
	}

	// -------------------------------------------------------------------
	// Background work held open across the response (EdgeRuntime.waitUntil)

	private trackers = new Map<string, BackgroundTracker>();
	private bgTokenInvoke = new Map<number, string>();
	private nextBgToken = 1;

	/**
	 * Registers a wait on the DO's OWN fetch context. That is what keeps the
	 * dynamic worker alive after its response head is returned: a dynamic
	 * worker's `ctx.waitUntil` is dropped when the parent returns and survives
	 * while the parent's `ctx.waitUntil` is pending (verified in workerd).
	 */
	private createTracker(invokeId: string): BackgroundTracker {
		const done = Promise.withResolvers<void>();
		const tracker: BackgroundTracker = {
			active: 0,
			responseDone: false,
			resolve: () => {
				this.trackers.delete(invokeId);
				done.resolve();
			}
		};
		this.trackers.set(invokeId, tracker);
		this.ctx.waitUntil(done.promise);
		return tracker;
	}

	private maybeResolveTracker(tracker: BackgroundTracker): void {
		if (tracker.responseDone && tracker.active === 0) tracker.resolve();
	}

	/** Called through the `__bg` loopback capability by EdgeRuntime.waitUntil. */
	backgroundBegin(invokeId: string): number {
		const tracker = this.trackers.get(invokeId);
		if (!tracker) return 0;
		const token = this.nextBgToken++;
		tracker.active += 1;
		this.bgTokenInvoke.set(token, invokeId);
		return token;
	}

	backgroundEnd(token: number): void {
		const invokeId = this.bgTokenInvoke.get(token);
		if (invokeId === undefined) return;
		this.bgTokenInvoke.delete(token);
		const tracker = this.trackers.get(invokeId);
		if (!tracker) return;
		tracker.active = Math.max(tracker.active - 1, 0);
		this.maybeResolveTracker(tracker);
	}

	/** Marks the response body as done, so the waitUntil can release. */
	private trackResponse(tracker: BackgroundTracker, response: Response): Response {
		if (!response.body) {
			tracker.responseDone = true;
			this.maybeResolveTracker(tracker);
			return response;
		}
		const { readable, writable } = new TransformStream();
		void response.body
			.pipeTo(writable)
			.catch(() => undefined)
			.finally(() => {
				tracker.responseDone = true;
				this.maybeResolveTracker(tracker);
			});
		return new Response(readable, {
			status: response.status,
			statusText: response.statusText,
			headers: response.headers
		});
	}

	// -------------------------------------------------------------------
	// Public invoke path

	private async invoke(name: string, request: Request): Promise<Response> {
		const [row] = await this.db.select().from(functions).where(eq(functions.name, name)).limit(1);
		if (!row) return Response.json({ error: 'no such function' }, { status: 404 });

		if (row.verifyJwt) {
			const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
			if (!token) return Response.json({ error: 'unauthorized' }, { status: 401 });
			const verified = await verifyProjectJwt(this.env, this.name, token);
			if (!verified.ok) {
				if (verified.code === 'not-configured') {
					return Response.json(
						{ error: 'authentication is not configured for this deployment' },
						{ status: 503 }
					);
				}
				return Response.json({ error: 'unauthorized' }, { status: 401 });
			}
		}

		const loader = this.env.LOADER;
		if (!loader) {
			return Response.json(
				{ error: 'functions are not configured - this deployment has no Worker Loader binding' },
				{ status: 503 }
			);
		}

		const envRows = await this.db.select().from(functionEnv);
		const envVars: Record<string, string> = {};
		for (const envRow of envRows) {
			if (envValueSchema.safeParse(envRow.value).success) envVars[envRow.key] = envRow.value;
		}

		// Stable cache id: same code + env -> same isolate, one Dynamic Worker
		// creation (never load(), which bills per invocation).
		const cacheId = await workerCacheId(this.name, name, row.version, envVars);
		const invokeId = crypto.randomUUID();
		const tracker = this.createTracker(invokeId);
		// The loopback carries ONLY the project id: `env` is part of the cached
		// WorkerCode, so anything per-invoke baked in here would be the first
		// invoke's value for the life of the isolate. The invoke id rides the
		// forwarded request instead (see `x-flarebase-invoke` below).
		const background = (
			this.ctx as unknown as { exports: LoopbackExports }
		).exports.FunctionBackground({
			props: { projectId: this.name }
		});

		const worker = loader.get(cacheId, () => ({
			compatibilityDate: FUNCTIONS_COMPAT_DATE,
			compatibilityFlags: ['nodejs_compat'],
			mainModule: ENTRY_MODULE,
			modules: buildEntryModules(row.mainModule, row.modules),
			env: {
				...envVars,
				FLAREBASE_PROJECT_ID: this.name,
				FLAREBASE_FUNCTION_NAME: name,
				__bg: background
			}
		}));

		const url = new URL(request.url);
		const headers = new Headers(request.headers);
		// Let the runtime set the length from the buffered body.
		headers.delete('content-length');
		// Per-request invoke id for `EdgeRuntime.waitUntil` attribution. Set (not
		// appended) so a caller cannot spoof another invoke's tracker; the prelude
		// strips it before the user handler sees the request. Safe to re-wrap the
		// request in the prelude because this one is synthetic (no `cf` to lose).
		headers.set('x-flarebase-invoke', invokeId);
		const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
		const forwarded = new Request(
			`https://function.flarebase.local/${encodeURIComponent(name)}${url.search}`,
			{
				method: request.method,
				headers,
				body: hasBody ? await request.arrayBuffer() : undefined
			}
		);

		try {
			const response = await worker.getEntrypoint().fetch(forwarded);
			return this.trackResponse(tracker, response);
		} catch (error) {
			// A throwing function is routine: release the waitUntil and the
			// tracker, or every failed invoke leaks one and pins the DO.
			tracker.responseDone = true;
			this.maybeResolveTracker(tracker);
			throw error;
		}
	}
}
