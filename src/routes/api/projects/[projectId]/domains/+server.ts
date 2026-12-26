import { json } from '@sveltejs/kit';
import { assertProjectId } from '$lib/server/agents';
import { addProjectDomain, listProjectDomains } from '$lib/server/domains';
import type { RequestHandler } from './$types';

/**
 * Project custom domains. Operator-only by guard default and deliberately NOT
 * on the service-key surface: a key must not be able to point a hostname at
 * its project or take one away.
 */

export const GET: RequestHandler = async ({ params, platform }) => {
	const projectId = assertProjectId(params.projectId);
	return json({ domains: await listProjectDomains(platform, projectId) });
};

export const POST: RequestHandler = async ({ params, request, platform, url }) => {
	const projectId = assertProjectId(params.projectId);
	const body = (await request.json().catch(() => null)) as { hostname?: unknown } | null;
	const result = await addProjectDomain(platform, projectId, body, url.hostname);
	if (!result.ok) return json({ error: result.error }, { status: result.status });
	return json({ domain: result.domain }, { status: 201 });
};
