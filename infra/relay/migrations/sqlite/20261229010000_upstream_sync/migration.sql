CREATE TABLE `relay_host_request_addresses` (
	`user_id` text(255) PRIMARY KEY,
	`digests` text NOT NULL,
	`expires_at` text(64) NOT NULL
);
--> statement-breakpoint
ALTER TABLE `relay_host_requests` ADD `network_digest` text(64);--> statement-breakpoint
CREATE INDEX `idx_relay_host_requests_approver` ON `relay_host_requests` (`approver_user_id`) WHERE "relay_host_requests"."status" = 'approved';--> statement-breakpoint
ALTER TABLE `relay_managed_endpoint_allocations` ADD `connector_token` text;--> statement-breakpoint
ALTER TABLE `relay_agent_activity_rows` ADD `proof_window_start` integer;--> statement-breakpoint
ALTER TABLE `relay_agent_activity_rows` ADD `proof_jtis` text;--> statement-breakpoint
ALTER TABLE `relay_agent_activity_rows` ADD `previous_proof_jtis` text;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_relay_delivery_attempts_created`;--> statement-breakpoint
DROP INDEX IF EXISTS `idx_relay_delivery_attempts_source_job`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_relay_delivery_attempts` (
	`id` text(36) NOT NULL,
	`created_at` text(64) NOT NULL,
	`user_id` text(255),
	`environment_id` text(191),
	`thread_id` text(512),
	`device_id` text(255),
	`kind` text(64) NOT NULL,
	`source_job_id` text(64) PRIMARY KEY,
	`token_suffix` text(16),
	`apns_status` integer,
	`apns_reason` text,
	`apns_id` text(128),
	`transport_error` text
);
--> statement-breakpoint
INSERT INTO `__new_relay_delivery_attempts`(`id`, `created_at`, `user_id`, `environment_id`, `thread_id`, `device_id`, `kind`, `source_job_id`, `token_suffix`, `apns_status`, `apns_reason`, `apns_id`, `transport_error`) SELECT `id`, `created_at`, `user_id`, `environment_id`, `thread_id`, `device_id`, `kind`, `source_job_id`, `token_suffix`, `apns_status`, `apns_reason`, `apns_id`, `transport_error` FROM `relay_delivery_attempts` WHERE `source_job_id` IS NOT NULL;--> statement-breakpoint
DROP TABLE `relay_delivery_attempts`;--> statement-breakpoint
ALTER TABLE `__new_relay_delivery_attempts` RENAME TO `relay_delivery_attempts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
