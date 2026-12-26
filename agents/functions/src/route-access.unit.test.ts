import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { ROUTES, gateOperatorRoutes, routeAccess } from './route-access.js';

/**
 * The gate only ever runs in deployments we do not operate (a consumer's
 * public Worker, where `EXPOSE_OPERATOR_API` is unset) - every environment we
 * run sets the flag and the gate is a no-op. These tests are the coverage for
 * the other shape.
 */

const manifest = JSON.parse(
	readFileSync(
		fileURLToPath(new URL('../flarebase.agent.json', import.meta.url).href),
		'utf8'
	).replace(/^\uFEFF/, '')
) as { routes: { path: string; access: string }[] };

test('the route table mirrors the manifest', () => {
	assert.deepEqual([...ROUTES], manifest.routes);
});

test('only the invoke paths are public', () => {
	assert.equal(routeAccess('/functions/hello'), 'public');
	assert.equal(routeAccess('/functions/overview'), 'operator');
	assert.equal(routeAccess('/functions/admin/functions/hello'), 'operator');
	assert.equal(routeAccess('/functions/admin/env'), 'operator');
	assert.equal(routeAccess('/'), 'operator');
	assert.equal(routeAccess('/whatever-comes-next'), 'operator');
});

const gate = (path: string, env: { EXPOSE_OPERATOR_API?: string } = {}) =>
	gateOperatorRoutes(new URL(`https://app.example${path}`), env);

test('a public Worker serves the invoke paths and nothing else', () => {
	assert.equal(gate('/agents/flarebase-functions-agent/p1/functions/hello'), null);
	for (const path of [
		'/agents/flarebase-functions-agent/p1/functions/overview',
		'/agents/flarebase-functions-agent/p1/functions/admin/functions/hello',
		'/agents/flarebase-functions-agent/p1/functions/admin/env',
		'/agents/flarebase-functions-agent/p1',
		'/internal/projects/p1'
	]) {
		assert.equal(gate(path)?.status, 404, path);
	}
});

test('EXPOSE_OPERATOR_API opens the operator plane', () => {
	const env = { EXPOSE_OPERATOR_API: 'true' };
	assert.equal(
		gate('/agents/flarebase-functions-agent/p1/functions/admin/functions/hello', env),
		null
	);
	assert.equal(gate('/agents/flarebase-functions-agent/p1/functions/overview', env), null);
	assert.equal(gate('/internal/projects/p1', env), null);
});

test('encoded dot segments cannot cross into the operator plane', () => {
	assert.equal(
		gate('/agents/flarebase-functions-agent/p1/functions/%2e%2e/admin/functions/hello')?.status,
		404
	);
});
