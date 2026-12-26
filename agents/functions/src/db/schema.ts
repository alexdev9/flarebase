import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * FlarebaseFunctionsAgent: one row per deployed function bundle, plus the
 * project's env vars (shared by every function, like Supabase project
 * secrets). The code is stored as a module map - already bundled by the CLI
 * or pasted as a single JS module from the dashboard - and executed through
 * the Worker Loader binding at invoke time.
 */

export const functions = sqliteTable('functions', {
	name: text('name').primaryKey(),
	/** Module the entry shim imports (usually index.js). */
	mainModule: text('main_module').notNull(),
	/** Module name -> JS source. Bundled ESM; no bundling happens here. */
	modules: text('modules', { mode: 'json' }).$type<Record<string, string>>().notNull(),
	/** Require a verified project JWT before invoking (webhooks turn this off). */
	verifyJwt: integer('verify_jwt', { mode: 'boolean' }).notNull().default(true),
	/** Content hash of the code; part of the Dynamic Worker cache id. */
	version: text('version').notNull(),
	createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
});

export type FunctionRecord = typeof functions.$inferSelect;

/** Project-level env, exposed to every function as `Deno.env.get(key)` / `env.KEY`. */
export const functionEnv = sqliteTable('function_env', {
	key: text('key').primaryKey(),
	value: text('value').notNull(),
	updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull()
});

export type FunctionEnvRecord = typeof functionEnv.$inferSelect;
