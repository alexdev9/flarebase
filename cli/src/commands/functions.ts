import path from 'node:path';
import { bundleFunction } from '../lib/bundle.js';
import { loadConfig } from '../lib/config.js';
import { blank, bold, dim, info, success, UserError } from '../lib/log.js';
import { projectFetch, readManagedConfig, targetProjectId } from '../lib/managed.js';

/**
 * `flarebase functions deploy|list|remove|env` - edge functions on Dynamic
 * Workers.
 *
 * `deploy` bundles TypeScript + npm dependencies (esbuild) into one module and
 * uploads it to the linked console project. The agent stores it and invokes
 * it through the Worker Loader; each version is cached under a content hash,
 * so redeploying unchanged code does not create a new Dynamic Worker.
 */

interface FunctionSummary {
	name: string;
	verifyJwt: boolean;
	version: string;
	updatedAt: string;
}

interface EnvKey {
	key: string;
	updatedAt: string;
}

function usage(): never {
	throw new UserError(
		'Usage: flarebase functions deploy <file> [--name <name>] [--no-verify-jwt|--verify-jwt]\n' +
			'       flarebase functions list\n' +
			'       flarebase functions remove <name>\n' +
			'       flarebase functions env set <KEY=value>\n' +
			'       flarebase functions env ls\n' +
			'       flarebase functions env rm <KEY>'
	);
}

async function failure(response: Response, context: string): Promise<UserError> {
	const body = (await response.json().catch(() => null)) as { error?: string } | null;
	return new UserError(`${context}: ${body?.error ?? `the console responded ${response.status}`}`);
}

/** The linked project's admin base on the console. */
async function linkedTarget(
	projectDir: string
): Promise<{ origin: string; token: string; base: string }> {
	const managed = await readManagedConfig(projectDir);
	if (!managed) {
		throw new UserError('This directory is not initialized.', 'Run `flarebase init` first.');
	}
	const config = await loadConfig();
	if (config.origin !== managed.origin) {
		throw new UserError(
			`This directory is linked to ${managed.origin}, but you are signed in to ${config.origin}.`,
			`Run \`flarebase login ${managed.origin}\` first.`
		);
	}
	const project = targetProjectId(managed.project, null);
	return {
		origin: managed.origin,
		token: config.token,
		base: `/api/projects/${project}/functions/admin`
	};
}

export async function functionsCommand(projectDir: string, rest: string[]): Promise<void> {
	const [subcommand, ...args] = rest;
	if (!subcommand) usage();

	if (subcommand === 'env') {
		await envCommand(projectDir, args);
		return;
	}

	const positional: string[] = [];
	let nameFlag: string | undefined;
	let verifyJwt: boolean | undefined;
	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i];
		if (arg === undefined) continue;
		if (arg === '--name') nameFlag = args[++i];
		else if (arg === '--no-verify-jwt') verifyJwt = false;
		else if (arg === '--verify-jwt') verifyJwt = true;
		else if (arg.startsWith('--')) throw new UserError(`Unknown flag "${arg}".`);
		else positional.push(arg);
	}

	const { origin, token, base } = await linkedTarget(projectDir);

	if (subcommand === 'deploy') {
		const file = positional[0];
		if (!file) usage();
		const entry = path.resolve(projectDir, file);
		const name = nameFlag ?? path.basename(file, path.extname(file));
		const bundle = await bundleFunction(entry);
		const response = await projectFetch(
			origin,
			token,
			`${base}/functions/${encodeURIComponent(name)}`,
			{
				method: 'PUT',
				headers: { 'content-type': 'application/json' },
				// Omitted keeps the stored value, so a redeploy does not silently
				// re-enable the JWT gate on a webhook deployed with --no-verify-jwt.
				body: JSON.stringify(verifyJwt === undefined ? bundle : { ...bundle, verifyJwt })
			}
		);
		if (!response.ok) throw await failure(response, 'Deploy failed');
		const { function: deployed } = (await response.json()) as { function: FunctionSummary };
		success(
			`Deployed ${bold(deployed.name)} (${deployed.version.slice(0, 8)}, verifyJwt: ${deployed.verifyJwt})`
		);
		return;
	}

	if (subcommand === 'list') {
		const response = await projectFetch(origin, token, `${base}/functions`);
		if (!response.ok) throw await failure(response, 'Listing functions failed');
		const { functions } = (await response.json()) as { functions: FunctionSummary[] };
		blank();
		if (!functions.length) {
			info('No functions deployed.');
			return;
		}
		for (const fn of functions) {
			info(
				`  ${bold(fn.name)}  ${dim(`${fn.version.slice(0, 8)}  verifyJwt:${fn.verifyJwt}  ${fn.updatedAt}`)}`
			);
		}
		return;
	}

	if (subcommand === 'remove') {
		const name = positional[0];
		if (!name) usage();
		const response = await projectFetch(
			origin,
			token,
			`${base}/functions/${encodeURIComponent(name)}`,
			{ method: 'DELETE' }
		);
		if (!response.ok) throw await failure(response, 'Removing the function failed');
		success(`Removed ${bold(name)}`);
		return;
	}

	usage();
}

async function envCommand(projectDir: string, args: string[]): Promise<void> {
	const [action, ...rest] = args;
	if (!action) usage();
	const { origin, token, base } = await linkedTarget(projectDir);

	if (action === 'ls') {
		const response = await projectFetch(origin, token, `${base}/env`);
		if (!response.ok) throw await failure(response, 'Listing env failed');
		const { env } = (await response.json()) as { env: EnvKey[] };
		blank();
		if (!env.length) {
			info('No env vars set.');
			return;
		}
		for (const item of env) info(`  ${bold(item.key)}  ${dim(item.updatedAt)}`);
		return;
	}

	if (action === 'set') {
		const pair = rest[0];
		if (!pair) usage();
		const index = pair.indexOf('=');
		if (index <= 0) throw new UserError('Expected KEY=value.');
		const key = pair.slice(0, index);
		const value = pair.slice(index + 1);
		const response = await projectFetch(origin, token, `${base}/env/${encodeURIComponent(key)}`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ value })
		});
		if (!response.ok) throw await failure(response, 'Setting the env var failed');
		success(`Set ${bold(key)}`);
		return;
	}

	if (action === 'rm') {
		const key = rest[0];
		if (!key) usage();
		const response = await projectFetch(origin, token, `${base}/env/${encodeURIComponent(key)}`, {
			method: 'DELETE'
		});
		if (!response.ok) throw await failure(response, 'Removing the env var failed');
		success(`Removed ${bold(key)}`);
		return;
	}

	usage();
}
