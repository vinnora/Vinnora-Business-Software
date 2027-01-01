CREATE TABLE "job_runs" (
	"org_id" uuid NOT NULL,
	"job" text NOT NULL,
	"day" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"beat_at" timestamp with time zone NOT NULL,
	"finished_at" timestamp with time zone,
	"next_at" timestamp with time zone,
	"error" text,
	CONSTRAINT "job_runs_org_id_job_day_pk" PRIMARY KEY("org_id","job","day")
);
--> statement-breakpoint
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_org_id_orgs_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."orgs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "job_runs_day" ON "job_runs" USING btree ("day");