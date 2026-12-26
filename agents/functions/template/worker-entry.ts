/**
 * Flarebase functions agent entrypoint (added by `flarebase add functions`).
 *
 * Re-exporting the Durable Object class from YOUR worker's entrypoint is not
 * optional plumbing - it is how the `FlarebaseFunctionsAgent` binding in
 * wrangler.jsonc resolves. If your project already has a default export, drop
 * the `default` re-export below and keep your own:
 *
 *   export { FlarebaseFunctionsAgent, FunctionBackground } from '@flarebase/functions';
 */
export { FlarebaseFunctionsAgent, FunctionBackground, default } from '@flarebase/functions';

/**
 * Compile-time binding contract: if wrangler.jsonc is missing a binding the
 * agent needs (or types one wrongly), this line fails your typecheck with the
 * field named - before anything deploys. Run `wrangler types` after changing
 * bindings so `Env` is current.
 */
import type { AssertFunctionsAgentEnv } from '@flarebase/functions';
export type _FunctionsAgentBindings = AssertFunctionsAgentEnv<Env>;
