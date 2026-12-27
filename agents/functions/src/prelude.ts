/**
 * The entry module wrapped around every function bundle.
 *
 * Supabase-style edge functions call `Deno.serve(handler)` at module scope and
 * read `Deno.env.get(...)` (sometimes at module top level, e.g. a webhook
 * secret). A Dynamic Worker exposes neither Deno nor a top-level `env`, so the
 * entry shim:
 *
 * - installs `Deno.env.get` / `Deno.env.has` / `Deno.env.toObject` and
 *   `Deno.serve` (capturing the handler) BEFORE the user module is imported
 *   - imports the user module lazily on the first request, after globals exist,
 *     so module-scope `Deno.env.get` sees the project's env
 *   - installs `EdgeRuntime.waitUntil` backed by the host's `__bg` loopback
 *     capability: a dynamic worker's own `ctx.waitUntil` is dropped when the
 *     parent returns, and survives while the parent's `ctx.waitUntil` is
 *     pending (verified in workerd) - `__bg.begin()/end()` is what holds it
 *   - reads the per-request invoke id from the `x-flarebase-invoke` header
 *     (stripped before the user handler runs) and keeps it, plus the request
 *     ctx, in an AsyncLocalStorage: the loader caches `env` by cache id, so an
 *     invoke id baked into `env` would be the first invoke's forever
 *   - accepts a Workers-style `export default { fetch }` module as well
 *
 * Pure module (no Workers imports) so node:test runs it directly. The generated
 * entry shim imports `node:async_hooks` for its AsyncLocalStorage, so the
 * dynamic Worker must be loaded with the `nodejs_compat` compatibility flag.
 */

export const ENTRY_MODULE = '__flarebase_entry.js';
export const USER_MAIN_MODULE = '__user_main.js';

export const PRELUDE_SOURCE = `// __flarebase_entry.js - generated entry shim; do not edit.
import { AsyncLocalStorage } from 'node:async_hooks';

let loaded = null;
let handler = null;
const requestStore = new AsyncLocalStorage();

function defineRuntime(env, ctx) {
	globalThis.__flarebaseEnv = env;
	globalThis.Deno = {
		args: [],
		env: {
			get: (key) => (typeof env?.[key] === 'string' ? env[key] : undefined),
			has: (key) => typeof env?.[key] === 'string',
			toObject: () =>
				Object.fromEntries(
					Object.entries(env ?? {}).filter(([, value]) => typeof value === 'string'),
				),
		},
		serve: (fn) => {
			handler = fn;
		},
	};
	globalThis.EdgeRuntime = {
		waitUntil: (promise) => {
			// Per-request state lives in AsyncLocalStorage, not a module-level
			// variable: one cached isolate serves concurrent requests, and a
			// global would leak one request's invoke id and ctx into another.
			const store = requestStore.getStore();
			const track = async () => {
				// __bg methods are RPC (async) across the isolate boundary: await
				// begin() for the token, then release it when the promise settles.
				let token = null;
				try {
					if (store?.invokeId && store.env?.__bg) {
						token = await store.env.__bg.begin(store.invokeId);
					}
				} catch {
					token = null;
				}
				try {
					await promise;
				} catch {
					// the background failure is the function's business
				}
				if (token !== null) {
					try {
						await store.env.__bg.end(token);
					} catch {
						// the host context already ended
					}
				}
			};
			const tracked = track();
			// Keep THIS isolate's request context alive too: the host's
			// ctx.waitUntil holds the parent open, this holds the child open.
			try {
				store?.ctx?.waitUntil(tracked);
			} catch {
				// no execution context - fire and forget
			}
		},
	};
}

export default {
	async fetch(request, env, ctx) {
		defineRuntime(env, ctx);
		// The invoke id rides the request, never the cached WorkerCode env: the
		// loader caches env by cache id, so an id baked into env would stay the
		// FIRST invoke's for the life of the isolate.
		const invokeId = request.headers.get('x-flarebase-invoke');
		if (invokeId) {
			const headers = new Headers(request.headers);
			headers.delete('x-flarebase-invoke');
			request = new Request(request, { headers });
		}
		return requestStore.run({ ctx, env, invokeId }, async () => {
			if (!loaded) loaded = await import('./${USER_MAIN_MODULE}');
			const fn =
				handler ??
				(typeof loaded.default === 'function' ? loaded.default : loaded.default?.fetch) ??
				loaded.fetch;
			if (typeof fn !== 'function') {
				return new Response(
					JSON.stringify({ error: 'function module exports no handler (use Deno.serve or export default fetch)' }),
					{ status: 500, headers: { 'content-type': 'application/json' } },
				);
			}
			return fn(request, env, ctx);
		});
	},
};
`;

/**
 * The module map handed to `LOADER.get()`. The user's main module is ALSO
 * copied to a fixed name (`__user_main.js`) so the prelude's static import
 * resolves regardless of what the operator named it; relative imports inside
 * the original modules keep resolving to their own names.
 */
export function buildEntryModules(
	mainModule: string,
	modules: Record<string, string>
): Record<string, string> {
	return {
		...modules,
		[USER_MAIN_MODULE]: modules[mainModule] ?? '',
		[ENTRY_MODULE]: PRELUDE_SOURCE
	};
}
