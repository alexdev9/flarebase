CREATE TABLE `function_env` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `functions` (
	`name` text PRIMARY KEY NOT NULL,
	`main_module` text NOT NULL,
	`modules` text NOT NULL,
	`verify_jwt` integer DEFAULT true NOT NULL,
	`version` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
