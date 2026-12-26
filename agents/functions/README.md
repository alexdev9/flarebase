# @flarebase/functions

Edge functions on Cloudflare Dynamic Workers - per-project JavaScript bundles
with their own env, invoked over HTTP. The functions primitive behind
[Flarebase](https://github.com/alexdev9/flarebase).

One `FlarebaseFunctionsAgent` Durable Object per project holds the function
registry, the project env, and the invoke path. Each invoke resolves the bundle

- env, derives a content-hashed cache id, and runs the code through
  `LOADER.get(id, cb)` (never `load()` - that bills every invocation as a new
  Dynamic Worker).

## Install

```sh
npx @flarebase/cli add functions
```

Dynamic Workers require the Cloudflare Workers **Paid** plan; the fragment adds
`worker_loaders: [{ "binding": "LOADER" }]`, which fails to deploy on the free
plan.

## What it serves

- Deploy a JS bundle from the dashboard or `flarebase functions deploy <file>`
  (the CLI bundles TypeScript and npm dependencies with esbuild)
- Invoke over HTTP at `/functions/<name>`; the response streams straight back,
  so SSE works
- Per-function `verifyJwt` gate (project JWT, or `false` for webhooks that
  verify their own signatures)
- Project-level env shared by every function: `Deno.env.get("KEY")`
- Supabase-style `Deno.serve`, `Deno.env`, and `EdgeRuntime.waitUntil`
