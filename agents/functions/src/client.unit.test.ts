import assert from 'node:assert/strict';
import test from 'node:test';
import { FunctionsClient } from './client.js';

const requested: string[] = [];
const fakeFetch = (async (input: RequestInfo | URL) => {
	requested.push(String(input));
	return new Response('ok');
}) as typeof fetch;

test('FunctionsClient accepts both the agent base and the console proxy base', async () => {
	requested.length = 0;
	const viaAgent = new FunctionsClient({
		baseUrl: 'https://console.example/agents/flarebase-functions-agent/p1/',
		fetch: fakeFetch
	});
	await viaAgent.invoke('hello');
	assert.equal(
		requested[0],
		'https://console.example/agents/flarebase-functions-agent/p1/functions/hello'
	);

	const viaProxy = new FunctionsClient({
		baseUrl: 'https://console.example/api/projects/p1/functions',
		fetch: fakeFetch
	});
	await viaProxy.invoke('hello');
	assert.equal(requested[1], 'https://console.example/api/projects/p1/functions/hello');
});
