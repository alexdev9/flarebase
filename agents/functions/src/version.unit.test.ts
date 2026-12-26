import assert from 'node:assert/strict';
import test from 'node:test';
import { envKeySchema, functionDeployInputSchema, functionNameSchema } from './schemas.js';
import { canonicalJson, codeVersion, workerCacheId } from './version.js';

test('canonicalJson sorts keys at every level', () => {
	assert.equal(canonicalJson({ b: 1, a: { d: 2, c: 3 } }), '{"a":{"c":3,"d":2},"b":1}');
});

test('codeVersion is stable across module key order and changes with code', async () => {
	const a = await codeVersion('index.js', { 'index.js': 'a', 'b.js': 'b' });
	const b = await codeVersion('index.js', { 'b.js': 'b', 'index.js': 'a' });
	const c = await codeVersion('index.js', { 'index.js': 'a2', 'b.js': 'b' });
	assert.equal(a, b);
	assert.notEqual(a, c);
});

test('workerCacheId changes when env changes (a rotated secret gets a fresh isolate)', async () => {
	const version = await codeVersion('index.js', { 'index.js': 'a' });
	const one = await workerCacheId('p1', 'fn', version, { KEY: 'one' });
	const two = await workerCacheId('p1', 'fn', version, { KEY: 'two' });
	const same = await workerCacheId('p1', 'fn', version, { KEY: 'one' });
	assert.notEqual(one, two);
	assert.equal(one, same);
});

test('deploy input accepts code sugar or a module map, never both, and validates mainModule', () => {
	assert.ok(functionDeployInputSchema.safeParse({ code: 'export default {}' }).success);
	assert.ok(
		functionDeployInputSchema.safeParse({
			mainModule: 'index.js',
			modules: { 'index.js': 'x' }
		}).success
	);
	assert.ok(!functionDeployInputSchema.safeParse({}).success);
	assert.ok(
		!functionDeployInputSchema.safeParse({
			code: 'x',
			mainModule: 'index.js',
			modules: { 'index.js': 'x' }
		}).success
	);
	assert.ok(
		!functionDeployInputSchema.safeParse({ mainModule: 'missing.js', modules: { 'a.js': 'x' } })
			.success
	);
});

test('function names and env keys are validated', () => {
	assert.ok(functionNameSchema.safeParse('food-analyze').success);
	assert.ok(!functionNameSchema.safeParse('Food_Analyze').success);
	assert.ok(envKeySchema.safeParse('llm_key').success);
	assert.ok(!envKeySchema.safeParse('1BAD').success);
	assert.ok(!envKeySchema.safeParse('BAD-KEY').success);
});

test('deploy input rejects bad module names and bundles over the total limit', () => {
	assert.ok(
		!functionDeployInputSchema.safeParse({
			mainModule: 'index.js',
			modules: { 'index.js': 'x', '../evil.js': 'x' }
		}).success
	);
	const big = 'x'.repeat(1_500_000);
	assert.ok(
		!functionDeployInputSchema.safeParse({
			mainModule: 'index.js',
			modules: { 'index.js': big, 'b.js': big }
		}).success
	);
});
