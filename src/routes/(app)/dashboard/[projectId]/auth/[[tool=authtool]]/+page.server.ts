import type { AuthAnalytics, AuthOverview } from '$lib/agents';
import { signInSchema, signUpSchema } from '$lib/schemas/auth';
import { serverError } from '$lib/server/agents';
import { agentUrl, assertProjectId, requireAuthAgent } from '$lib/server/auth-agent';
import { redirect } from '@sveltejs/kit';
import { superValidate } from 'sveltekit-superforms';
import { zod4 } from 'sveltekit-superforms/adapters';
import { z } from 'zod';
import type { PageServerLoad } from './$types';

/** Pre-split deep links used ?tab=; the tool is a route segment now. */
const LEGACY_TABS: Record<string, string> = {
	sessions: 'sessions',
	roles: 'roles',
	settings: 'settings',
	playground: 'playground',
	setup: 'integration'
};

// Zod 4.6 emits a root `$ref` for a schema carrying `.meta({ id })`, which the
// superforms adapter cannot read ("No shape could be created"). Build form
// schemas from the same shape without the id metadata; OpenAPI keeps the
// id-bearing schemas from `$lib/schemas/auth`.
const signUpFormSchema = z.object(signUpSchema.shape);
const signInFormSchema = z.object(signInSchema.shape);

export const load: PageServerLoad = async ({ params, url, platform }) => {
	const projectId = assertProjectId(params.projectId);

	if (!params.tool) {
		const legacy = LEGACY_TABS[url.searchParams.get('tab') ?? ''];
		if (legacy) redirect(308, `/dashboard/${projectId}/auth/${legacy}`);
	}

	const agent = requireAuthAgent(platform);

	const [overviewRes, analyticsRes] = await Promise.all([
		agent.fetch(agentUrl(url.origin, projectId, '/overview')),
		agent.fetch(agentUrl(url.origin, projectId, '/analytics'))
	]);
	if (!overviewRes.ok || !analyticsRes.ok) {
		serverError(502, `auth agent responded with ${overviewRes.status}/${analyticsRes.status}`);
	}

	return {
		projectId,
		overview: (await overviewRes.json()) as AuthOverview,
		analytics: (await analyticsRes.json()) as AuthAnalytics,
		// Forms start empty; the playground's "New identity" dice fills demo values.
		signUpForm: await superValidate(zod4(signUpFormSchema), { id: 'sign-up' }),
		signInForm: await superValidate(zod4(signInFormSchema), { id: 'sign-in' })
	};
};
