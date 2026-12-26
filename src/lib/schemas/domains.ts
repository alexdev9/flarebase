import { z } from 'zod';

/**
 * A custom domain is a HOSTNAME only - no scheme, port, path, or wildcard.
 * Normalised to lowercase with a trailing dot stripped so `API.Example.com`
 * and `api.example.com` are one row.
 */
// The final label must start with a letter, which also refuses IPv4 literals.
const HOSTNAME_RE =
	/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

export function normalizeHostname(input: unknown): string | null {
	if (typeof input !== 'string') return null;
	const host = input.trim().toLowerCase().replace(/\.$/, '');
	if (host.length > 253 || !HOSTNAME_RE.test(host)) return null;
	return host;
}

export const createProjectDomainSchema = z
	.object({
		hostname: z
			.string()
			.trim()
			.max(253)
			.regex(HOSTNAME_RE, 'Enter a hostname like api.example.com - no scheme, port, or path.')
			.describe('The hostname to serve this project on, e.g. api.example.com.')
	})
	.meta({ id: 'CreateProjectDomainRequest' });

export const projectDomainSchema = z
	.object({
		hostname: z.string(),
		createdAt: z.iso.datetime()
	})
	.meta({ id: 'ProjectDomain', description: 'A custom hostname routed to this project.' });

export const projectDomainsSchema = z
	.object({ domains: z.array(projectDomainSchema) })
	.meta({ id: 'ProjectDomains', description: 'Custom hostnames routed to this project.' });
