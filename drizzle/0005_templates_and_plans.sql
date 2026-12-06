ALTER TABLE "automations" ADD COLUMN "template_key" text;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "industry" text;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "subscription" jsonb;--> statement-breakpoint
ALTER TABLE "validation_rules" ADD COLUMN "template_key" text;