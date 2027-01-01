CREATE TABLE "app_locks" (
	"key" text PRIMARY KEY NOT NULL,
	"token" text NOT NULL,
	"until" timestamp with time zone NOT NULL
);
--> statement-breakpoint
-- Reverse-charge documents already in the books had the tax in their total: they keep the total they were issued with.
UPDATE "records" r SET "data" = r."data" || '{"taxInTotal": true}'::jsonb
FROM "objects" o
WHERE o."id" = r."object_id" AND o."api_name" IN ('Invoice', 'VendorBill')
  AND r."data"->>'reverseCharge' = 'true' AND coalesce(r."data"->>'status', 'Draft') <> 'Draft';
