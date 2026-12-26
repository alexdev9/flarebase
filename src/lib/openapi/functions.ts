import {
	functionDeployInputSchema,
	functionDetailSchema,
	functionEnvKeySchema,
	functionEnvSetInputSchema,
	functionSummarySchema,
	functionsOverviewSchema
} from '$lib/agents';
import {
	jsonBody,
	jsonResponse,
	OPERATOR_SECURITY,
	UNAUTHORIZED,
	type AgentOpenApiModule
} from './shared';

/**
 * Functions agent module: per-project JS bundles executed in Dynamic Workers.
 * The public invoke path takes the project JWT (or none for a
 * `verifyJwt: false` webhook function); everything under `/admin/` is the
 * operator plane (session cookie or service key).
 */

const FUNCTIONS_TAG = 'Functions';

const functionNameParam = {
	name: 'name',
	in: 'path',
	required: true,
	description: 'Function name (1-48 lowercase letters, digits, dashes).',
	schema: { type: 'string' }
};

const envKeyParam = {
	name: 'key',
	in: 'path',
	required: true,
	description: 'Environment variable key.',
	schema: { type: 'string' }
};

/** Any method is forwarded to the function; the operation shape is the same. */
const invokeOperation = {
	tags: [FUNCTIONS_TAG],
	summary: 'Invoke a function',
	description:
		'Runs the deployed function and streams its response back. Requires a project JWT unless the function was deployed with `verifyJwt: false`.',
	security: [{ bearerAuth: [] }],
	parameters: [functionNameParam],
	responses: {
		'200': { description: 'The function response (streamed; may be SSE).' },
		'401': { description: 'Missing or invalid project JWT.' },
		'404': { description: 'No such function.' },
		'503': { description: 'JWT verification or Worker Loader is not configured.' }
	}
};

export const functionsOpenApi: AgentOpenApiModule = {
	tags: [
		{
			name: FUNCTIONS_TAG,
			description: [
				'Edge functions on Cloudflare Dynamic Workers: deploy a bundled JavaScript',
				'module per project (dashboard or CLI) and invoke it over HTTP.',
				'',
				'Invoke with the project JWT as a bearer token; a function deployed with',
				'`verifyJwt: false` authenticates its own callers (webhooks). The response',
				'is streamed straight back, so SSE works. Each function sees the project',
				'env as `Deno.env.get("KEY")` and can call `EdgeRuntime.waitUntil()` for',
				'work that outlives the response.'
			].join('\n')
		}
	],
	schemas: [
		functionsOverviewSchema,
		functionSummarySchema,
		functionDetailSchema,
		functionEnvKeySchema,
		functionDeployInputSchema,
		functionEnvSetInputSchema
	],
	paths: {
		'/functions/overview': {
			get: {
				tags: [FUNCTIONS_TAG],
				summary: 'Functions overview',
				description: 'Functions, env keys, and whether this install has a Worker Loader binding.',
				security: OPERATOR_SECURITY,
				responses: {
					'200': jsonResponse(functionsOverviewSchema, 'The overview.'),
					'401': UNAUTHORIZED
				}
			}
		},
		'/functions/{name}': {
			get: invokeOperation,
			post: invokeOperation,
			put: invokeOperation,
			patch: invokeOperation,
			delete: invokeOperation
		},
		'/functions/admin/functions': {
			get: {
				tags: [FUNCTIONS_TAG],
				summary: 'List functions',
				security: OPERATOR_SECURITY,
				responses: {
					'200': {
						description: 'The functions.',
						content: {
							'application/json': {
								schema: {
									type: 'object',
									properties: {
										functions: {
											type: 'array',
											items: { $ref: '#/components/schemas/FunctionSummary' }
										}
									},
									required: ['functions']
								}
							}
						}
					},
					'401': UNAUTHORIZED
				}
			}
		},
		'/functions/admin/functions/{name}': {
			get: {
				tags: [FUNCTIONS_TAG],
				summary: 'Get a function',
				security: OPERATOR_SECURITY,
				parameters: [functionNameParam],
				responses: {
					'200': jsonResponse(functionDetailSchema, 'The function and its modules.'),
					'401': UNAUTHORIZED,
					'404': { description: 'No such function.' }
				}
			},
			put: {
				tags: [FUNCTIONS_TAG],
				summary: 'Deploy a function',
				description:
					'Create or replace a function. Provide `code` (one JS module) or a pre-bundled `{ mainModule, modules }`. `verifyJwt` omitted keeps the stored value (true for a new function).',
				security: OPERATOR_SECURITY,
				parameters: [functionNameParam],
				requestBody: jsonBody(functionDeployInputSchema, 'The function bundle.'),
				responses: {
					'200': jsonResponse(functionSummarySchema, 'Deployed.'),
					'400': { description: 'Invalid name or bundle.' },
					'401': UNAUTHORIZED
				}
			},
			delete: {
				tags: [FUNCTIONS_TAG],
				summary: 'Delete a function',
				security: OPERATOR_SECURITY,
				parameters: [functionNameParam],
				responses: {
					'200': { description: 'Deleted.' },
					'401': UNAUTHORIZED,
					'404': { description: 'No such function.' }
				}
			}
		},
		'/functions/admin/env': {
			get: {
				tags: [FUNCTIONS_TAG],
				summary: 'List env keys',
				description: 'Key names only; values are write-only through this API.',
				security: OPERATOR_SECURITY,
				responses: {
					'200': {
						description: 'The env keys.',
						content: {
							'application/json': {
								schema: {
									type: 'object',
									properties: {
										env: {
											type: 'array',
											items: { $ref: '#/components/schemas/FunctionEnvKey' }
										}
									},
									required: ['env']
								}
							}
						}
					},
					'401': UNAUTHORIZED
				}
			}
		},
		'/functions/admin/env/{key}': {
			put: {
				tags: [FUNCTIONS_TAG],
				summary: 'Set an env var',
				description:
					'Sets (or replaces) one project-level env var, visible to every function as `Deno.env.get(KEY)`. Rotating a value changes the Dynamic Worker cache id so the next invoke gets a fresh isolate.',
				security: OPERATOR_SECURITY,
				parameters: [envKeyParam],
				requestBody: jsonBody(functionEnvSetInputSchema, 'The value.'),
				responses: {
					'200': { description: 'Set.' },
					'400': { description: 'Invalid key or value.' },
					'401': UNAUTHORIZED
				}
			},
			delete: {
				tags: [FUNCTIONS_TAG],
				summary: 'Delete an env var',
				security: OPERATOR_SECURITY,
				parameters: [envKeyParam],
				responses: {
					'200': { description: 'Deleted.' },
					'401': UNAUTHORIZED,
					'404': { description: 'No such env key.' }
				}
			}
		}
	}
};
