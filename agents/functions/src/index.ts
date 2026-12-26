import * as Sentry from '@sentry/cloudflare';
import { getAgentByName, routeAgentRequest } from 'agents';
import { WorkerEntrypoint } from 'cloudflare:workers';
import { FlarebaseFunctionsAgent as FunctionsAgentBase } from './agent.js';
import { drainUnusedBody } from './http.js';
import { gateOperatorRoutes } from './route-access.js';
import { projectIdSchema } from './schemas.js';

const sentryOptions = (env: Env) => ({
	dsn: env.SENTRY_DSN,
	environment: env.SENTRY_ENV,
	tracesSampleRate: 0.1,
	enableRpcTracePropagation: true
});

/**
 * Loopback capability handed to every loaded function as `env.__bg`. The
 * prelude's `EdgeRuntime.waitUntil` calls `begin()`/`end()` around each
 * promise. Both delegate to the project's Durable Object, which registers the
 * wait on ITS OWN `ctx.waitUntil` - a dynamic worker's `ctx.waitUntil` is
 * dropped when the parent returns, and survives while the parent's
 * `ctx.waitUntil` is pending (verified in workerd).
 */
export class FunctionBackground extends WorkerEntrypoint<
	Env,
	{ projectId: string; invokeId: string }
> {
	async begin(): Promise<number> {
		const agent = await getAgentByName<Env, FunctionsAgentBase>(
			this.env.FlarebaseFunctionsAgent,
			this.ctx.props.projectId
		);
		return agent.backgroundBegin(this.ctx.props.invokeId);
	}

	async end(token: number): Promise<void> {
		const agent = await getAgentByName<Env, FunctionsAgentBase>(
			this.env.FlarebaseFunctionsAgent,
			this.ctx.props.projectId
		);
		await agent.backgroundEnd(token);
	}
}

class FunctionsService extends WorkerEntrypoint<Env> {
	override async fetch(request: Request): Promise<Response> {
		const response = await this.dispatch(request);
		await drainUnusedBody(request);
		return response;
	}

	private async dispatch(request: Request): Promise<Response> {
		const url = new URL(request.url);

		if (url.pathname === '/health') {
			return Response.json({ service: 'flarebase-functions-agent', status: 'ok' });
		}

		// The invoke paths below are public by design and carry their own
		// per-function JWT gate. The operator plane (/overview, /admin/*, state
		// sync, /internal/*) carries none: the console guard is its gate, and
		// the package cannot assume one exists - the documented consumer install
		// mounts this handler on their own PUBLIC Worker. Closed unless the
		// deployment says otherwise (src/route-access.ts).
		const gated = gateOperatorRoutes(url, this.env);
		if (gated) return gated;

		const erase = url.pathname.match(/^\/internal\/projects\/([^/]+)$/);
		if (erase && request.method === 'DELETE') {
			const projectId = decodeURIComponent(erase[1]);
			if (!projectIdSchema.safeParse(projectId).success) {
				return Response.json({ error: 'invalid project id' }, { status: 400 });
			}
			const agent = await getAgentByName<Env, FunctionsAgentBase>(
				this.env.FlarebaseFunctionsAgent,
				projectId
			);
			await agent.destroy();
			return Response.json({ erased: true });
		}

		const response =
			(await routeAgentRequest(request, this.env)) ??
			Response.json({ error: 'not found' }, { status: 404 });
		return response;
	}
}

export const FlarebaseFunctionsAgent = Sentry.instrumentDurableObjectWithSentry(
	sentryOptions,
	FunctionsAgentBase
);

export type { FunctionsAgentState } from './agent.js';
export type { AssertFunctionsAgentEnv, FunctionsAgentBindings } from './bindings.js';
export type {
	FunctionDeployInput,
	FunctionDetail,
	FunctionEnvKey,
	FunctionsOverview,
	FunctionSummary
} from './schemas.js';

export default Sentry.withSentry(sentryOptions, FunctionsService);
