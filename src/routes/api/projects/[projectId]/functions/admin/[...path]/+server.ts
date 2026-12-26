import { AGENT_REGISTRY } from '$lib/agent-registry';
import { agentProxyUrl, assertProjectId, requireAgent, toNativeResponse } from '$lib/server/agents';
import type { RequestHandler } from './$types';

/**
 * Operator passthrough (console guard) for the functions agent's admin
 * surface: deploy/delete functions, read bundles, manage project env. The
 * agent validates every body; this proxy only forwards.
 */
const proxy: RequestHandler = async ({ params, request, url, platform, locals }) => {
	const projectId = assertProjectId(params.projectId);
	const entry = AGENT_REGISTRY.functions;
	const agent = requireAgent(platform, entry);

	const target = agentProxyUrl(
		url.origin,
		entry,
		projectId,
		'/functions/admin',
		params.path,
		url.search
	);
	const body =
		request.method === 'GET' || request.method === 'HEAD' ? undefined : await request.arrayBuffer();

	const headers: Record<string, string> = {
		'content-type': request.headers.get('content-type') ?? 'application/json'
	};
	if (locals.consoleUser?.id) headers['cfb-operator'] = locals.consoleUser.id;

	const response = await agent.fetch(target, { method: request.method, headers, body });
	return toNativeResponse(response as unknown as Response);
};

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
