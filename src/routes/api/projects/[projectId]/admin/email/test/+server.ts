import {
	agentUrl,
	assertProjectId,
	requireAuthAgent,
	toNativeResponse
} from '$lib/server/auth-agent';
import { emailTestSchema } from '$lib/schemas/auth';
import { json, type RequestHandler } from '@sveltejs/kit';

export const POST: RequestHandler = async ({ params, request, url, platform }) => {
	const projectId = assertProjectId(params.projectId);
	const agent = requireAuthAgent(platform);
	const payload = emailTestSchema.safeParse(await request.json().catch(() => null));
	if (!payload.success) {
		return json({ error: 'Enter a valid recipient email address.' }, { status: 400 });
	}
	const response = await agent.fetch(agentUrl(url.origin, projectId, '/admin/email/test'), {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(payload.data)
	});
	return toNativeResponse(response as unknown as Response);
};
