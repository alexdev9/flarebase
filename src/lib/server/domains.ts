import * as Sentry from '@sentry/cloudflare';
import { and, asc, eq } from 'drizzle-orm';
import {
	AGENT_REGISTRY,
	agentByApiPrefix,
	routeAccess,
	type AppAgentEntry
} from '$lib/agent-registry';
import { buildOpenApiDocument } from '$lib/openapi';
import { normalizeHostname } from '$lib/schemas/domains';
import { agentFetcher, agentUrl, toNativeResponse } from '$lib/server/agents';
import { authConfigResponse } from '$lib/server/auth-agent';
import { getDb } from './db';
import { projectDomain } from './db/schema';
import type { RequestEvent } from '@sveltejs/kit';

/**
 * Per-project custom domains: hostname -> project in the control plane, and
 * the Host-header routing that turns `https://api.customer.com/auth/...` into
 * that project's public API (the same paths the console serves under
 * `/api/projects/<id>/...`).
 *
 * The hostname must already reach this Worker: attaching it to the console
 * Worker (Cloudflare custom domain / Cloudflare for SaaS custom hostname) is
 * deployment work, not app work - so this module only decides WHICH project a
 * hostname addresses and forwards the public surface to its agents.
 *
 * Public only: operator routes (admin SDK, overviews, analytics) stay on the
 * console host behind the operator session. A custom domain request never
 * gets a console session cookie, and a domain is a public product address.
 */

export interface ProjectDomain {
	hostname: string;
	createdAt: string;
}

function toDomainDto(row: { hostname: string; createdAt: Date }): ProjectDomain {
	return { hostname: row.hostname, createdAt: row.createdAt.toISOString() };
}

export async function listProjectDomains(
	platform: App.Platform | undefined,
	projectId: string
): Promise<ProjectDomain[]> {
	const db = await getDb(platform);
	const rows = await db
		.select()
		.from(projectDomain)
		.where(eq(projectDomain.projectId, projectId))
		.orderBy(asc(projectDomain.createdAt));
	return rows.map(toDomainDto);
}

export type AddDomainResult =
	{ ok: true; domain: ProjectDomain } | { ok: false; status: number; error: string };

export async function addProjectDomain(
	platform: App.Platform | undefined,
	projectId: string,
	input: { hostname?: unknown } | null,
	consoleHostname?: string
): Promise<AddDomainResult> {
	const hostname = normalizeHostname(input?.hostname);
	if (!hostname) {
		return {
			ok: false,
			status: 400,
			error: 'Enter a hostname like api.example.com - no scheme, port, or path.'
		};
	}
	// The console's own hostname must never be pointed at a project: routing it
	// would take the console itself off the air.
	if (consoleHostname && hostname === consoleHostname.toLowerCase()) {
		return { ok: false, status: 400, error: 'That is the console hostname.' };
	}

	const db = await getDb(platform);
	const [created] = await db
		.insert(projectDomain)
		.values({ hostname, projectId })
		.onConflictDoNothing()
		.returning();
	if (!created) {
		return { ok: false, status: 409, error: 'That domain is already connected to a project.' };
	}
	domainMissCache.delete(hostname);
	return { ok: true, domain: toDomainDto(created) };
}

export async function removeProjectDomain(
	platform: App.Platform | undefined,
	projectId: string,
	hostname: string
): Promise<boolean> {
	const host = normalizeHostname(hostname);
	if (!host) return false;
	const db = await getDb(platform);
	const deleted = await db
		.delete(projectDomain)
		.where(and(eq(projectDomain.hostname, host), eq(projectDomain.projectId, projectId)))
		.returning({ hostname: projectDomain.hostname });
	domainMissCache.delete(host);
	return deleted.length > 0;
}

/** Project delete drops its domains with it (the registry fan-out). */
export async function deleteProjectDomains(
	platform: App.Platform | undefined,
	projectId: string
): Promise<void> {
	const db = await getDb(platform);
	await db.delete(projectDomain).where(eq(projectDomain.projectId, projectId));
}

/**
 * Negative cache only, like `projectExists` caches positives: a domain that is
 * NOT registered is the common case (every console-host request looks one up),
 * while a registered domain must stop routing the moment it is removed. Short
 * TTL so a newly added domain goes live promptly on isolates that missed it.
 */
const domainMissCache = new Map<string, number>();
const DOMAIN_MISS_TTL_MS = 10_000;
const DOMAIN_MISS_CACHE_MAX = 5_000;

export async function resolveProjectByDomain(
	platform: App.Platform | undefined,
	hostname: string
): Promise<string | null> {
	const host = normalizeHostname(hostname);
	if (!host) return null;

	const missUntil = domainMissCache.get(host);
	if (missUntil !== undefined && missUntil > Date.now()) return null;

	try {
		const db = await getDb(platform);
		const [row] = await db
			.select({ projectId: projectDomain.projectId })
			.from(projectDomain)
			.where(eq(projectDomain.hostname, host))
			.limit(1);
		if (!row) {
			if (domainMissCache.size >= DOMAIN_MISS_CACHE_MAX) domainMissCache.clear();
			domainMissCache.set(host, Date.now() + DOMAIN_MISS_TTL_MS);
			return null;
		}
		return row.projectId;
	} catch (cause) {
		// A control-plane blip must not break the console: fall through as "not a
		// custom domain" and let normal routing answer.
		console.error('domain lookup failed', cause);
		Sentry.captureException(cause, {
			level: 'error',
			tags: { operation: 'resolve-domain', host }
		});
		return null;
	}
}

export type CustomDomainTarget =
	{ kind: 'agent'; entry: AppAgentEntry } | { kind: 'config' } | { kind: 'openapi' } | null;

/**
 * What a custom-domain path addresses, in terms of the project API:
 * `/auth/*`, `/db/*`, `/storage/*`, `/functions/*` map to the owning agent's
 * route table (public only), plus `/config` and `/openapi.json`. Everything
 * else - operator routes included - is null and answers 404.
 *
 * `segments` is the decoded path (`routedSegments` in hooks.server.ts), so the
 * decision is made on the path the agent will actually receive.
 */
export function customDomainTarget(segments: string[]): CustomDomainTarget {
	if (segments.length === 1 && segments[0] === 'config') return { kind: 'config' };
	if (segments.length === 1 && segments[0] === 'openapi.json') return { kind: 'openapi' };

	const entry = segments[0] ? agentByApiPrefix(segments[0]) : undefined;
	if (!entry) return null;
	if (segments.some((segment) => segment === '.' || segment === '..')) return null;

	const rest = segments.slice(1).join('/');
	const agentPath = `${entry.manifest.proxy.agentBasePath}${rest ? `/${rest}` : ''}` || '/';
	if (routeAccess(entry.manifest, agentPath) !== 'public') return null;
	return { kind: 'agent', entry };
}

/**
 * Serves a request that arrived on a registered custom domain. Only public
 * surfaces are reachable - the guard has already confirmed the project exists.
 */
export async function handleCustomDomainRequest(
	event: RequestEvent,
	projectId: string,
	segments: string[]
): Promise<Response> {
	const target = customDomainTarget(segments);
	if (!target) return Response.json({ error: 'not found' }, { status: 404 });

	const origin = event.url.origin;

	if (target.kind === 'config') {
		const entry = AGENT_REGISTRY.auth;
		const agent = agentFetcher(event.platform, entry);
		if (!agent) return missingBinding(entry);
		const response = await agent.fetch(agentUrl(origin, entry, projectId, '/config'));
		if (!response.ok) return toNativeResponse(response as unknown as Response);
		const capabilities = (await response.json()) as Record<string, unknown>;
		return authConfigResponse(capabilities, `${origin}/auth`);
	}

	if (target.kind === 'openapi') {
		return Response.json(buildOpenApiDocument({ projectId, origin, base: origin }), {
			headers: { 'cache-control': 'public, max-age=300' }
		});
	}

	const { entry } = target;
	const agent = agentFetcher(event.platform, entry);
	if (!agent) return missingBinding(entry);

	// Re-encode each decoded segment and verify the URL parser did not move the
	// path: a decoded `..` would otherwise climb out of a public prefix into
	// the operator surface (the traversal agentProxyUrl exists to stop).
	const restEncoded = segments.slice(1).map(encodeURIComponent).join('/');
	const encodedPath =
		`${entry.manifest.proxy.agentBasePath}${restEncoded ? `/${restEncoded}` : ''}` || '/';
	const url = new URL(agentUrl(origin, entry, projectId, `${encodedPath}${event.url.search}`));
	const expected = `/agents/${entry.manifest.worker}/${projectId}${encodedPath}`;
	if (url.pathname !== expected) {
		return Response.json({ error: 'invalid agent path' }, { status: 400 });
	}

	const request = event.request;
	// Upgrades must pass through untouched - a 101 cannot be re-wrapped.
	if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
		return agent.fetch(url.toString(), {
			method: request.method,
			headers: [...request.headers]
		}) as unknown as Promise<Response>;
	}

	const headers = new Headers(request.headers);
	// Carry the edge-resolved country; a client must not spoof it.
	headers.delete('cf-ipcountry');
	const country = (request as Request & { cf?: { country?: string } }).cf?.country;
	if (country) headers.set('cf-ipcountry', country);

	const body =
		request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();

	// url + init, never a Request: the dev binding is a miniflare proxy that
	// cannot consume Requests from the Node realm. redirect: 'manual' so OAuth
	// and emailed-link 302s reach the browser instead of being replayed against
	// the service binding.
	const response = await agent.fetch(url.toString(), {
		method: request.method,
		headers: [...headers],
		body,
		redirect: 'manual'
	});
	return toNativeResponse(response as unknown as Response);
}

function missingBinding(entry: AppAgentEntry): Response {
	Sentry.captureMessage(`${entry.binding} service binding is not available`, {
		level: 'error'
	});
	return Response.json({ error: 'service unavailable' }, { status: 503 });
}
