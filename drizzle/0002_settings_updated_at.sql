ALTER TABLE "record_types" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "validation_rules" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
UPDATE "record_types" SET "updated_at" = "created_at";--> statement-breakpoint
UPDATE "validation_rules" SET "updated_at" = "created_at";