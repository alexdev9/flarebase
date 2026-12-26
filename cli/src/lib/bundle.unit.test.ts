import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { bundleFunction } from './bundle.js';

test('bundles TS + a Deno-style npm: import into one ESM module', async () => {
	// The entry lives inside the repo so esbuild's resolver finds root
	// node_modules for the npm: import.
	const dir = await mkdtemp(path.join(process.cwd(), '.bundle-test-'));
	try {
		const entry = path.join(dir, 'fn.ts');
		await writeFile(
			entry,
			`import { parse } from 'npm:jsonc-parser';
const value: { ok: boolean } = { ok: parse('{}', []) !== undefined };
export default { fetch: () => Response.json(value) };
`,
			'utf8'
		);
		const bundled = await bundleFunction(entry);
		assert.equal(bundled.mainModule, 'index.js');
		const code = bundled.modules['index.js'];
		assert.ok(code && code.includes('as default'));
		assert.ok(!code.includes('npm:jsonc-parser'));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
