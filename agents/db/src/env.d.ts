// Bindings that exist only in OTHER deployment shapes, so `wrangler types`
// never emits them from this repository's config - augmented here instead of
// hand-editing the generated worker-configuration.d.ts. Declaration inputs
// are not copied to dist, so nothing here ships.
interface Env {
	/** Test-only: lets a request pin region routing with the x-cfb-region header. */
	REGION_OVERRIDE_HEADER?: string;
	/** Sibling-spawn knobs (defaults 24k sockets, 60s routing TTL). */
	SIBLING_SPAWN_SOCKETS?: string;
	SIBLING_ROUTING_TTL_MS?: string;
	/** Remote Config edge-cache TTL override in seconds (0 disables the cache). */
	REMOTE_CONFIG_CACHE_SECONDS?: string;
	/**
	 * Single-worker consumer installs host the FlarebaseAuthAgent class beside this
	 * agent; JWKS fetches go through the namespace there. This repo's own
	 * deployment uses the AUTH_AGENT service binding instead.
	 */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	FlarebaseAuthAgent?: DurableObjectNamespace<any>;
}
