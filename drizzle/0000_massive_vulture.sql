CREATE TABLE `user_access` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_access_email_index` ON `user_access` (`email`);
INSERT OR IGNORE INTO `user_access` (`email`, `status`) VALUES ('jyejavier@hotmail.com', 'active');
