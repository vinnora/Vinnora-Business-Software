-- Invoices: TDS deducted by the customer counts towards the invoice (so a ₹1,00,000 invoice settled
-- with ₹90,000 plus ₹10,000 TDS is Paid), and a link to the quotation a proforma was made from.

INSERT INTO fields (org_id, object_id, api_name, label, type, is_locked, settings, help_text, sort_order)
SELECT o.org_id, o.id, v.api, v.label, v.type, v.locked, v.settings::jsonb, v.help,
       (SELECT coalesce(max(f.sort_order), 0) FROM fields f WHERE f.object_id = o.id) + v.ord
FROM objects o
JOIN (VALUES
  ('Invoice', 'tdsDeducted', 'TDS Deducted', 'rollup', true, '{"rollup":{"childObject":"Payment","relationshipField":"invoice","operation":"sum","field":"tdsDeducted"},"returnType":"currency"}', NULL, 1),
  ('Invoice', 'quotation', 'Quotation', 'lookup', false, '{"referenceTo":"Quotation","relationshipLabel":"Invoices"}', NULL, 2)
) AS v(obj, api, label, type, locked, settings, help, ord) ON o.api_name = v.obj AND o.is_custom = false
WHERE NOT EXISTS (SELECT 1 FROM fields f WHERE f.object_id = o.id AND f.api_name = v.api)
  AND EXISTS (SELECT 1 FROM objects p WHERE p.org_id = o.org_id AND p.api_name = 'Payment');
--> statement-breakpoint

UPDATE fields f
SET settings = jsonb_set(f.settings, '{formula}', to_jsonb('grandTotal - BLANKVALUE(amountReceived, 0) - BLANKVALUE(tdsDeducted, 0)'::text)),
    help_text = coalesce(f.help_text, 'Grand total less payments received and TDS deducted by the customer.')
FROM objects o
WHERE o.id = f.object_id AND o.api_name = 'Invoice' AND o.is_custom = false AND f.api_name = 'balanceDue'
  AND f.settings->>'formula' = 'grandTotal - amountReceived'
  AND EXISTS (SELECT 1 FROM fields t WHERE t.object_id = o.id AND t.api_name = 'tdsDeducted');
--> statement-breakpoint

UPDATE fields f
SET settings = jsonb_set(f.settings, '{formula}', to_jsonb('IF(BLANKVALUE(amountReceived, 0) + BLANKVALUE(tdsDeducted, 0) >= grandTotal, "Paid", IF(BLANKVALUE(amountReceived, 0) + BLANKVALUE(tdsDeducted, 0) > 0, "Partially Paid", "Unpaid"))'::text))
FROM objects o
WHERE o.id = f.object_id AND o.api_name = 'Invoice' AND o.is_custom = false AND f.api_name = 'paymentStatus'
  AND f.settings->>'formula' NOT LIKE '%tdsDeducted%'
  AND EXISTS (SELECT 1 FROM fields t WHERE t.object_id = o.id AND t.api_name = 'tdsDeducted');
--> statement-breakpoint

UPDATE fields f
SET help_text = 'Tax the customer deducted at source (often 2% or 10% for services). It counts towards the invoice, so it is not shown as pending.'
FROM objects o
WHERE o.id = f.object_id AND o.api_name = 'Payment' AND o.is_custom = false AND f.api_name = 'tdsDeducted' AND f.help_text IS NULL;
--> statement-breakpoint

-- Invoice layouts: TDS Deducted after Amount Received, Quotation after Sales Order.
UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"amountReceived"', '"amountReceived", "tdsDeducted"')::jsonb
FROM objects o
WHERE o.id = pl.object_id AND o.api_name = 'Invoice' AND o.is_custom = false
  AND pl.layout::text LIKE '%"amountReceived"%' AND pl.layout::text NOT LIKE '%"tdsDeducted"%'
  AND EXISTS (SELECT 1 FROM fields t WHERE t.object_id = o.id AND t.api_name = 'tdsDeducted');
--> statement-breakpoint

UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"salesOrder"', '"salesOrder", "quotation"')::jsonb
FROM objects o
WHERE o.id = pl.object_id AND o.api_name = 'Invoice' AND o.is_custom = false
  AND pl.layout::text LIKE '%"salesOrder"%' AND pl.layout::text NOT LIKE '%"quotation"%'
  AND EXISTS (SELECT 1 FROM fields t WHERE t.object_id = o.id AND t.api_name = 'quotation');
