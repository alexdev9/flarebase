# @flarebase/functions

Edge functions on Cloudflare Dynamic Workers. One `FlarebaseFunctionsAgent`
Durable Object per project holds the function registry, the project env, and
the invoke path; the code itself runs in a loaded Dynamic Worker.

Read the root [AGENTS.md](../../AGENTS.md) first.

## What only holds here

- **Never `LOADER.load()` - always `LOADER.get(id, cb)` with a content-hashed
  id.** `load()` creates and bills a new Dynamic Worker per invocation; `get()`
  caches by id. The id is `projectId:name:codeVersion:envHash`
  (`src/version.ts`) - env is part of the cached WorkerCode, so a rotated
  secret must produce a fresh isolate.
- **`src/prelude.ts` is the entry shim.** It installs `Deno.env`,
  `Deno.serve`, and `EdgeRuntime.waitUntil` before the user module is imported
  lazily on the first request, and accepts a Workers-style
  `export default { fetch }` module too. `EdgeRuntime.waitUntil` is held open
  by the DO's own `ctx.waitUntil` through the `__bg` loopback capability
  (`FunctionBackground` in `src/index.ts`) - a dynamic worker's `ctx.waitUntil`
  is dropped when the parent returns. The per-invoke id rides the forwarded
  request as `x-flarebase-invoke` (stripped by the prelude) and is read from an
  `AsyncLocalStorage` - never from `env`, because the loader caches
  `WorkerCode.env` by cache id, so anything per-invoke baked into `env` stays
  the FIRST invoke's for the isolate's life.
- **The DO routes have no auth of their own.** The console guard is the gate
  for the operator plane (`/functions/admin/*`, `/functions/overview`); on a
  consumer install `src/route-access.ts` closes the operator plane unless
  `EXPOSE_OPERATOR_API=true`. The invoke path `/functions/<name>` is public and
  carries the per-function JWT gate (`src/jwt.ts`, a copy of the db agent's).
- **The public invoke prefix contains the operator surface.** `/functions/admin`
  lives under `/functions`. Any proxy route that forwards a path parameter into
  this agent must re-encode it (`agentSegment`) - a decoded `%2F` otherwise
  crosses from the public rule into the operator one.
- **The bundle is one DO SQLite row.** `src/schemas.ts` bounds the total bundle
  at 2 MB and validates module names; keep both when changing the schema.
- **`src/jwt.ts` is a deliberate copy** of `agents/db/src/jwt.ts` - never
  import across agent projects.

## Commands

```bash
npx tsc --noEmit && npm run test:unit
npm run migrations   # after editing src/db/schema.ts
```
