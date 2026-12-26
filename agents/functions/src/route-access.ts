/**
 * Who may call which route - enforced by the agent itself, not only by
 * whatever sits in front of it.
 *
 * The console guard IS the gate for the operator plane on a self-hosted
 * deployment, where this worker has no public hostname and every request
 * arrives through the dashboard's service binding. A consumer of the published
 * package deploys the opposite shape: the default handler is re-exported from
 * THEIR public Worker, where the manifest is a file nobody reads at request
 * time. The invoke path is fine (it carries its own per-function JWT gate); the
 * OPERATOR paths (`/admin/*`, `/overview`) carry none.
 *
 * So the operator plane is CLOSED unless the deployment declares this Worker
 * control-plane-only. Default deny, and the refusal is the ordinary 404 byte
 * for byte. `ROUTES` mirrors `flarebase.agent.json` and the unit test fails if
 * the two disagree.
 */

export type RouteAccess = 'public' | 'operator';

export interface RouteRule {
	path: string;
	access: RouteAccess;
}

/** Mirrors the `routes` block of `flarebase.agent.json`. */
export const ROUTES: readonly RouteRule[] = [
	{ path: '/functions/admin/*', access: 'operator' },
	{ path: '/functions/overview', access: 'operator' },
	{ path: '/functions/*', access: 'public' }
];

/** `/agents/<worker>/<projectId>` plus the sub-path the agent dispatches on. */
const AGENT_PATH = /^\/agents\/[^/]+\/[^/]+(\/.*)?$/;

export function routeAccess(subPath: string): RouteAccess {
	for (const rule of ROUTES) {
		if (rule.path.endsWith('/*')) {
			const prefix = rule.path.slice(0, -2);
			if (subPath === prefix || subPath.startsWith(`${prefix}/`)) return rule.access;
		} else if (subPath === rule.path) {
			return rule.access;
		}
	}
	return 'operator';
}

/**
 * Set only on a Worker that serves no public hostname of its own, where a
 * control plane in front has already authorized the caller.
 */
export function operatorApiExposed(env: { EXPOSE_OPERATOR_API?: string }): boolean {
	return env.EXPOSE_OPERATOR_API === 'true';
}

/**
 * The 404 to answer with, or null to carry on. Everything that is not a
 * declared-public agent route is refused, `/internal/*` included.
 */
export function gateOperatorRoutes(
	url: URL,
	env: { EXPOSE_OPERATOR_API?: string }
): Response | null {
	if (operatorApiExposed(env)) return null;
	if (/%2e/i.test(url.pathname)) return notFound();
	const match = AGENT_PATH.exec(url.pathname);
	if (match && routeAccess(match[1] ?? '/') === 'public') return null;
	return notFound();
}

function notFound(): Response {
	return Response.json({ error: 'not found' }, { status: 404 });
}
