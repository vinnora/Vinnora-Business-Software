CREATE TABLE "deployments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"sandbox_org_id" uuid,
	"sandbox_name" text NOT NULL,
	"deployed_by_id" uuid,
	"deployed_by_name" text NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "parent_org_id" uuid;--> statement-breakpoint
ALTER TABLE "orgs" ADD COLUMN "sandbox_name" text;--> statement-breakpoint
ALTER TABLE "deployments" ADD CONSTRAINT "deployments_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deployments_org" ON "deployments" USING btree ("org_id","created_at");--> statement-breakpoint
ALTER TABLE "orgs" ADD CONSTRAINT "orgs_parent_org_id_orgs_id_fk" FOREIGN KEY ("parent_org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;