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

test('worker_loaders is merged by binding name, never duplicated or overwritten', () => {
	const loaderFragment: WranglerFragment = {
		worker_loaders: [{ binding: 'LOADER' }]
	};
	const first = mergeWranglerConfig('{}', loaderFragment);
	assert.deepEqual(JSON.parse(first.text).worker_loaders, [{ binding: 'LOADER' }]);

	const second = mergeWranglerConfig(first.text, loaderFragment);
	assert.equal(second.changes.length, 0);

	const existing = mergeWranglerConfig(
		JSON.stringify({ worker_loaders: [{ binding: 'LOADER', extra: 'mine' }] }),
		loaderFragment
	);
	assert.equal(existing.changes.length, 0);
	assert.deepEqual(JSON.parse(existing.text).worker_loaders, [
		{ binding: 'LOADER', extra: 'mine' }
	]);
});
