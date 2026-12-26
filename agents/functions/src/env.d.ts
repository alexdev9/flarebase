// The documented slot for values that live OUTSIDE wrangler config. Every
// var, secret, and binding declared in some wrangler.jsonc env is already in
// the generated cross-env union, so an augmentation for those would only fight
// the generated literals. Add values here, never by hand-editing
// worker-configuration.d.ts.
// Never name a sibling `src/env.ts`: it would collide and silently kill the
// ambient augmentation.
//
// Merge into the GLOBAL `Env`, the auth agent's precedent - the generated file
// declares `interface Env extends __BaseEnv_Env` at top level and a separate
// `Cloudflare.Env` that the agent code never names, so augmenting the
// namespace instead compiles but reaches nothing.
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface Env {
	// No extra values today - every binding is declared in wrangler.jsonc.
}
