/**
 * The binding contract for a Worker hosting `@flarebase/functions`.
 *
 * `AssertFunctionsAgentEnv<Env>` is an identity type whose CONSTRAINT does the
 * checking: the consumer's entrypoint template instantiates it with their
 * generated `Env`, so a missing or mistyped binding fails their typecheck
 * with the field named, before anything deploys.
 */

// The namespace type is effectively invariant, so `never` and `unknown` each
// fail one direction; `any` is what accepts every concrete class.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDurableObjectNamespace = DurableObjectNamespace<any>;

export interface FunctionsAgentBindings {
	/** The orchestrator Durable Object, one instance per project. */
	FlarebaseFunctionsAgent: AnyDurableObjectNamespace;
	/**
	 * The Worker Loader binding - the runtime that executes project functions
	 * (`worker_loaders: [{ binding: "LOADER" }]`). Requires the Workers Paid
	 * plan; without the binding the agent's typecheck fails.
	 */
	LOADER: WorkerLoader;
	/** JWKS source for project-JWT verification (multi-worker deployments). */
	AUTH_AGENT?: Fetcher;
	/** JWKS source in single-worker installs (`add auth` put the class here). */
	FlarebaseAuthAgent?: AnyDurableObjectNamespace;
	/** Extra origins the invoke paths trust for CORS, comma-separated. */
	TRUSTED_ORIGINS?: string;
	SENTRY_DSN?: string;
	SENTRY_ENV?: string;
	/**
	 * Serves the agent's own routes (`/overview`, `/admin/*`, the state-sync
	 * socket, `/internal/*`) over HTTP. Set only on a Worker with no public
	 * hostname, fronted by something that authenticates operators. Unset (the
	 * default, and what `template/wrangler-fragment.jsonc` ships) they 404.
	 * The public `/functions/*` invoke paths are unaffected.
	 */
	EXPOSE_OPERATOR_API?: 'true';
}

export type AssertFunctionsAgentEnv<E extends FunctionsAgentBindings> = E;
