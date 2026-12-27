import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import {
	expect,
	request as playwrightRequest,
	test,
	type APIRequestContext
} from '@playwright/test';
import {
	authPath,
	ensureProject,
	FUNCTIONS_PROJECT,
	functionAdminEnvPath,
	functionAdminFunctionsPath,
	functionAdminPath,
	functionInvokePath,
	functionsOverviewPath,
	uniqueEmail
} from './helpers';

/**
 * The functions agent end to end: deploy/invoke through the console proxy,
 * the per-function JWT gate (on and off), project env visibility, SSE
 * passthrough, waitUntil not blocking the response, and the operator-only
 * admin surface.
 */

async function anonymousContext(baseURL: string | undefined): Promise<APIRequestContext> {
	const base = baseURL ?? process.env.BASE_URL ?? 'http://localhost:8797';
	// Explicit empty storageState: newContext inherits the test's operator
	// session otherwise, and a guard test with a session proves nothing.
	return playwrightRequest.newContext({
		baseURL: base,
		extraHTTPHeaders: { origin: base },
		storageState: { cookies: [], origins: [] }
	});
}

async function projectUserToken(
	baseURL: string | undefined,
	prefix: string,
	project: string
): Promise<string> {
	const anon = await anonymousContext(baseURL);
	try {
		const signUp = await anon.post(authPath(project, 'sign-up/email'), {
			data: {
				name: 'Functions Spec User',
				email: uniqueEmail(prefix),
				password: 'functions-spec-password-1'
			}
		});
		expect(signUp.ok(), await signUp.text()).toBeTruthy();
		const sessionToken = signUp.headers()['set-auth-token'];
		expect(sessionToken, 'set-auth-token must be exposed for external clients').toBeTruthy();
		const token = await anon.get(authPath(project, 'token'), {
			headers: { authorization: `Bearer ${sessionToken}` }
		});
		expect(token.ok(), await token.text()).toBeTruthy();
		const { token: jwt } = await token.json();
		expect(jwt).toBeTruthy();
		return jwt;
	} finally {
		await anon.dispose();
	}
}

test.describe('functions agent', () => {
	test.beforeAll(async ({ request }) => {
		await ensureProject(request, FUNCTIONS_PROJECT);
	});

	test('the overview reports a configured install', async ({ request }) => {
		const response = await request.get(functionsOverviewPath(FUNCTIONS_PROJECT));
		expect(response.ok(), await response.text()).toBeTruthy();
		const overview = await response.json();
		expect(overview.projectId).toBe(FUNCTIONS_PROJECT);
		expect(overview.configured).toBe(true);
		expect(Array.isArray(overview.functions)).toBe(true);
		expect(Array.isArray(overview.env)).toBe(true);
	});

	test('deploys a function, exposes project env, and invokes it without a JWT when verifyJwt is off', async ({
		request
	}) => {
		const envSet = await request.put(functionAdminEnvPath(FUNCTIONS_PROJECT, 'SPEC_SECRET'), {
			data: { value: 'from-env' }
		});
		expect(envSet.ok(), await envSet.text()).toBeTruthy();

		const deploy = await request.put(functionAdminPath(FUNCTIONS_PROJECT, 'hello'), {
			data: {
				verifyJwt: false,
				code: `Deno.serve(async () => Response.json({ secret: Deno.env.get('SPEC_SECRET') ?? null, fn: Deno.env.get('FLAREBASE_FUNCTION_NAME') }));`
			}
		});
		expect(deploy.ok(), await deploy.text()).toBeTruthy();
		const { function: deployed } = await deploy.json();
		expect(deployed.name).toBe('hello');
		expect(deployed.verifyJwt).toBe(false);

		const anon = await anonymousContext(test.info().project.use.baseURL);
		try {
			const response = await anon.post(functionInvokePath(FUNCTIONS_PROJECT, 'hello'));
			expect(response.ok(), await response.text()).toBeTruthy();
			const body = await response.json();
			expect(body).toEqual({ secret: 'from-env', fn: 'hello' });
		} finally {
			await anon.dispose();
		}
	});

	test('verifyJwt on refuses anonymous callers and accepts a project JWT', async ({
		request,
		baseURL
	}) => {
		const deploy = await request.put(functionAdminPath(FUNCTIONS_PROJECT, 'secure'), {
			data: {
				verifyJwt: true,
				code: `export default { fetch: () => Response.json({ ok: true }) };`
			}
		});
		expect(deploy.ok(), await deploy.text()).toBeTruthy();

		const anon = await anonymousContext(baseURL);
		try {
			const denied = await anon.post(functionInvokePath(FUNCTIONS_PROJECT, 'secure'));
			expect(denied.status()).toBe(401);

			const jwt = await projectUserToken(baseURL, 'functions-secure', FUNCTIONS_PROJECT);
			const allowed = await anon.post(functionInvokePath(FUNCTIONS_PROJECT, 'secure'), {
				headers: { authorization: `Bearer ${jwt}` }
			});
			expect(allowed.ok(), await allowed.text()).toBeTruthy();
			expect(await allowed.json()).toEqual({ ok: true });
		} finally {
			await anon.dispose();
		}
	});

	test('streams SSE through the invoke proxy and does not wait for EdgeRuntime.waitUntil', async ({
		request
	}) => {
		const deploy = await request.put(functionAdminPath(FUNCTIONS_PROJECT, 'stream'), {
			data: {
				verifyJwt: false,
				code: `Deno.serve(async () => {
					EdgeRuntime.waitUntil(scheduler.wait(3000));
					const stream = new ReadableStream({
						start(controller) {
							const encoder = new TextEncoder();
							controller.enqueue(encoder.encode('data: one\\n\\n'));
							controller.enqueue(encoder.encode('data: two\\n\\n'));
							controller.close();
						}
					});
					return new Response(stream, { headers: { 'content-type': 'text/event-stream' } });
				});`
			}
		});
		expect(deploy.ok(), await deploy.text()).toBeTruthy();

		const anon = await anonymousContext(test.info().project.use.baseURL);
		try {
			const started = Date.now();
			const response = await anon.post(functionInvokePath(FUNCTIONS_PROJECT, 'stream'));
			const text = await response.text();
			const elapsed = Date.now() - started;
			expect(response.ok(), text).toBeTruthy();
			expect(response.headers()['content-type']).toContain('text/event-stream');
			expect(text).toContain('data: one');
			expect(text).toContain('data: two');
			// The 3s background task must not hold the response.
			expect(elapsed).toBeLessThan(1500);
		} finally {
			await anon.dispose();
		}
	});

	test('EdgeRuntime.waitUntil still runs after the response on a warm isolate', async ({
		request
	}) => {
		const hits: string[] = [];
		const server = createServer((req, res) => {
			hits.push(req.url ?? '');
			res.writeHead(204).end();
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const port = (server.address() as AddressInfo).port;
		try {
			const deploy = await request.put(functionAdminPath(FUNCTIONS_PROJECT, 'warm-bg'), {
				data: {
					verifyJwt: false,
					code: `Deno.serve(async () => {
						EdgeRuntime.waitUntil((async () => {
							await scheduler.wait(200);
							await fetch('http://127.0.0.1:${port}/hit');
						})());
						return new Response('ok');
					});`
				}
			});
			expect(deploy.ok(), await deploy.text()).toBeTruthy();

			const anon = await anonymousContext(test.info().project.use.baseURL);
			try {
				// The first invoke creates the isolate, the second reuses it. The
				// loopback capability is baked into the cached WorkerCode env, so an
				// invoke id stored there would be the FIRST invoke's forever - the id
				// must ride the request instead.
				for (let i = 0; i < 2; i++) {
					const response = await anon.post(functionInvokePath(FUNCTIONS_PROJECT, 'warm-bg'));
					expect(response.ok(), await response.text()).toBeTruthy();
					await expect.poll(() => hits.length, { timeout: 3000 }).toBe(i + 1);
				}
			} finally {
				await anon.dispose();
			}
			const removed = await request.delete(functionAdminPath(FUNCTIONS_PROJECT, 'warm-bg'));
			expect(removed.ok(), await removed.text()).toBeTruthy();
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});

	test('the admin surface is operator-only', async ({ baseURL }) => {
		const anon = await anonymousContext(baseURL);
		try {
			const response = await anon.get(functionAdminFunctionsPath(FUNCTIONS_PROJECT));
			const body = await response.text();
			expect([401, 403], body).toContain(response.status());
		} finally {
			await anon.dispose();
		}
	});

	test('an encoded slash cannot reach the admin surface through the public invoke route', async ({
		baseURL
	}) => {
		const anon = await anonymousContext(baseURL);
		try {
			const list = await anon.get(`/api/projects/${FUNCTIONS_PROJECT}/functions/admin%2Ffunctions`);
			expect([400, 401, 403, 404], await list.text()).toContain(list.status());

			const deploy = await anon.put(
				`/api/projects/${FUNCTIONS_PROJECT}/functions/admin%2Ffunctions%2Fpwned`,
				{
					data: {
						verifyJwt: false,
						code: `export default { fetch: () => new Response('pwned') };`
					}
				}
			);
			expect([400, 401, 403, 404], await deploy.text()).toContain(deploy.status());

			const invoke = await anon.post(functionInvokePath(FUNCTIONS_PROJECT, 'pwned'));
			expect(invoke.status()).toBe(404);
		} finally {
			await anon.dispose();
		}
	});

	test('deletes a function and the invoke path 404s afterwards', async ({ request }) => {
		const deploy = await request.put(functionAdminPath(FUNCTIONS_PROJECT, 'temp'), {
			data: { verifyJwt: false, code: `export default { fetch: () => new Response('ok') };` }
		});
		expect(deploy.ok(), await deploy.text()).toBeTruthy();
		const removed = await request.delete(functionAdminPath(FUNCTIONS_PROJECT, 'temp'));
		expect(removed.ok(), await removed.text()).toBeTruthy();
		const invoke = await request.post(functionInvokePath(FUNCTIONS_PROJECT, 'temp'));
		expect(invoke.status()).toBe(404);
	});
});
