CREATE TABLE "billing_counters" (
	"key" text PRIMARY KEY NOT NULL,
	"last" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "billing_invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"number" text NOT NULL,
	"issued_on" text NOT NULL,
	"org_id" uuid NOT NULL,
	"razorpay_payment_id" text NOT NULL,
	"razorpay_refund_id" text,
	"against_id" uuid,
	"seller" jsonb NOT NULL,
	"buyer" jsonb NOT NULL,
	"place_of_supply" text NOT NULL,
	"description" text NOT NULL,
	"sac" text NOT NULL,
	"taxable" integer NOT NULL,
	"cgst" integer NOT NULL,
	"sgst" integer NOT NULL,
	"igst" integer NOT NULL,
	"round_off" integer NOT NULL,
	"total" integer NOT NULL,
	"emailed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_invoices_number_unique" UNIQUE("number"),
	CONSTRAINT "billing_invoices_razorpay_refund_id_unique" UNIQUE("razorpay_refund_id")
);
--> statement-breakpoint
CREATE TABLE "billing_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"razorpay_order_id" text NOT NULL,
	"selection" jsonb NOT NULL,
	"amount" integer NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_orders_razorpay_order_id_unique" UNIQUE("razorpay_order_id")
);
--> statement-breakpoint
CREATE TABLE "billing_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"razorpay_payment_id" text NOT NULL,
	"razorpay_order_id" text,
	"org_id" uuid,
	"amount_paise" integer NOT NULL,
	"status" text DEFAULT 'unmatched' NOT NULL,
	"payment" jsonb,
	"problem" text,
	"alerted_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"resolution" text,
	"via" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_payments_razorpay_payment_id_unique" UNIQUE("razorpay_payment_id")
);
--> statement-breakpoint
CREATE TABLE "billing_refunds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"razorpay_refund_id" text NOT NULL,
	"razorpay_payment_id" text NOT NULL,
	"amount_paise" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_refunds_razorpay_refund_id_unique" UNIQUE("razorpay_refund_id")
);
--> statement-breakpoint
CREATE INDEX "billing_invoices_org" ON "billing_invoices" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_invoices_payment" ON "billing_invoices" USING btree ("razorpay_payment_id") WHERE kind = 'invoice';--> statement-breakpoint
CREATE INDEX "billing_orders_org" ON "billing_orders" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "billing_payments_org" ON "billing_payments" USING btree ("org_id","created_at");
--> statement-breakpoint
-- Checkouts still open and payments already applied, from the workspaces' own settings.
INSERT INTO "billing_orders" ("org_id", "razorpay_order_id", "selection", "amount", "created_at")
SELECT "id", "subscription"->'order'->>'id', "subscription"->'order', ("subscription"->'order'->>'amount')::int, coalesce(("subscription"->'order'->>'createdAt')::timestamptz, now())
FROM "orgs" WHERE "parent_org_id" IS NULL AND "subscription"->'order'->>'id' LIKE 'order%'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "billing_payments" ("razorpay_payment_id", "razorpay_order_id", "org_id", "amount_paise", "status", "payment", "via", "created_at")
SELECT p->>'paymentId', p->>'orderId', o."id", ((p->>'amount')::numeric * 100)::int, 'applied', p, 'before', coalesce((p->>'paidAt')::timestamptz, now())
FROM "orgs" o CROSS JOIN LATERAL jsonb_array_elements(coalesce(o."subscription"->'payments', '[]'::jsonb)) p
WHERE o."parent_org_id" IS NULL AND p->>'paymentId' LIKE 'pay%'
ON CONFLICT DO NOTHING;
