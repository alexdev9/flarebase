import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeHostname } from '../schemas/domains';
import { customDomainTarget } from './domains';

/**
 * The hostname parser is the trust boundary for custom-domain routing: it
 * decides what gets stored, looked up per Host header, and rejected at insert.
 */

test('hostnames are normalised to lowercase, trimmed, without a trailing dot', () => {
	assert.equal(normalizeHostname('  API.Example.com  '), 'api.example.com');
	assert.equal(normalizeHostname('api.example.com.'), 'api.example.com');
	assert.equal(normalizeHostname('xn--p1ai.example'), 'xn--p1ai.example');
});

test('scheme, port, path, wildcard, and bare labels are refused', () => {
	for (const bad of [
		'https://api.example.com',
		'api.example.com:443',
		'api.example.com/path',
		'*.example.com',
		'localhost',
		'127.0.0.1',
		'-bad.example.com',
		'bad-.example.com',
		'bad_domain.example.com',
		'',
		'   ',
		'a'.repeat(260) + '.com',
		null,
		undefined,
		42
	]) {
		assert.equal(normalizeHostname(bad), null, String(bad));
	}
});

/**
 * What a custom-domain path may reach: the PUBLIC product surface only. A
 * custom domain is internet-facing with no console session, so anything that
 * would land on an operator route (or climb into one) must classify as null.
 */
test('custom-domain paths map onto the public agent surfaces', () => {
	for (const [segments, entryName] of [
		[['auth', 'sign-in', 'email'], 'auth'],
		[['db', 'collections', 'posts', 'documents'], 'db'],
		[['storage', 'buckets', 'avatars', 'objects'], 'storage'],
		[['functions', 'hello'], 'functions']
	] as const) {
		const target = customDomainTarget([...segments]);
		assert.equal(target?.kind, 'agent', segments.join('/'));
		assert.equal(target?.kind === 'agent' && target.entry.manifest.name, entryName);
	}
	assert.equal(customDomainTarget(['config'])?.kind, 'config');
	assert.equal(customDomainTarget(['openapi.json'])?.kind, 'openapi');
});

test('operator routes and traversal never resolve on a custom domain', () => {
	for (const segments of [
		['db', 'overview'],
		['db', 'admin', 'query'],
		['storage', 'admin', 'buckets'],
		['storage', 'overview'],
		['functions', 'admin', 'functions'],
		['functions', 'admin'],
		// The auth operator surface lives under the console's /admin prefix, not
		// under /auth (which is the public Better Auth namespace).
		['admin', 'users'],
		['db', 'collections', '..', 'admin'],
		['db', '..', 'admin'],
		['db', '.'],
		['dashboard', 'proj'],
		['api', 'projects', 'proj', 'overview'],
		[]
	]) {
		assert.equal(customDomainTarget(segments), null, segments.join('/'));
	}
});
