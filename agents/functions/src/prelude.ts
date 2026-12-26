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
 *   - accepts a Workers-style `export default { fetch }` module as well
 *
 * Pure module (no Workers imports) so node:test runs it directly.
 */

export const ENTRY_MODULE = '__flarebase_entry.js';
export const USER_MAIN_MODULE = '__user_main.js';

export const PRELUDE_SOURCE = `// __flarebase_entry.js - generated entry shim; do not edit.
let loaded = null;
let handler = null;
let runtimeCtx = null;

function defineRuntime(env, ctx) {
	runtimeCtx = ctx;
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
			// __bg methods are RPC (async) across the isolate boundary: await
			// begin() for the token, then release it when the promise settles.
			const track = async () => {
				let token;
				try {
					token = env?.__bg ? await env.__bg.begin() : null;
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
						await env.__bg.end(token);
					} catch {
						// the host context already ended
					}
				}
			};
			const tracked = track();
			// Keep THIS isolate's request context alive too: the host's
			// ctx.waitUntil holds the parent open, this holds the child open.
			try {
				runtimeCtx?.waitUntil(tracked);
			} catch {
				// no execution context - fire and forget
			}
		},
	};
}

export default {
	async fetch(request, env, ctx) {
		defineRuntime(env, ctx);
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
