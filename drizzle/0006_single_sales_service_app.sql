-- Vinnora becomes one app: Vinnora CRM (Fire). Removes the Marketing, Manufacturing and
-- Commerce objects with their data, folds Sales and Service into one app called "crm", and
-- retires every other app. Destructive: back up the database before it runs.

CREATE TEMP TABLE removed_objects AS
SELECT id, org_id, api_name FROM objects
WHERE is_custom = false AND api_name IN (
  'Campaign','CampaignMember','Segment','EmailCampaign','WebForm',
  'SalesAgreement','DemandForecast','BillOfMaterials','BomItem','ProductionOrder','QualityCheck',
  'Supplier','PurchaseOrder','PurchaseOrderLine','Warehouse','StockMovement','Dispatch',
  'Store','CatalogCategory','StoreListing','Coupon','Cart','PaymentTransaction','ReturnRequest','ProductReview'
);--> statement-breakpoint

-- Lookups and roll-ups on the objects that stay, pointing at the removed ones.
DELETE FROM fields f USING removed_objects r
WHERE f.object_id IN (SELECT o.id FROM objects o WHERE o.org_id = r.org_id)
  AND (f.settings->>'referenceTo' = r.api_name OR f.settings->'rollup'->>'childObject' = r.api_name);--> statement-breakpoint

DELETE FROM record_history WHERE object_id IN (SELECT id FROM removed_objects);--> statement-breakpoint
DELETE FROM record_comments WHERE object_id IN (SELECT id FROM removed_objects);--> statement-breakpoint
DELETE FROM record_files WHERE object_id IN (SELECT id FROM removed_objects);--> statement-breakpoint
-- Records, fields, layouts, list views, rules, automations and reports go with the object.
DELETE FROM objects WHERE id IN (SELECT id FROM removed_objects);--> statement-breakpoint

UPDATE objects SET element = 'fire'
WHERE is_custom = false AND api_name IN ('Ticket','ServiceContract','JobCard','Visit','InstalledProduct');--> statement-breakpoint

-- Every workspace keeps one app. Its tabs: the standard set, the industry pack, then custom objects.
DELETE FROM apps WHERE api_name <> 'sales';--> statement-breakpoint
UPDATE apps a SET
  api_name = 'crm',
  label = 'Vinnora CRM',
  element = 'fire',
  description = 'Enquiry to cash and every service request after it: deals, GST quotations, orders, invoices, payments, tickets, AMCs and field visits.',
  is_standard = true,
  sort_order = 0,
  nav_items = (
    SELECT jsonb_agg(k ORDER BY ord)
    FROM (
      SELECT k, ord FROM jsonb_array_elements_text(
        '["home","Enquiry","Customer","Contact","Deal","Quotation","SalesOrder","Invoice","Payment","Ticket","ServiceContract","JobCard","Visit","InstalledProduct","Product","FollowUp"]'::jsonb
      ) WITH ORDINALITY AS t(k, ord)
      UNION ALL
      SELECT o.api_name, 100 + row_number() OVER (ORDER BY o.is_custom, o.created_at)
      FROM objects o
      WHERE o.org_id = a.org_id
        AND (o.api_name IN ('BankAccount','BankTransaction') OR o.is_custom)
      UNION ALL
      SELECT 'reports', 100000
    ) tabs
  );--> statement-breakpoint

-- Profiles built for the removed apps: their users become Standard Users.
UPDATE users u SET profile_id = std.id
FROM profiles old, profiles std
WHERE u.profile_id = old.id
  AND old.name IN ('Marketing User','Production User','Store Manager')
  AND std.org_id = old.org_id AND std.name = 'Standard User';--> statement-breakpoint
DELETE FROM profiles p
WHERE p.name IN ('Marketing User','Production User','Store Manager')
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.profile_id = p.id);--> statement-breakpoint
UPDATE profiles SET app_access = '["crm"]'::jsonb;--> statement-breakpoint

UPDATE orgs SET subscription = subscription - 'apps' WHERE subscription ? 'apps';--> statement-breakpoint
DROP TABLE removed_objects;
