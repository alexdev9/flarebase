/**
 * Deterministic hashing for function versions and Dynamic Worker cache ids.
 *
 * A Dynamic Worker cache id must be STABLE for identical content and DIFFERENT
 * for any change - the loader caches isolates by id, and a changed env or
 * module under the same id would serve a stale isolate (including a rotated
 * secret). So the id is derived from a canonical hash of code + env, and
 * `LOADER.get(id, cb)` is always used - never `LOADER.load()`, which would
 * bill every invocation as a new Dynamic Worker.
 */

/** JSON with object keys sorted at every level, so the hash is order-independent. */
export function canonicalJson(value: unknown): string {
	if (value === null || typeof value !== 'object') return JSON.stringify(value);
	if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
	const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
		a < b ? -1 : a > b ? 1 : 0
	);
	return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

export async function sha256Hex(input: string): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
	return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Code version shown to the operator; changes only when code changes. */
export async function codeVersion(
	mainModule: string,
	modules: Record<string, string>
): Promise<string> {
	return sha256Hex(canonicalJson({ mainModule, modules }));
}

/**
 * The Dynamic Worker cache id. Includes the env hash on purpose: env is part
 * of the WorkerCode the loader caches, so rotating a secret must produce a
 * fresh isolate rather than keeping the old env warm.
 */
export async function workerCacheId(
	projectId: string,
	name: string,
	version: string,
	env: Record<string, string>
): Promise<string> {
	const envHash = await sha256Hex(canonicalJson(env));
	return `${projectId}:${name}:${version}:${envHash}`;
}
