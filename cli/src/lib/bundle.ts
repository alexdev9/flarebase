import { build, type Plugin } from 'esbuild';
import { UserError } from './log.js';

/**
 * Bundles one function entry file into the `{ mainModule, modules }` shape the
 * functions agent stores.
 *
 * The output runs in a Cloudflare Dynamic Worker, so: ESM, browser/worker
 * resolution conditions, `node:*` and `cloudflare:*` left external (the agent
 * enables `nodejs_compat` on the loaded Worker), and Deno's `npm:` specifier
 * prefix stripped so Supabase-style `import ... from "npm:pkg@^1"` resolves
 * from the operator's node_modules.
 */

export interface BundledFunction {
	mainModule: string;
	modules: Record<string, string>;
}

const npmPrefixPlugin: Plugin = {
	name: 'flarebase-npm-prefix',
	setup(pluginBuild) {
		pluginBuild.onResolve({ filter: /^npm:/ }, async (args) => {
			const result = await pluginBuild.resolve(args.path.slice(4), {
				resolveDir: args.resolveDir,
				kind: args.kind
			});
			if (result.errors.length > 0) return { errors: result.errors };
			return { path: result.path, namespace: result.namespace, external: result.external };
		});
	}
};

export async function bundleFunction(entryFile: string): Promise<BundledFunction> {
	let result;
	try {
		result = await build({
			entryPoints: [entryFile],
			bundle: true,
			write: false,
			format: 'esm',
			platform: 'browser',
			target: 'es2022',
			conditions: ['workerd', 'worker', 'browser'],
			mainFields: ['browser', 'module', 'main'],
			external: ['node:*', 'cloudflare:*'],
			plugins: [npmPrefixPlugin],
			logLevel: 'silent'
		});
	} catch (cause) {
		const errors =
			(cause as { errors?: Array<{ text: string; location?: { file?: string } | null }> }).errors ??
			[];
		const detail = errors.length
			? errors
					.map((error) => `${error.location?.file ? `${error.location.file}: ` : ''}${error.text}`)
					.join('\n  ')
			: cause instanceof Error
				? cause.message
				: String(cause);
		throw new UserError(`Could not bundle ${entryFile}:\n  ${detail}`);
	}

	const output = result.outputFiles?.[0];
	if (!output) throw new UserError(`esbuild produced no output for ${entryFile}`);
	return { mainModule: 'index.js', modules: { 'index.js': output.text } };
}
