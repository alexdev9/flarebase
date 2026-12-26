import { AGENT_REGISTRY } from '$lib/agent-registry';
import {
	agentProxyUrl,
	agentSegment,
	assertProjectId,
	requireAgent,
	toNativeResponse
} from '$lib/server/agents';
import type { RequestHandler } from './$types';

/**
 * Public passthrough for the functions agent's invoke path
 * (`/functions/<name>`). Each function carries its own JWT gate inside the
 * Durable Object: `verifyJwt` on requires a verified project JWT, off lets
 * webhook-style callers authenticate themselves. The response streams straight
 * back, so SSE works end to end.
 */
const proxy: RequestHandler = async ({ params, request, url, platform }) => {
	const projectId = assertProjectId(params.projectId);
	const entry = AGENT_REGISTRY.functions;
	const agent = requireAgent(platform, entry);

	// agentProxyUrl: this prefix is PUBLIC, and the operator surface lives
	// INSIDE it at /functions/admin - so a decoded `%2F` in `params.name` would
	// stay under the prefix and still cross into admin. Re-encode the segment
	// so the agent sees one name and rejects `admin/functions` on its grammar.
	const target = agentProxyUrl(
		url.origin,
		entry,
		projectId,
		'/functions',
		agentSegment(params.name),
		url.search
	);
	const body =
		request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();
	const headers = new Headers(request.headers);
	const country = (request as Request & { cf?: { country?: string } }).cf?.country;
	// Service-binding requests do not retain the outer request.cf object.
	if (country) headers.set('cf-ipcountry', country);

	// Pass url + init (not a Request object): in dev the service binding is a
	// miniflare proxy that can't consume Requests from the Node realm.
	const response = await agent.fetch(target, {
		method: request.method,
		headers: [...headers],
		body
	});
	return toNativeResponse(response as unknown as Response);
};

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
