import { expect, test } from '@playwright/test';
import { SEED_PROJECT } from './helpers';

/**
 * Project custom domains: operator-managed hostname -> project mappings, and
 * Host-header routing to the project's PUBLIC API only.
 *
 * Playwright's request context lets a test override the Host header while
 * still dialling the local stack, which is exactly how an attached custom
 * domain arrives at the console Worker.
 */
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.slice(0, 10);
const projectId = `e2e-dom-${run}`;
const otherProjectId = `e2e-dom2-${run}`;
const hostname = `api-${run}.example.com`;
const otherHostname = `api2-${run}.example.com`;

test.describe('project custom domains', () => {
	test.beforeAll(async ({ request }) => {
		for (const id of [projectId, otherProjectId]) {
			const created = await request.post('/api/registry/projects', {
				data: { id, name: 'Domains Spec' }
			});
			expect(created.status(), await created.text()).toBe(201);
		}
	});

	test.afterAll(async ({ request }) => {
		for (const id of [projectId, otherProjectId]) {
			await request.delete(`/api/registry/projects/${id}`);
		}
	});

	test('add, list, route by Host, and remove', async ({ request }) => {
		const added = await request.post(`/api/projects/${projectId}/domains`, {
			data: { hostname: hostname.toUpperCase() }
		});
		expect(added.status(), await added.text()).toBe(201);
		expect((await added.json()).domain.hostname).toBe(hostname);

		const listed = await request.get(`/api/projects/${projectId}/domains`);
		expect(listed.status()).toBe(200);
		expect((await listed.json()).domains.map((d: { hostname: string }) => d.hostname)).toContain(
			hostname
		);

		// The public auth surface answers at the custom domain root.
		const session = await request.get('/auth/get-session', { headers: { host: hostname } });
		expect(session.status(), await session.text()).toBe(200);

		// /config reports the custom-domain auth base URL, not the console path.
		const config = await request.get('/config', { headers: { host: hostname } });
		expect(config.status()).toBe(200);
		expect((await config.json()).authBaseUrl).toBe(`http://${hostname}/auth`);

		// The OpenAPI document addresses the custom domain and omits the console
		// endpoints, which do not exist on it.
		const openapi = await request.get('/openapi.json', { headers: { host: hostname } });
		expect(openapi.status()).toBe(200);
		const document = await openapi.json();
		expect(document.servers[0].url).toBe(`http://${hostname}`);
		expect(document.paths['/domains']).toBeUndefined();
		expect(document.paths['/branches']).toBeUndefined();
		expect(document.paths['/auth/get-session']).toBeDefined();

		// Operator surfaces stay on the console: 404 on the custom domain.
		for (const path of ['/db/overview', '/admin/users', `/api/projects/${projectId}/overview`]) {
			const denied = await request.get(path, { headers: { host: hostname } });
			expect(denied.status(), path).toBe(404);
		}

		// A hostname is globally unique: another project cannot claim it.
		const conflict = await request.post(`/api/projects/${otherProjectId}/domains`, {
			data: { hostname }
		});
		expect(conflict.status()).toBe(409);

		// Hostname grammar: no scheme, port, or path.
		const invalid = await request.post(`/api/projects/${otherProjectId}/domains`, {
			data: { hostname: 'https://bad.example.com' }
		});
		expect(invalid.status()).toBe(400);

		// Removing stops routing on the next request (no positive cache).
		const removed = await request.delete(
			`/api/projects/${projectId}/domains/${encodeURIComponent(hostname)}`
		);
		expect(removed.status()).toBe(200);
		const gone = await request.get('/config', { headers: { host: hostname } });
		expect(gone.status()).toBe(404);

		// And the hostname is free for another project.
		const reAdded = await request.post(`/api/projects/${otherProjectId}/domains`, {
			data: { hostname }
		});
		expect(reAdded.status(), await reAdded.text()).toBe(201);
		const otherConfig = await request.get('/config', { headers: { host: hostname } });
		expect(otherConfig.status()).toBe(200);
		expect((await otherConfig.json()).authBaseUrl).toBe(`http://${hostname}/auth`);

		// The other project's domain works independently.
		const otherAdded = await request.post(`/api/projects/${otherProjectId}/domains`, {
			data: { hostname: otherHostname }
		});
		expect(otherAdded.status()).toBe(201);
	});

	test('deleting a project drops its domains', async ({ request }) => {
		const probe = `api-del-${run}.example.com`;
		const added = await request.post(`/api/projects/${projectId}/domains`, {
			data: { hostname: probe }
		});
		expect(added.status(), await added.text()).toBe(201);

		const deleted = await request.delete(`/api/registry/projects/${projectId}`);
		expect(deleted.ok(), await deleted.text()).toBeTruthy();

		// Hostname no longer routes to the deleted project...
		const gone = await request.get('/config', { headers: { host: probe } });
		expect(gone.status()).toBe(404);
		// ...and is claimable by a live project.
		const reclaimed = await request.post(`/api/projects/${otherProjectId}/domains`, {
			data: { hostname: probe }
		});
		expect(reclaimed.status(), await reclaimed.text()).toBe(201);
	});
});

test.describe('custom domain management is operator-only', () => {
	test.use({ storageState: { cookies: [], origins: [] } });

	test('anonymous callers cannot add or remove domains', async ({ request }) => {
		const added = await request.post(`/api/projects/${SEED_PROJECT}/domains`, {
			data: { hostname: 'anon.example.com' }
		});
		expect(added.status()).toBe(401);

		const removed = await request.delete(
			`/api/projects/${SEED_PROJECT}/domains/${encodeURIComponent('anon.example.com')}`
		);
		expect(removed.status()).toBe(401);
	});
});
