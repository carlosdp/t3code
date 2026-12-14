CREATE TABLE `relay_host_requests` (
	`request_id` text(64) PRIMARY KEY,
	`environment_id` text(191) NOT NULL,
	`environment_public_key` text NOT NULL,
	`host_key_thumbprint` text(64) NOT NULL,
	`address_digest` text(64) NOT NULL,
	`managed_tunnels_enabled` integer NOT NULL,
	`reported_json` text NOT NULL,
	`observed_json` text,
	`status` text(16) NOT NULL,
	`approver_user_id` text(255),
	`created_at` text(64) NOT NULL,
	`last_seen_at` text(64) NOT NULL,
	`expires_at` text(64) NOT NULL,
	`decided_at` text(64)
);
--> statement-breakpoint
CREATE INDEX `idx_relay_host_requests_address` ON `relay_host_requests` (`address_digest`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_relay_host_requests_active_key` ON `relay_host_requests` (`environment_id`,`host_key_thumbprint`) WHERE "relay_host_requests"."status" in ('pending', 'approved');--> statement-breakpoint
CREATE INDEX `idx_relay_host_requests_expires` ON `relay_host_requests` (`expires_at`);