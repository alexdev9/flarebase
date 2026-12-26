/**
 * Cancel an unread request body before answering. Answering a body-bearing
 * request without consuming it wedges the worker ("Can't read from request
 * stream after response has been sent") - the contract every agent entrypoint
 * follows.
 */
export async function drainUnusedBody(request: Request): Promise<void> {
	try {
		if (request.body && !request.bodyUsed) await request.body.cancel();
	} catch {
		// draining is belt-and-braces, never a failure
	}
}
