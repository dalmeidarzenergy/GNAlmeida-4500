-- Migração aditiva e repetível para MEO, NOS, Vodafone e Prosegur.

CREATE TABLE IF NOT EXISTS `commercial_clients` (
	`id` text PRIMARY KEY NOT NULL,
	`brand` text NOT NULL,
	`owner_id` integer NOT NULL,
	`name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action
);

CREATE UNIQUE INDEX IF NOT EXISTS `commercial_clients_brand_id` ON `commercial_clients` (`brand`,`id`);

CREATE INDEX IF NOT EXISTS `commercial_clients_owner` ON `commercial_clients` (`brand`,`owner_id`);

CREATE TABLE IF NOT EXISTS `commercial_sales` (
	`id` text PRIMARY KEY NOT NULL,
	`brand` text NOT NULL,
	`client_id` text NOT NULL,
	`seller_id` integer NOT NULL,
	`date` text NOT NULL,
	`product` text NOT NULL,
	`status` text NOT NULL,
	FOREIGN KEY (`seller_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`brand`,`client_id`) REFERENCES `commercial_clients`(`brand`,`id`) ON UPDATE no action ON DELETE no action
);

CREATE INDEX IF NOT EXISTS `commercial_sales_brand_date` ON `commercial_sales` (`brand`,`date`);

CREATE INDEX IF NOT EXISTS `commercial_sales_seller` ON `commercial_sales` (`brand`,`seller_id`,`date`);

CREATE INDEX IF NOT EXISTS `commercial_sales_client` ON `commercial_sales` (`brand`,`client_id`);
