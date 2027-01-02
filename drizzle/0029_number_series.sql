CREATE TABLE "number_series" (
	"object_id" uuid NOT NULL,
	"series" text NOT NULL,
	"next" integer NOT NULL,
	CONSTRAINT "number_series_object_id_series_pk" PRIMARY KEY("object_id","series")
);
--> statement-breakpoint
ALTER TABLE "number_series" ADD CONSTRAINT "number_series_object_id_objects_id_fk" FOREIGN KEY ("object_id") REFERENCES "public"."objects"("id") ON DELETE cascade ON UPDATE no action;