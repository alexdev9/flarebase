import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeWranglerConfig, type WranglerFragment } from './wrangler-config.js';

const fragment: WranglerFragment = {
	main: 'src/index.ts',
	migrations: [{ tag: 'v1', new_sqlite_classes: ['FlarebaseAuthAgent'] }],
	durable_objects: {
		bindings: [{ class_name: 'FlarebaseAuthAgent', name: 'FlarebaseAuthAgent' }]
	}
};

const renames = [{ from: 'AuthAgent', to: 'FlarebaseAuthAgent' }];

const legacyConfig = JSON.stringify(
	{
		migrations: [{ tag: 'v1', new_sqlite_classes: ['AuthAgent'] }],
		durable_objects: { bindings: [{ class_name: 'AuthAgent', name: 'AuthAgent' }] }
	},
	null,
	2
);

test('fresh install declares the new class and never emits a rename migration', () => {
	const merged = mergeWranglerConfig('{}', fragment, renames);
	const config = JSON.parse(merged.text);
	assert.deepEqual(config.migrations, [{ tag: 'v1', new_sqlite_classes: ['FlarebaseAuthAgent'] }]);
	assert.deepEqual(config.durable_objects.bindings, [
		{ class_name: 'FlarebaseAuthAgent', name: 'FlarebaseAuthAgent' }
	]);
});

test('existing install renames the class and repoints the binding instead of adding a new class', () => {
	const merged = mergeWranglerConfig(legacyConfig, fragment, renames);
	const config = JSON.parse(merged.text);
	assert.deepEqual(config.migrations, [
		{ tag: 'v1', new_sqlite_classes: ['AuthAgent'] },
		{ tag: 'v2', renamed_classes: renames }
	]);
	assert.deepEqual(config.durable_objects.bindings, [
		{ class_name: 'FlarebaseAuthAgent', name: 'FlarebaseAuthAgent' }
	]);
});

test('re-running add after the rename is a no-op', () => {
	const first = mergeWranglerConfig(legacyConfig, fragment, renames);
	const second = mergeWranglerConfig(first.text, fragment, renames);
	assert.equal(second.changes.length, 0);
	assert.equal(second.text, first.text);
});
