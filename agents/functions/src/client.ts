/**
 * Thin isomorphic client for the functions agent (browsers and Node >= 22).
 * No Workers imports, no dependencies.
 *
 * `invoke(name, init)` calls a function's public path with a project JWT (or
 * no token for a `verifyJwt: false` function - a webhook caller). The response
 * is returned as-is so SSE streams pass through untouched.
 */

export interface FunctionsClientOptions {
	/**
	 * The agent base for your project -
	 * `https://<your-console>/agents/flarebase-functions-agent/<projectId>`
	 * or the console proxy base `https://<your-console>/api/projects/<projectId>/functions`.
	 */
	baseUrl: string;
	/** Called per request; return null for a `verifyJwt: false` function. */
	getToken?: () => Promise<string | null> | string | null;
	fetch?: typeof fetch;
}

export class FunctionsError extends Error {
	constructor(
		public readonly status: number,
		message: string
	) {
		super(message);
		this.name = 'FunctionsError';
	}
}

export class FunctionsClient {
	constructor(private readonly options: FunctionsClientOptions) {}

	/** Invoke a function. The response is streamed straight back. */
	async invoke(name: string, init: RequestInit = {}): Promise<Response> {
		const token = await this.options.getToken?.();
		const headers = new Headers(init.headers);
		if (token) headers.set('authorization', `Bearer ${token}`);
		const fetcher = this.options.fetch ?? fetch;
		return fetcher(
			`${this.options.baseUrl.replace(/\/$/, '')}/functions/${encodeURIComponent(name)}`,
			{
				...init,
				headers
			}
		);
	}
}
