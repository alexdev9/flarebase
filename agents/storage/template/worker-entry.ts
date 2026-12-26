/**
 * Flarebase storage agent entrypoint (added by `flarebase add storage`).
 *
 * Re-exporting the Durable Object classes from YOUR worker's entrypoint is
 * not optional plumbing - it is how the `FlarebaseStorageAgent` and `FlarebaseStorageBucket`
 * bindings in wrangler.jsonc resolve. If your project already has a default
 * export, drop the `default` re-export below and keep your own:
 *
 *   export { FlarebaseStorageAgent, FlarebaseStorageBucket } from '@flarebase/storage';
 */
export { FlarebaseStorageAgent, FlarebaseStorageBucket, default } from '@flarebase/storage';

/**
 * Compile-time binding contract: if wrangler.jsonc is missing a binding the
 * agent needs (or types one wrongly), this line fails your typecheck with the
 * field named - before anything deploys. Run `wrangler types` after changing
 * bindings so `Env` is current.
 */
import type { AssertStorageAgentEnv } from '@flarebase/storage';
export type _StorageAgentBindings = AssertStorageAgentEnv<Env>;
