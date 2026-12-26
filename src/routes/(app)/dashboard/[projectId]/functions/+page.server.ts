import { AGENT_REGISTRY } from '$lib/agent-registry';
import { functionsOverviewSchema, type FunctionsOverview } from '$lib/agents';
import { agentFetcher, agentUrl, assertProjectId, serverError } from '$lib/server/agents';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, url, platform }) => {
	const projectId = assertProjectId(params.projectId);
	const entry = AGENT_REGISTRY.functions;
	const agent = agentFetcher(platform, entry);

	// Same degradation as the overview card: a fork that has not deployed the
	// functions agent still renders the page, with the not-configured banner.
	if (!agent) {
		const overview: FunctionsOverview = {
			projectId,
			provisionedAt: null,
			functions: [],
			env: [],
			configured: false
		};
		return { projectId, overview };
	}

	const response = await agent.fetch(agentUrl(url.origin, entry, projectId, '/functions/overview'));
	if (!response.ok) {
		serverError(502, 'the functions agent is unavailable');
	}
	const overview = functionsOverviewSchema.safeParse(await response.json());
	if (!overview.success) {
		serverError(502, 'the functions agent is unavailable');
	}

	return { projectId, overview: overview.data };
};
