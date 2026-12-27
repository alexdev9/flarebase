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

## As your access layer

Access modes (`public` / `auth` / `owner` / `none`) gate a whole collection or
bucket - there is no row-level rule language. When a record needs a per-user
decision (friends-only posts, an org's members, a file shared with a list of
people), close the collection or bucket to `none` and put the check in a
function:

- the invoke gate verifies the caller's project JWT before the handler runs,
  and the request's `Authorization` header is forwarded, so the handler can
  read the caller's `sub`/`role` from the token;
- a service key in project env (`Deno.env.get('FLAREBASE_SERVICE_KEY')`) plus
  the console origin (`FLAREBASE_URL`) lets the function drive the `./admin`
  clients (`@flarebase/db/admin`, `@flarebase/storage/admin`) with full
  operator access;
- `FLAREBASE_PROJECT_ID` and `FLAREBASE_FUNCTION_NAME` are set by the runtime.

The root README's "Per-record access" section has a worked example.
