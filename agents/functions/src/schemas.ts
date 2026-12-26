import { z } from 'zod';

/**
 * Trust-boundary schemas: strictObject for request bodies, and a schema -
 * never a cast - for anything that crosses a trust boundary.
 */

// 48 characters: branch ids are `<root>--<branch>`. Mirrored in the console's
// src/lib/schemas/auth.ts and the other agents - keep all in sync.
export const projectIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);

// Demo roots are demo-<12..20 hex>; a demo BRANCH is demo-<hex>--<branch>.
// Anonymous demo projects never run functions: a Dynamic Worker costs a
// creation and CPU time, and the id is guessable by design.
export const DEMO_PROJECT_PATTERN = /^demo-[a-f0-9]{12,20}(?:--[a-z0-9][a-z0-9-]{0,15})?$/;

/**
 * Function names become URL path segments and Durable Object cache ids.
 * `admin` and `overview` are reserved route segments under /functions/.
 */
export const functionNameSchema = z
	.string()
	.regex(/^[a-z0-9][a-z0-9-]{0,47}$/)
	.refine((name) => name !== 'admin' && name !== 'overview', 'that name is reserved');

/** Env keys follow the shell/Workers var grammar, so a key is also a valid `env.KEY`. */
export const envKeySchema = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/);

export const envValueSchema = z.string().max(65_536);

/** Module paths inside a function bundle - no traversal segments. */
export const moduleNameSchema = z
	.string()
	.min(1)
	.max(256)
	.regex(/^[A-Za-z0-9._/-]+$/)
	.refine(
		(name) =>
			!name.split('/').some((segment) => segment === '' || segment === '.' || segment === '..'),
		'invalid module name'
	);

export const moduleCodeSchema = z.string().max(2 * 1024 * 1024);

/** The whole bundle is one DO SQLite row, so bound the sum, not just each module. */
export const MAX_BUNDLE_BYTES = 2 * 1024 * 1024;

/**
 * `PUT /admin/functions/:name` body. Either `code` (one JS module named
 * index.js - the dashboard paste path) or a pre-bundled `{ mainModule,
 * modules }` (the CLI esbuild path). `verifyJwt` omitted keeps the stored
 * value; a new function defaults to true.
 */
export const functionDeployInputSchema = z
	.strictObject({
		code: moduleCodeSchema.optional(),
		mainModule: moduleNameSchema.optional(),
		modules: z.record(moduleNameSchema, moduleCodeSchema).optional(),
		verifyJwt: z.boolean().optional()
	})
	.superRefine((input, ctx) => {
		if (input.code !== undefined && input.modules !== undefined) {
			ctx.addIssue({
				code: 'custom',
				message: 'provide either code or modules, not both',
				path: ['modules']
			});
		}
		if (input.code === undefined && input.modules === undefined) {
			ctx.addIssue({
				code: 'custom',
				message: 'provide code or modules',
				path: ['code']
			});
		}
		if (input.modules !== undefined) {
			const main = input.mainModule ?? 'index.js';
			if (!(main in input.modules)) {
				ctx.addIssue({
					code: 'custom',
					message: `mainModule "${main}" is not in modules`,
					path: ['mainModule']
				});
			}
			const totalBytes = Object.entries(input.modules).reduce(
				(sum, [name, source]) => sum + name.length + source.length,
				0
			);
			if (totalBytes > MAX_BUNDLE_BYTES) {
				ctx.addIssue({
					code: 'custom',
					message: `bundle is ${totalBytes} bytes; the limit is ${MAX_BUNDLE_BYTES}`,
					path: ['modules']
				});
			}
		}
	});

export type FunctionDeployInput = z.infer<typeof functionDeployInputSchema>;

export const functionEnvSetInputSchema = z.strictObject({
	value: envValueSchema
});

export const functionSummarySchema = z.object({
	name: z.string(),
	verifyJwt: z.boolean(),
	version: z.string(),
	createdAt: z.iso.datetime(),
	updatedAt: z.iso.datetime()
});

export const functionDetailSchema = functionSummarySchema.extend({
	mainModule: z.string(),
	modules: z.record(z.string(), z.string())
});

export const functionEnvKeySchema = z.object({
	key: z.string(),
	updatedAt: z.iso.datetime()
});

export const functionsOverviewSchema = z.object({
	projectId: z.string(),
	provisionedAt: z.iso.datetime().nullable(),
	functions: z.array(functionSummarySchema),
	env: z.array(functionEnvKeySchema),
	configured: z.boolean(),
	demo: z.boolean().optional()
});

export type FunctionSummary = z.infer<typeof functionSummarySchema>;
export type FunctionDetail = z.infer<typeof functionDetailSchema>;
export type FunctionEnvKey = z.infer<typeof functionEnvKeySchema>;
export type FunctionsOverview = z.infer<typeof functionsOverviewSchema>;

/** JWKS response from the auth agent (mirrored copy - see jwt.ts). */
export const jwksResponseSchema = z.object({
	keys: z.array(z.record(z.string(), z.unknown())).max(10)
});

/** JWT payload after signature verification - claims we rely on. */
export const jwtClaimsSchema = z.object({
	sub: z.string().min(1),
	email: z.string().optional(),
	role: z.string().optional(),
	permissions: z.array(z.string()).optional()
});
export type JwtClaims = z.infer<typeof jwtClaimsSchema>;
