-- Gold Energy: additive, repeatable migration. No existing tables or rows are changed.

CREATE TABLE IF NOT EXISTS `gold_clients` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`type` text DEFAULT 'empresa' NOT NULL,
	`sector` text,
	`operator` text,
	`service` text,
	`details` text,
	`nif` text,
	`email` text,
	`phone` text,
	`city` text,
	`owner_id` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE TABLE IF NOT EXISTS `gold_lead_documents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lead_id` integer NOT NULL,
	`report_id` integer,
	`kind` text DEFAULT 'outro' NOT NULL,
	`name` text NOT NULL,
	`path` text NOT NULL,
	`size` integer DEFAULT 0 NOT NULL,
	`mime` text,
	`notes` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`lead_id`) REFERENCES `gold_leads`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`report_id`) REFERENCES `gold_lead_reports`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX IF NOT EXISTS `gold_idx_lead_documents_lead` ON `gold_lead_documents` (`lead_id`);

CREATE INDEX IF NOT EXISTS `gold_idx_lead_documents_report` ON `gold_lead_documents` (`report_id`);

CREATE TABLE IF NOT EXISTS `gold_lead_files` (
	`document_id` integer PRIMARY KEY NOT NULL,
	`content` blob NOT NULL,
	FOREIGN KEY (`document_id`) REFERENCES `gold_lead_documents`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE TABLE IF NOT EXISTS `gold_lead_reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lead_id` integer NOT NULL,
	`kind` text DEFAULT 'atualizacao' NOT NULL,
	`stage` text,
	`problem_type` text,
	`note` text NOT NULL,
	`follow_up` text,
	`author_name` text,
	`author_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`lead_id`) REFERENCES `gold_leads`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX IF NOT EXISTS `gold_idx_lead_reports_lead` ON `gold_lead_reports` (`lead_id`);

CREATE INDEX IF NOT EXISTS `gold_idx_lead_reports_follow` ON `gold_lead_reports` (`follow_up`);

CREATE TABLE IF NOT EXISTS `gold_leads` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`nif` text,
	`phone` text,
	`email` text,
	`service` text DEFAULT 'LUZ' NOT NULL,
	`details` text,
	`stage` text DEFAULT 'nova' NOT NULL,
	`source` text,
	`expected_close` text,
	`owner_id` integer,
	`converted_client_id` integer,
	`converted_sale_id` integer,
	`converted_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`converted_client_id`) REFERENCES `gold_clients`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`converted_sale_id`) REFERENCES `gold_sales`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE TABLE IF NOT EXISTS `gold_sale_status_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sale_id` integer NOT NULL,
	`energy` text DEFAULT 'luz' NOT NULL,
	`status` text NOT NULL,
	`changed_on` text NOT NULL,
	`changed_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`sale_id`) REFERENCES `gold_sales`(`id`) ON UPDATE no action ON DELETE cascade
);

CREATE INDEX IF NOT EXISTS `gold_idx_ssh_sale` ON `gold_sale_status_history` (`sale_id`);

CREATE INDEX IF NOT EXISTS `gold_idx_ssh_status` ON `gold_sale_status_history` (`status`);

CREATE INDEX IF NOT EXISTS `gold_idx_ssh_changed` ON `gold_sale_status_history` (`changed_on`);

CREATE TABLE IF NOT EXISTS `gold_sales` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`number` text NOT NULL,
	`client_id` integer NOT NULL,
	`seller_id` integer,
	`date` text NOT NULL,
	`status` text DEFAULT 'Prospeção' NOT NULL,
	`supplier` text DEFAULT 'Gold Energy' NOT NULL,
	`service` text,
	`details` text,
	`total` real DEFAULT 0 NOT NULL,
	`notes` text,
	`alerts_disabled` integer DEFAULT false NOT NULL,
	`ready` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`client_id`) REFERENCES `gold_clients`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`seller_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE set null
);

CREATE INDEX IF NOT EXISTS `gold_idx_sales_date` ON `gold_sales` (`date`);

CREATE INDEX IF NOT EXISTS `gold_idx_sales_seller` ON `gold_sales` (`seller_id`);

CREATE INDEX IF NOT EXISTS `gold_idx_sales_status` ON `gold_sales` (`status`);

CREATE TABLE IF NOT EXISTS `gold_sales_targets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`seller_id` integer NOT NULL,
	`month` text NOT NULL,
	`target` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`seller_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE cascade
);
