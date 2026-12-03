ALTER TABLE "validation_rules" ADD COLUMN "message_type" text DEFAULT 'error' NOT NULL;--> statement-breakpoint
ALTER TABLE "validation_rules" ADD COLUMN "display" text DEFAULT 'banner' NOT NULL;