<p align="center">
  <img src="static/brand/github-header.png" alt="Flarebase" width="100%" />
</p>

<p align="center">
  <a href="#self-host"><strong>Self-host</strong></a> ·
  <a href="#add-the-agents-to-a-worker-you-already-have">Add to a Worker</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue.svg" /></a>
  <a href="../../actions/workflows/quality.yaml"><img alt="Quality" src="../../actions/workflows/quality.yaml/badge.svg" /></a>
</p>

The open-source Firebase alternative on Cloudflare. Every project gets its own
Durable Objects, so one tenant's data is physically separate from the next —
isolation by architecture, not by a `WHERE` clause.

- **Auth** — Better Auth per project: email/password, social sign-in, roles
  and permissions, project-signed JWTs.
- **Database** — JSON collections (no schema) and typed SQL tables, live
  queries on both, regional read replicas, export/import, 30-day rollback.
- **Remote Config** — feature flags and tuning values your app reads at
  startup, targeted by country, role, version, or rollout percentage —
  flipped without shipping a release.
- **Storage** — buckets of files on R2: public/auth/owner/none access modes,
  signed URLs, multipart uploads, a file browser in the console.
- **Functions** — edge functions on Cloudflare Dynamic Workers: deploy a
  JavaScript bundle per function (dashboard or CLI), invoke it over HTTP, with
  project env and a per-function JWT gate.

Run the whole stack on your own Cloudflare account.

Point your app at a project:

```ts
const baseUrl = 'https://<your-console>/api/projects/<project-id>';
// auth -> `${baseUrl}/auth`   db -> `${baseUrl}/db`
// functions -> `${baseUrl}/functions`
```

Add your app's origin under **Authentication → Sign-in methods → Authorized
domains** — that list is the CSRF allowlist, and an unlisted origin gets a 403.

### Custom domain

Point the project at your own hostname instead of the `/api/projects/<id>` base:
attach the hostname to the console Worker (Cloudflare dashboard → Workers →
Domains & Routes, or a Cloudflare for SaaS custom hostname for a customer-owned
domain), then add it under **Project settings → Custom domain**. The domain's
root serves the project's public API — `/auth/*`, `/db/*`, `/storage/*`,
`/functions/*`, `/config`, `/openapi.json` — so your app uses
`https://api.example.com/auth` and friends. Operator routes stay on the console.

For a server credential, from the CLI:

```bash
# the CLI is not published to npm — build it from this repo
git clone https://github.com/alexdev9/flarebase.git && cd flarebase/cli
npm ci && npm run build && npm link     # puts `flarebase` on your PATH
flarebase login https://<your-console>
flarebase init                              # links this directory to a project
flarebase key create server --env-file      # writes a service key to .env.local
```

Limits: 5 projects per org, 5 branches per project (env-overridable).

## Self-host

```bash
git clone https://github.com/alexdev9/flarebase.git
cd flarebase && npm install
npm run dev          # localhost:5173/dashboard — no secrets, demo mode on
```

Deploy the whole stack to your account:

```bash
npx wrangler login
npm run deploy:all                             # one Worker per agent + the dashboard
npx wrangler secret put CONSOLE_SETUP_TOKEN    # 24+ chars — then claim the console at /login
```

The setup token proves you control the deployment — without it, a fresh
install would belong to whoever loads `/login` first. It also reclaims a
console you do not own.

Everything else is optional and degrades cleanly when absent:

- **Storage** needs R2 — enable it, then add an `r2_buckets` binding for
  `BUCKET` (see `agents/storage/template/wrangler-fragment.jsonc`).
- **Functions** run on Dynamic Workers, which need the Cloudflare Workers
  **Paid** plan — the agent's `wrangler.jsonc` already carries the
  `worker_loaders` binding.
- **Auth-event charts** need Analytics Engine, a free dashboard toggle; then
  add the two blocks shown in `agents/auth/wrangler.jsonc`.
- Google/GitHub sign-in, email, and Sentry are opt-in configuration.

Prefer buttons? One per Worker, same order as `deploy:all`:
[auth](https://deploy.workers.cloudflare.com/?url=https://github.com/alexdev9/flarebase/tree/main/agents/auth) ·
[db](https://deploy.workers.cloudflare.com/?url=https://github.com/alexdev9/flarebase/tree/main/agents/db) ·
[storage](https://deploy.workers.cloudflare.com/?url=https://github.com/alexdev9/flarebase/tree/main/agents/storage) ·
[functions](https://deploy.workers.cloudflare.com/?url=https://github.com/alexdev9/flarebase/tree/main/agents/functions) ·
[dashboard](https://deploy.workers.cloudflare.com/?url=https://github.com/alexdev9/flarebase)

## Add the agents to a Worker you already have

The console is optional — each agent is a normal npm package:

```bash
flarebase init my-backend   # scaffolds a Worker with auth
cd my-backend
flarebase add db            # documents + SQL tables, live queries on both
flarebase add storage       # buckets of files on R2
flarebase add functions     # edge functions on Dynamic Workers (Workers Paid plan)
flarebase deploy
```

`add` merges the agent's wrangler config into yours without overwriting
anything you set, exports its Durable Object classes from your entrypoint, and
adds a type assertion so a missing binding fails at compile time.

## Use it from your app

### Auth

Better Auth, per project — so its client works unmodified:

```ts
const authClient = createAuthClient({ baseURL: `${baseUrl}/auth` });
await authClient.signUp.email({ name, email, password });
```

Browsers get a cookie; everything else uses the `set-auth-token` bearer. That
signed-in user's token is what the other agents verify — no ambient API key.

### Database

**Documents** need no schema; a collection exists the moment you write to it:

```ts
const db = createDbClient({ baseUrl: `${baseUrl}/db`, getToken });

const posts = db.collection('posts');
await posts.create({ title: 'Hello', votes: 1 });
await posts.query({ orderBy: [{ field: 'votes', direction: 'desc' }], limit: 25 });
```

**Tables** are schema-first: declare typed columns once, then query them with
real SQL through drizzle (`flarebase schema generate` emits the schema):

```ts
const sql = drizzleTable({ baseUrl: `${baseUrl}/db`, table: 'todos', getToken });
await sql.select().from(todos).orderBy(desc(todos.created_at));
```

Each table is its own Durable Object — its own 10 GB, its own thread, its own
replicas — so SQL is single-table by design: filters, aggregates, subqueries,
and CTEs yes; DDL and cross-table joins no.

**Joins** happen in a view: declare 2–5 member tables and a read-only replica
follows their change logs into one SQLite, where a plain `SELECT` can join
them. Views are eventually consistent (~3s) — built for reporting reads,
not invariants.

**Realtime** is a `subscribe` on any collection or table query: a snapshot,
then added/modified/removed deltas as writes land, multiplexed over one
WebSocket per client:

```ts
posts.subscribe(
	{ orderBy: [{ field: 'votes', direction: 'desc' }], limit: 25 },
	{ onSnapshot: render, onChange: (change, docs) => render(docs) }
);
```

### Remote Config

The switch you reach for while production is on fire — flip it in the console
and every client obeys, no deploy:

```ts
const config = db.remoteConfig({ defaults: { signupsOpen: true } });
await config.fetch(); // never throws — offline keeps the defaults

if (!config.get('signupsOpen')) {
	form.replaceWith('Signups are paused — back soon.');
}
```

### Storage

Buckets of files with per-bucket access modes:

```ts
import { createStorageClient } from '@flarebase/storage/client';

const storage = createStorageClient({
	baseUrl: 'https://<your-console>/api/projects/<project-id>/storage',
	getToken
});

const files = storage.from('avatars');
await files.upload('me.png', file); // any size — large files go multipart automatically

// A URL a browser can hold — drops straight into <img src>
const { signedUrl } = await files.createSignedUrl('me.png', { expiresIn: 3600 });
const { objects, folders } = await files.list({ prefix: '', folders: true });
```

### Functions

Edge functions on Cloudflare Dynamic Workers — deploy a JS bundle, invoke it
over HTTP:

```ts
import { FunctionsClient } from '@flarebase/functions/client';

const functions = new FunctionsClient({
	baseUrl: 'https://<your-console>/api/projects/<project-id>/functions',
	getToken
});

const response = await functions.invoke('hello', {
	method: 'POST',
	body: JSON.stringify({ name: 'world' })
});
```

Functions are written Supabase-style (`Deno.serve(handler)`, `Deno.env.get`)
or Workers-style (`export default { fetch }`), and can call
`EdgeRuntime.waitUntil()` for work that outlives the response. Deploy from the
console or `flarebase functions deploy <file>` (bundles TypeScript and npm
dependencies); set `verifyJwt: false` for webhooks that verify their own
signatures. Not available on demo projects.

### Per-record access

Access modes are per collection, table, or bucket: `public` (anyone), `auth`
(any signed-in member), `owner` (scoped to the token subject), and `none`
(operator-only). They gate the whole collection — there is no row-level rule
language, because a per-record rule has to know things neither the record nor
the token can say (who is whose friend, who belongs to which org).

When a record needs a per-user decision, close the collection to the public
API (`none`) and put the check in a Function — or your own server — that reads
and writes with the admin SDK. The function's `verifyJwt` gate has already
verified the caller's project JWT and the `Authorization` header is forwarded
to the handler, so the handler knows who is asking; the service key lives in
project env:

```js
// friends-feed.js — deploy with `flarebase functions deploy friends-feed.js`
import { createDbAdmin } from '@flarebase/db/admin';

const admin = createDbAdmin({
	url: Deno.env.get('FLAREBASE_URL'),
	projectId: Deno.env.get('FLAREBASE_PROJECT_ID'),
	key: Deno.env.get('FLAREBASE_SERVICE_KEY')
});

Deno.serve(async (req) => {
	// verifyJwt ran before this handler, so the token's claims are verified.
	const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
	const sub = JSON.parse(atob(token.split('.')[1])).sub;

	// One doc per user: id = user id, data.friends = friend user ids.
	const me = await admin
		.collection('friendships')
		.get(sub)
		.catch(() => null);
	const friendIds = me?.data.friends ?? [];

	// Query clauses compile to paths into `data`; the `in` list caps at 20.
	const posts = await admin.collection('posts').query({
		where: [{ field: 'author', op: 'in', value: [sub, ...friendIds].slice(0, 20) }],
		limit: 25
	});
	return Response.json({ posts: posts.docs });
});
```

Storage works the same way: a friends-only file lives in a `none` bucket, and a
Function checks the relationship before minting a signed URL (or uploading).

### On a server

With no user to relay — a cron, queue consumer, or webhook — mint a
**service key** (`flarebase key create`, or the project's Settings
page). Each agent ships an `./admin` client over it:

```ts
import { createDbAdmin } from '@flarebase/db/admin';
import { createAuthAdmin } from '@flarebase/auth/admin';
import { createStorageAdmin } from '@flarebase/storage/admin';
import { FunctionsAdmin } from '@flarebase/functions/admin';

const db = createDbAdmin(); // url, project, and key from the environment
const post = await db.collection('posts').get(id);
await db.collection('posts').patch(id, { votes: post.data.votes + 1 });

// Seed or migrate accounts with no sign-up flow
await createAuthAdmin().createUser({ email, password, name });

// Deploy a function and manage project env
await new FunctionsAdmin().deploy('hello', { code: 'Deno.serve(() => new Response("ok"))' });
```

Service keys are scoped to one project, bypass access modes like an operator,
and are refused on any request carrying an `Origin` header — a key pasted into
frontend code fails on the first request instead of shipping in a bundle. The
same routes work over raw HTTP; every project serves its OpenAPI document at
`/api/projects/<id>/openapi.json`.

## Checks

```bash
npm run check   # svelte-check
npm run lint    # prettier + eslint
npm run test:unit  # root Node unit tests
```

## Security

Report vulnerabilities privately via [SECURITY.md](SECURITY.md). Keep
`DEMO_MODE` unset anywhere real users live.

## License

[Apache-2.0](LICENSE). Flarebase is an independent project, not affiliated
with or endorsed by Cloudflare, Inc. See [NOTICE](NOTICE).
