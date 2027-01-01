CREATE TABLE "public_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"record_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_by_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "public_links_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "public_links" ADD CONSTRAINT "public_links_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public_links" ADD CONSTRAINT "public_links_record_id_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "public_links_record" ON "public_links" USING btree ("org_id","purpose","record_id");--> statement-breakpoint
-- Profiles that can't see salary account numbers must not see or change the IFSC either.
UPDATE "profiles" SET "field_permissions" = jsonb_set("field_permissions", '{Employee,ifsc}', '{"read": false, "edit": false}'::jsonb)
WHERE "field_permissions"->'Employee'->'bankAccount'->>'edit' = 'false' AND "field_permissions"->'Employee'->'ifsc' IS NULL;
