/**
 * Compile-time contract tests for AssertDbAgentEnv. Excluded from the build
 * (tsconfig.build.json); executed by `tsc --noEmit`, which is what the
 * release workflow runs. The @ts-expect-error negatives fail the typecheck
 * in BOTH directions: weakening the contract makes a suppression unused,
 * which TypeScript reports.
 */
import type { AssertDbAgentEnv } from './bindings.js';
import type { FlarebaseDbAgent } from './agent.js';
import type { FlarebaseDbCollection } from './collection.js';
import type { FlarebaseDbGateway } from './gateway.js';
import type { FlarebaseDbTable } from './table.js';
import type { FlarebaseDbView } from './view.js';

/** This repository's own generated Env is a consumer too. */
export type _SelfCheck = AssertDbAgentEnv<Env>;

interface ConsumerMinimal {
	FlarebaseDbAgent: DurableObjectNamespace<FlarebaseDbAgent>;
	FlarebaseDbCollection: DurableObjectNamespace<FlarebaseDbCollection>;
	FlarebaseDbTable: DurableObjectNamespace<FlarebaseDbTable>;
	FlarebaseDbGateway: DurableObjectNamespace<FlarebaseDbGateway>;
	FlarebaseDbView: DurableObjectNamespace<FlarebaseDbView>;
	DB_EVENTS: AnalyticsEngineDataset;
}
export type _Minimal = AssertDbAgentEnv<ConsumerMinimal>;

interface ConsumerFull extends ConsumerMinimal {
	AUTH_AGENT: Fetcher;
	TRUSTED_ORIGINS: string;
	SENTRY_DSN: string;
	DEMO_MODE: 'true';
	DEMO_TTL_HOURS: string;
}
export type _Full = AssertDbAgentEnv<ConsumerFull>;

interface ConsumerMissingCollection {
	FlarebaseDbAgent: DurableObjectNamespace<FlarebaseDbAgent>;
	FlarebaseDbTable: DurableObjectNamespace<FlarebaseDbTable>;
	FlarebaseDbGateway: DurableObjectNamespace<FlarebaseDbGateway>;
	FlarebaseDbView: DurableObjectNamespace<FlarebaseDbView>;
	DB_EVENTS: AnalyticsEngineDataset;
}
// @ts-expect-error FlarebaseDbCollection is required and must be named in the error.
export type _MissingCollection = AssertDbAgentEnv<ConsumerMissingCollection>;

interface ConsumerMissingTable {
	FlarebaseDbAgent: DurableObjectNamespace<FlarebaseDbAgent>;
	FlarebaseDbCollection: DurableObjectNamespace<FlarebaseDbCollection>;
	FlarebaseDbGateway: DurableObjectNamespace<FlarebaseDbGateway>;
	FlarebaseDbView: DurableObjectNamespace<FlarebaseDbView>;
	DB_EVENTS: AnalyticsEngineDataset;
}
// @ts-expect-error FlarebaseDbTable is required and must be named in the error.
export type _MissingTable = AssertDbAgentEnv<ConsumerMissingTable>;

interface ConsumerMissingGateway {
	FlarebaseDbAgent: DurableObjectNamespace<FlarebaseDbAgent>;
	FlarebaseDbCollection: DurableObjectNamespace<FlarebaseDbCollection>;
	FlarebaseDbTable: DurableObjectNamespace<FlarebaseDbTable>;
	FlarebaseDbView: DurableObjectNamespace<FlarebaseDbView>;
	DB_EVENTS: AnalyticsEngineDataset;
}
// @ts-expect-error FlarebaseDbGateway is required and must be named in the error.
export type _MissingGateway = AssertDbAgentEnv<ConsumerMissingGateway>;

interface ConsumerMissingView {
	FlarebaseDbAgent: DurableObjectNamespace<FlarebaseDbAgent>;
	FlarebaseDbCollection: DurableObjectNamespace<FlarebaseDbCollection>;
	FlarebaseDbTable: DurableObjectNamespace<FlarebaseDbTable>;
	FlarebaseDbGateway: DurableObjectNamespace<FlarebaseDbGateway>;
	DB_EVENTS: AnalyticsEngineDataset;
}
// @ts-expect-error FlarebaseDbView is required and must be named in the error.
export type _MissingView = AssertDbAgentEnv<ConsumerMissingView>;

interface ConsumerWrongType {
	FlarebaseDbAgent: DurableObjectNamespace<FlarebaseDbAgent>;
	FlarebaseDbCollection: DurableObjectNamespace<FlarebaseDbCollection>;
	FlarebaseDbTable: DurableObjectNamespace<FlarebaseDbTable>;
	FlarebaseDbGateway: DurableObjectNamespace<FlarebaseDbGateway>;
	FlarebaseDbView: DurableObjectNamespace<FlarebaseDbView>;
	DB_EVENTS: D1Database;
}
// @ts-expect-error DB_EVENTS must be an AnalyticsEngineDataset.
export type _WrongType = AssertDbAgentEnv<ConsumerWrongType>;

interface ConsumerWrongOptional extends ConsumerMinimal {
	TRUSTED_ORIGINS: number;
}
// @ts-expect-error TRUSTED_ORIGINS is a comma-separated string.
export type _WrongOptional = AssertDbAgentEnv<ConsumerWrongOptional>;
