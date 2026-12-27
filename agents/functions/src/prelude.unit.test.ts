import assert from 'node:assert/strict';
import test from 'node:test';
import { ENTRY_MODULE, PRELUDE_SOURCE, USER_MAIN_MODULE, buildEntryModules } from './prelude.js';

test('the module map keeps user modules and adds the entry shim + user main', () => {
	const modules = buildEntryModules('index.js', {
		'index.js': 'Deno.serve(() => new Response("hi"));',
		'helper.js': 'export const x = 1;'
	});
	assert.deepEqual(Object.keys(modules).sort(), [
		'__flarebase_entry.js',
		'__user_main.js',
		'helper.js',
		'index.js'
	]);
	assert.equal(modules['__user_main.js'], 'Deno.serve(() => new Response("hi"));');
	assert.equal(modules[ENTRY_MODULE], PRELUDE_SOURCE);
	assert.equal(modules['helper.js'], 'export const x = 1;');
});

test('the prelude imports the fixed user-main module and exposes the Deno/EdgeRuntime shims', () => {
	assert.ok(PRELUDE_SOURCE.includes(`import('./${USER_MAIN_MODULE}')`));
	assert.ok(PRELUDE_SOURCE.includes('Deno'));
	assert.ok(PRELUDE_SOURCE.includes('EdgeRuntime'));
	assert.ok(PRELUDE_SOURCE.includes('__bg.begin('));
	// The invoke id must come from the request, never from the cached env.
	assert.ok(PRELUDE_SOURCE.includes('x-flarebase-invoke'));
	assert.ok(PRELUDE_SOURCE.includes('AsyncLocalStorage'));
});
