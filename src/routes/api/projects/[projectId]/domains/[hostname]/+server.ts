import { json } from '@sveltejs/kit';
import { assertProjectId } from '$lib/server/agents';
import { removeProjectDomain } from '$lib/server/domains';
import type { RequestHandler } from './$types';

export const DELETE: RequestHandler = async ({ params, platform }) => {
	const projectId = assertProjectId(params.projectId);
	const removed = await removeProjectDomain(platform, projectId, params.hostname);
	if (!removed) return json({ error: 'no such domain' }, { status: 404 });
	return json({ deleted: true });
};
