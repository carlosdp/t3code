CREATE TABLE `relay_account_deletions` (
	`user_id` text(255) PRIMARY KEY,
	`requested_at` text(64) NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`completed_at` text(64),
	`notify_email` text(320),
	`notify_failed_at` text(64)
);
--> statement-breakpoint
CREATE TABLE `relay_upstream_api_pauses` (
	`api` text(64) PRIMARY KEY,
	`paused_until_ms` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `relay_environment_links` ADD `hold_webhooks_while_offline` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `recovery_enabled_at` text(64);--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `recovery_environment_public_key` text;--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `tunnel_released_at` text(64);--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `origin` text;--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `generation` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `relay_mobile_devices` ADD `android_api_level` integer;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_relay_agent_activity_rows` (
	`environment_id` text(191) NOT NULL,
	`environment_public_key` text NOT NULL,
	`thread_id` text(512) NOT NULL,
	`state_json` text NOT NULL,
	`updated_at` text(64) NOT NULL,
	`created_at` text(64) NOT NULL,
	CONSTRAINT `relay_agent_activity_rows_pk` PRIMARY KEY(`environment_id`, `environment_public_key`, `thread_id`)
);
--> statement-breakpoint
INSERT INTO `__new_relay_agent_activity_rows`(`environment_id`, `environment_public_key`, `thread_id`, `state_json`, `updated_at`, `created_at`) SELECT `environment_id`, `environment_public_key`, `thread_id`, `state_json`, `updated_at`, `created_at` FROM `relay_agent_activity_rows`;--> statement-breakpoint
DROP TABLE `relay_agent_activity_rows`;--> statement-breakpoint
ALTER TABLE `__new_relay_agent_activity_rows` RENAME TO `relay_agent_activity_rows`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_relay_delivery_attempts` (
	`id` text(36) PRIMARY KEY,
	`created_at` text(64) NOT NULL,
	`user_id` text(255),
	`environment_id` text(191),
	`thread_id` text(512),
	`device_id` text(255),
	`kind` text(64) NOT NULL,
	`source_job_id` text(64),
	`token_suffix` text(16),
	`apns_status` integer,
	`apns_reason` text,
	`apns_id` text(128),
	`transport_error` text
);
--> statement-breakpoint
INSERT INTO `__new_relay_delivery_attempts`(`id`, `created_at`, `user_id`, `environment_id`, `thread_id`, `device_id`, `kind`, `source_job_id`, `token_suffix`, `apns_status`, `apns_reason`, `apns_id`, `transport_error`) SELECT `id`, `created_at`, `user_id`, `environment_id`, `thread_id`, `device_id`, `kind`, `source_job_id`, `token_suffix`, `apns_status`, `apns_reason`, `apns_id`, `transport_error` FROM `relay_delivery_attempts`;--> statement-breakpoint
DROP TABLE `relay_delivery_attempts`;--> statement-breakpoint
ALTER TABLE `__new_relay_delivery_attempts` RENAME TO `relay_delivery_attempts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_relay_mobile_devices` (
	`user_id` text(255) NOT NULL,
	`device_id` text(255) NOT NULL,
	`label` text DEFAULT 'iOS device' NOT NULL,
	`platform` text(16) NOT NULL,
	`ios_major_version` integer,
	`android_api_level` integer,
	`app_version` text(64),
	`bundle_id` text(255),
	`aps_environment` text(16),
	`push_token` text,
	`push_to_start_token` text,
	`preferences_json` text NOT NULL,
	`created_at` text(64) NOT NULL,
	`updated_at` text(64) NOT NULL,
	CONSTRAINT `relay_mobile_devices_pk` PRIMARY KEY(`user_id`, `device_id`)
);
--> statement-breakpoint
INSERT INTO `__new_relay_mobile_devices`(`user_id`, `device_id`, `label`, `platform`, `ios_major_version`, `app_version`, `bundle_id`, `aps_environment`, `push_token`, `push_to_start_token`, `preferences_json`, `created_at`, `updated_at`) SELECT `user_id`, `device_id`, `label`, `platform`, `ios_major_version`, `app_version`, `bundle_id`, `aps_environment`, `push_token`, `push_to_start_token`, `preferences_json`, `created_at`, `updated_at` FROM `relay_mobile_devices`;--> statement-breakpoint
DROP TABLE `relay_mobile_devices`;--> statement-breakpoint
ALTER TABLE `__new_relay_mobile_devices` RENAME TO `relay_mobile_devices`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_relay_delivery_attempts_environment`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_relay_agent_activity_rows_updated`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_relay_dpop_proofs_expires_at`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_relay_environment_credentials_environment`;--> statement-breakpoint
CREATE INDEX `idx_relay_delivery_attempts_created` ON `relay_delivery_attempts` (`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_relay_delivery_attempts_source_job` ON `relay_delivery_attempts` (`source_job_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_relay_mobile_devices_push_token` ON `relay_mobile_devices` (`push_token`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_relay_mobile_devices_push_to_start_token` ON `relay_mobile_devices` (`push_to_start_token`);--> statement-breakpoint
CREATE INDEX `idx_relay_account_deletions_pending` ON `relay_account_deletions` (`attempts`,`requested_at`) WHERE "relay_account_deletions"."completed_at" is null;