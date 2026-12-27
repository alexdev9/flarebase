# AGENTS.md — Flarebase

The open-source Firebase alternative on Cloudflare. Every project gets its own
Durable Objects, so one tenant's data is physically separate from the next —
isolation by architecture, not by a `WHERE` clause.

Self-hosted SvelteKit console + marketing site on Cloudflare Workers (Svelte 5,
Tailwind v4, bits-ui/shadcn-svelte, Drizzle on D1), plus three agent Workers
(auth, db, storage) and a CLI. Read this before changing code.

This file is the map. Each agent carries its own `AGENTS.md` with the details
that only matter inside it. Read that one before changing an agent.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | auth :8788, db :8789, storage :8791, functions :8792, web :5173 (runs every project) |
| `npm run check` | `svelte-kit sync && svelte-check` |
| `npm run lint` | prettier + eslint (cached) |
| `npm run format` | prettier write |
| `npm run build` | `vite build` (the SvelteKit Worker) |
| `npm run deploy` | build + `wrangler deploy` |
| `npm run deploy:all` | deploy auth, db, storage agents, then the console |
| `npm run cf-typegen` | regenerate `src/worker-configuration.d.ts` |
| `npm run test:unit` | root Node unit tests (crawler, stale-build, project-scope, safe-redirect) |

`check`, `lint`, and the unit tests run in CI and must pass.

Each agent is its own TypeScript project with its own unit tests:

```bash
cd agents/db && npx tsc --noEmit && npm run test:unit
```

## Features

- Console dashboard: projects list, per-project overview, settings, analytics, API keys, service keys
- Auth primitive: email magic link, Google, email/password, sessions, roles, admin SDK surface
- Db primitive: collections, SQL tables (typed columns, shared live queries), views, gateways, branches, PITR/replication, remote config
- Storage primitive: buckets, objects, signed URLs, key rotation, inline/reconcile
- Functions primitive: edge functions on Cloudflare Dynamic Workers - per-project JS bundles + env, deployed from the console or `flarebase functions deploy`, invoked over HTTP
- Project copilot (chat route on the console Worker, calls both agents over service bindings) + analytics/chat demo mode
- OpenAPI document generated from the same zod schemas the routes parse, rendered at the API reference page
- CLI (`@flarebase/cli`): `add` a primitive to a consumer's Worker by merging its manifest's wrangler fragment
- Self-host only: a fresh clone deploys with zero secrets; `DEMO_MODE` unset keeps the console private

## Architecture & Data Flow

```
hooks.server.ts → console guard (classifyAccess + service-key auth)
                → src/routes/api/projects/[projectId]/* (proxy routes)
                → src/lib/server/agents.ts → service binding → agents/* (DO)
dashboard UI    → src/routes/(app)/dashboard/* → /api/projects/* → agent
```

- **Root Worker (`/`)** — SvelteKit console + marketing, D1 registry
  (`src/lib/server/db/schema.ts`), console session auth, the copilot chat route,
  Sentry. No Durable Objects.
- **Agents** — separate Workers with `workers_dev`/`preview_urls` false and no
  route of their own; every external request arrives through the console guard.
- **Service bindings** — the console calls an agent with
  `binding.fetch(url, init)` (see gotchas) and never forwards the bearer.
- **Manifests** — `agents/<name>/flarebase.agent.json` is imported **directly**
  by the console; see The agent contract below.
- **Client SDKs** — each agent's `client`/`admin` entrypoints are plain Node
  modules with no bundler (hence `nodenext` + `.js` imports).

## Repository shape

Five separate npm projects, separate Wrangler configs, separate generated `Env`
types.

| Path             | Worker          | Durable Objects                                    |
| ---------------- | --------------- | -------------------------------------------------- |
| `/`              | `flarebase` | none — SvelteKit console + marketing, D1 registry   |
| `agents/auth`    | `flarebase-auth-agent`    | `FlarebaseAuthAgent`                                          |
| `agents/db`      | `flarebase-db-agent`    | `FlarebaseDbAgent` `FlarebaseDbCollection` `FlarebaseDbTable` `FlarebaseDbGateway` `FlarebaseDbView` |
| `agents/storage` | `flarebase-storage-agent` | `FlarebaseStorageAgent` `FlarebaseStorageBucket`                       |
| `agents/functions` | `flarebase-functions-agent` | `FlarebaseFunctionsAgent` (Dynamic Workers via `worker_loaders`)   |
| `cli`            | none            | `@flarebase/cli`, runs on a consumer's machine  |

**Never import runtime code or generated Worker types across those
boundaries.** Shared DTOs are deliberately copied — `src/lib/agents.ts` mirrors
the agents' exported types, and `agents/storage/src/access.ts` is a copy of the
db agent's gate. Change one side, change the other in the same commit.

The one exception is `flarebase.agent.json`: the app imports each manifest
**directly** from `agents/<name>/`, because the console guard is generated from
its `routes` block and a stale copy would silently open or close the wrong
surface. The CLI keeps its own schema copy and reads manifests from the
installed package instead.

Installation-wide state — the project registry — is D1 on the dashboard Worker
(`src/lib/server/db/schema.ts`), never an agent. Per-project state lives in that
project's Durable Objects.

## The agent contract

Each agent package ships a `flarebase.agent.json` declaring what it is and
what the platform must do to host it: worker name, DO classes and their scope,
bindings, secrets, vars, the route table, the console proxy prefix, permission
keys, and its sidebar pages.

That manifest is the **single declaration**. It drives four things at once:

1. the console guard's public/operator classification (`src/hooks.server.ts`),
2. the REST proxy and dispatch (`src/lib/agent-registry.ts`),
3. the sidebar and the delete fan-out,
4. the CLI's `add` command, which merges the wrangler fragment.

A new primitive is its own npm project shipping a manifest, plus one entry in
[src/lib/agent-registry.ts](src/lib/agent-registry.ts) and one in
[cli/src/lib/agents.ts](cli/src/lib/agents.ts).

**An agent is a package, not a product boundary.** A console page may name its
own sidebar `section`, so a feature can live where an operator looks for it
rather than under whichever agent happens to store it — Remote Config is served
by the db agent and sits in a section of its own.

## Access control is two layers, and both must hold

**Layer 1 — the console guard** (`src/hooks.server.ts`). Every external request
to an agent arrives through here: the agent workers have `workers_dev` and
`preview_urls` false and no route of their own. `classifyAccess` splits
project-scoped surfaces into public product API and operator console, asking
each manifest's route table. Undeclared routes and unknown agents fail closed to
operator.

**Layer 2 — the agent's own `src/route-access.ts`.** The published package gets
mounted on a consumer's *public* Worker, where no console guard exists. So each
agent re-enforces its own route table and closes the operator plane unless
`EXPOSE_OPERATOR_API=true`. `ROUTES` there mirrors the manifest and a unit test
fails if the two disagree.

Because both default to operator, drift can only ever close something that
should be open — a loud, testable failure — never open something that should be
closed. The refusal is the ordinary 404 byte for byte, so a closed surface is
not enumerable.

Service keys (`fsb_`, legacy `cfbs_`) are an **authentication** change, not an authorization
one: they are verified in the console guard and travel to the agent over a
service binding the console already authorized. No agent ever sees the bearer.

## Where Things Live

- `src/routes/(app)/dashboard/` — console screens (`[projectId]/db|auth|storage|functions|config|api|settings`); `(marketing)` is the public site; `src/routes/api/` holds the console-side proxy routes (`projects/[projectId]/*`, `cli`, `console`, `registry`).
- `src/lib/server/` — registry (D1), console identity/setup, service keys, agent fetch helpers (`agents.ts`), copilot, crawler, project scope.
- `src/lib/agent-registry.ts` — the single registry of agents (manifest imports, proxy prefixes, route access). `src/lib/agents.ts` — mirrored agent DTO types.
- `src/lib/openapi/` — per-agent OpenAPI modules (`auth`, `db`, `storage`, `console`, `shared`, `index`); `src/lib/schemas/` — zod schemas shared by routes and OpenAPI.
- `src/lib/components/` — console shell and app components; `ui/` — shadcn-svelte primitives (registry on demand, not a mirror).
- `src/lib/console.ts` — console constants (reserved ids, dashboard pages, private surfaces); `src/lib/pricing.ts`, `src/lib/colo-locations.ts`, `src/lib/world-outline.ts` — static product data.
- `src/hooks.server.ts` — the console guard; `src/hooks.client.ts` — client Sentry.
- `agents/<name>/` — one npm project per primitive; see its own `AGENTS.md`.
- `cli/src/` — `commands/`, `lib/` (`agents.ts` schema copy, `manifest.ts`, `wrangler-config.ts`).
- `scripts/` — dev orchestration, brand generation, backfill, db load.
- `wrangler.jsonc` — Worker config; `worker-configuration.d.ts` — generated, never hand-edit.

## Conventions

- **Never run e2e tests — smoke-test your own changes against the local dev
  stack instead.** There is no Playwright suite. After a change, exercise the
  affected HTTP endpoints (`curl`/`fetch`) and/or dashboard pages against
  `npm run dev` (auth `:8788`, db `:8789`, storage `:8791`, functions `:8792`,
  web `:5173`), checking status codes, response bodies, and key UI state.
  First ask the user with `ask_user_question` whether `npm run dev` is already
  running: if yes, use that stack as-is; if no, start it (or ask to start it)
  and wait for the ports to answer. Report what you exercised, the observed
  results, and any failures.
- **Validation is zod, everywhere.** Route inputs and anything crossing a
  service binding get parsed, not cast. The OpenAPI document is generated from
  those same schemas.
- **A new route is not done until it is in the OpenAPI document.** Add the path
  to `src/lib/openapi/<agent>.ts` and register every schema it references in
  that module's `schemas` array — the registry throws at import on a schema
  without `.meta({ id })`, but nothing at all fails for a route that simply is
  not there. The document is the public contract and the API reference page
  renders straight from it, so a missing entry is an endpoint nobody can
  discover.
- **Schema changes need a migration.** Edit the agent's `src/db/schema.ts`, then
  `npm run migrations` in that agent — it generates the SQL and inlines it into
  `src/migrations.ts`. Never hand-edit either; the inlining is what lets agents
  ship as plain npm dependencies with no Text-module rule in the consumer's
  config.
- **Agent relative imports carry `.js`** (`from './schemas.js'`). The
  `client`/`admin` entrypoints run in plain Node with no bundler, so the agents
  build with `nodenext`, which rejects an extensionless import at typecheck.
- **After changing bindings**, regenerate types: `npm run cf-typegen` at the
  root, `npx wrangler types` in the agent. Never hand-edit
  `worker-configuration.d.ts`.
- **Errors that are caught must still be reported.** Sentry's `handleError` hook
  and the DO instrumentation only see errors that *escape*. Anything you catch
  and turn into an error response needs an explicit `Sentry.captureException`,
  or the failure is invisible in production. On the server use
  `serverError()` from `$lib/server/agents` rather than SvelteKit's `error()` —
  a bare `error()` never reaches `handleError`.
- **Dashboard controls carry `data-testid`.** Smoke tests and browser-driven
  checks target them; wait for hydration before clicking an SSR-rendered tab,
  or Svelte has not attached its handler yet and the click is silently lost.
- **Security-sensitive paths deserve a test that attacks them.** Assert
  endpoints reject anonymous callers rather than asserting they work when
  authenticated, and add such a unit test whenever you touch the guard or an
  access rule.

## Platform gotchas

These are expensive to rediscover.

- **Every account-visible resource carries the `flarebase` brand.** Workers
  are `flarebase`, `flarebase-auth-agent`, `flarebase-db-agent`,
  `flarebase-storage-agent`; D1 databases `flarebase-control-plane*`;
  Analytics Engine datasets `flarebase_*_events`; Durable Object classes
  `Flarebase*`. A rename of a live DO class ships as a `renamed_classes`
  migration (never edit a tag already applied), so a fresh replay and an
  existing deployment both land on the new name. Only the JWT issuer
  (`cloudflarebase:<project>`) and legacy inputs keep the old spelling —
  changing the issuer invalidates live tokens. A DO rename also carries
  `renamedFrom` on the manifest's `durableObjects` entry so `flarebase add`
  emits the `renamed_classes` migration for an existing consumer install.
  Renaming a D1 database or a dataset has no migration path: the deploy
  provisions a new empty resource and orphans the old one. Legacy inputs are still
  accepted: `cfbs_` service keys, `CLOUDFLAREBASE_*` env vars,
  `cloudflarebase.json`, `~/.cloudflarebase`. cloudflarebase.com stays
  attached to the console: pages 301 to flarebase.dev, the API keeps
  answering.
- **Durable Object SQLite refuses `pragma_table_info()`** (SQLITE_AUTH) and
  explicit transactions. The applied schema is *our* record, never
  introspection.
- **Never pass `cors: true` to `routeAgentRequest`.** The agents own their
  per-project CORS policy; the SDK's blanket policy would override it.
- **Miniflare service bindings need `binding.fetch(url, init)`, not a
  `Request`.** The dev binding is a proxy that cannot consume Requests from the
  Node realm. Every proxy route in `src/routes/api/` carries this note.
- **A Durable Object that aborts after replying makes a completed operation look
  like a failure.** The deferred `abort()` can outrace the RPC reply, so erase
  paths match `/abort\(\) to reset|durable object reset/i` and swallow it.
- **Answering a body-bearing request without consuming the body wedges the
  worker** ("Can't read from request stream after response has been sent").
  Every entrypoint drains with `drainUnusedBody`.
- **`npm run check` after `npm run build`** scans `.svelte-kit/cloudflare/` and
  reports thousands of errors in generated code. Delete that directory first. CI
  is unaffected — it checks before building.

## Standing Decisions

Binding choices from past work — read before implementing, append when you make
one. Format: **Rule:** bold imperative, scope + why + file pointer, ending with
`(YYYY-MM-DD — what prompted it)`. Newest first; delete an entry the moment it
stops being valid (never strike it or mark it obsolete).

- **Per-record access rules live in Functions, not in the access-mode enum:** the access modes stay `public`/`auth`/`owner`/`none` and gate a whole collection/table/bucket; a per-record rule (friends-only, org-scoped) needs relationships the record and the JWT cannot carry (no joins in the rule engine, no custom claims in the project JWT) and would force denormalizing the audience onto every record and rewriting it on every relationship change. The check belongs in a Function (or the app's own server) driving the admin SDK with the collection closed to `none` — see the root README's "Per-record access". Persisted modes are read through `normalizeAccessMode` (`agents/{db,storage}/src/schemas.ts`): an unknown mode fails closed to `none`; stored configs parse non-strictly so a config from another build still loads, while request bodies stay strict. (2026-12-27 — a `protected` rule mode was added then reverted.)

- **Dynamic Workers are always loaded with `LOADER.get(id, cb)` under a content-hashed id — never `LOADER.load()`:** `load()` creates (and bills) a new Dynamic Worker per invocation; `get()` caches by id, so the id must be `projectId:name:codeVersion:envHash` — env is part of the cached WorkerCode, so a rotated secret must produce a fresh isolate. Dynamic Workers require the Workers Paid plan (1,000 unique workers/month included). The prelude's `EdgeRuntime.waitUntil` is held open by the DO's own `ctx.waitUntil` (`FunctionBackground` capability): a dynamic worker's `ctx.waitUntil` is dropped when the parent returns and survives only while the parent's is pending (verified in workerd); Cloudflare caps `waitUntil` at 30s after the response. (2026-12-26 — functions primitive on Dynamic Workers.)

- **A fresh clone deploys with zero secrets:** `DEMO_MODE` is deliberately absent from `wrangler.jsonc` (unset = console private), every agent degrades without optional secrets, and claiming the console needs `CONSOLE_SETUP_TOKEN`. (2026-12-26 — rebrand fork to Flarebase, self-host only.)
- **Every entrypoint drains its unused body** with `drainUnusedBody` before replying, or the worker wedges. (2026-11-17 — console: classify the decoded path the router dispatches on.)
- **Service keys authenticate, they never authorize:** verified in the console guard, then the request travels over a service binding the console already authorized; no agent ever sees the bearer. (2026-10-07 — rename Cloudflarebase to Frostbase.)
- **Everything deployed or published carries the `flarebase` brand:** workers `flarebase-*-agent`, DO classes `Flarebase*`, D1 `flarebase-control-plane*`, datasets `flarebase_*_events`, R2 buckets `flarebase-storage-*`, npm packages `@flarebase/*` — so nothing in an operator's Cloudflare account can be mistaken for another project's resources; DO renames ride `renamed_classes` migrations (self-host tags in `wrangler.jsonc`, consumer installs via `renamedFrom` in the manifest). (2026-12-26 — self-host deploy into a shared account.)
- **Releases ride CI with the npm registry as the ledger:** bump the changed packages' `package.json` versions in the release commit — CI publishes any package whose local version is not on the registry, so an unbumped version merges and publishes nothing; Workers deploy through Workers Builds on push (`preview` builds preview, `main` builds production), so push `preview`, verify, then merge. (2026-08-20 — release: auth 0.7.3, db 0.7.0, storage 0.4.0, hosting 0.7.0, cli 0.7.0.)
- **Secrets never gate a deploy:** `secrets.required` only drives typegen and local-dev warnings, and a secret-gated capability stays off until someone runs `wrangler secret put` on the target worker around the release — CI cannot mint secrets, so never put them inside it. (2026-08-20 — HOSTING_MASTER_KEY is optional everywhere.)
- **A manifest is the single declaration of an agent:** routes, bindings, secrets, sidebar and permission keys live in `flarebase.agent.json`, and the guard, proxy, sidebar and CLI all read it — adding a primitive means a package + one entry in `src/lib/agent-registry.ts` + one in `cli/src/lib/agents.ts`; a second copy of any of those facts is a bug. (2026-08-15 — agents: the operator plane is closed unless a deployment opens it.)
- **The operator plane is closed by default on both layers:** `classifyAccess` in `src/hooks.server.ts` and each agent's `src/route-access.ts` fail closed to operator (404 byte-for-byte) unless the manifest opens it or `EXPOSE_OPERATOR_API=true`, and the `ROUTES` mirror is unit-tested against the manifest. (2026-08-15 — agents: the operator plane is closed unless a deployment opens it.)

## Releasing

Releases ride CI, not hands. Bump the changed packages' `package.json`
versions in the release commit — the release workflow treats the npm registry
as the ledger and publishes any package whose local version is not on it; an
unbumped version merges to main and publishes nothing. Workers deploy through
Workers Builds on push: `preview` builds the preview stack, `main` builds
production.

Push `preview`, verify against the preview stack, then merge to `main`.

Secrets never gate a deploy: wrangler's `secrets.required` only drives
typegen and local-dev warnings, and every agent degrades without its optional
secrets. But a capability gated on a secret stays off until someone runs
`wrangler secret put` on the target worker - CI cannot mint secrets - so set
them around the release, not inside it.

## Commits

Explain why the change is needed, not just what it does. If you fixed a bug, say
what was broken and how it showed up.

When asked to commit, use this commit message template:

```
<type>(<scope>): <short summary under 72 chars>

<Detailed explanation of what changed and why>

<List specific changes if helpful>

<Reference related issues/tickets>
```

`<type>` = conventional-commit type (`feat`, `fix`, `refactor`, `docs`, `chore`, …);
`<scope>` = the touched area (e.g. `console`, `db`, `storage`, `auth`, `cli`).
Omit any section that doesn't apply.

**Never add trailer lines** — no `Co-Authored-By`, no `Generated-with`, no other
footers; the message ends with the last prose section.
