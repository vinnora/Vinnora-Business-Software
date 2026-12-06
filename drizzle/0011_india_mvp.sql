-- India essentials for existing workspaces: state codes on state lists, Area / Locality in
-- addresses, WhatsApp number on contacts and enquiries, Udyam on customers, a simple 5-stage deal
-- pipeline, ready payment and delivery terms on quotations, invoice payment status and call outcomes.

-- 1. Addresses: "Street" becomes "Street / Building", plus an Area / Locality line.
UPDATE fields SET label = regexp_replace(label, ' Street$', ' Street / Building')
WHERE is_custom = false AND api_name ~ '^(billing|shipping|mailing)Street$' AND label ~ ' Street$';
--> statement-breakpoint

INSERT INTO fields (org_id, object_id, api_name, label, type, settings, sort_order)
SELECT f.org_id, f.object_id, regexp_replace(f.api_name, 'Street$', 'Locality'), regexp_replace(f.label, ' Street( / Building)?$', ' Area / Locality'), 'text', '{}'::jsonb, f.sort_order
FROM fields f
JOIN objects o ON o.id = f.object_id AND o.is_custom = false
WHERE f.is_custom = false AND f.api_name ~ '^(billing|shipping|mailing)Street$'
  AND NOT EXISTS (SELECT 1 FROM fields x WHERE x.object_id = f.object_id AND x.api_name = regexp_replace(f.api_name, 'Street$', 'Locality'));
--> statement-breakpoint

UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"billingStreet"', '"billingStreet", "billingLocality"')::jsonb
WHERE pl.layout::text LIKE '%"billingStreet"%' AND pl.layout::text NOT LIKE '%"billingLocality"%'
  AND EXISTS (SELECT 1 FROM fields x WHERE x.object_id = pl.object_id AND x.api_name = 'billingLocality');
--> statement-breakpoint

UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"shippingStreet"', '"shippingStreet", "shippingLocality"')::jsonb
WHERE pl.layout::text LIKE '%"shippingStreet"%' AND pl.layout::text NOT LIKE '%"shippingLocality"%'
  AND EXISTS (SELECT 1 FROM fields x WHERE x.object_id = pl.object_id AND x.api_name = 'shippingLocality');
--> statement-breakpoint

UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"mailingStreet"', '"mailingStreet", "mailingLocality"')::jsonb
WHERE pl.layout::text LIKE '%"mailingStreet"%' AND pl.layout::text NOT LIKE '%"mailingLocality"%'
  AND EXISTS (SELECT 1 FROM fields x WHERE x.object_id = pl.object_id AND x.api_name = 'mailingLocality');
--> statement-breakpoint

-- 2. State lists show the GST state code: "33 - Tamil Nadu". Stored values stay the same.
UPDATE fields f
SET settings = jsonb_set(f.settings, '{values}', (
  SELECT jsonb_agg(CASE WHEN s.code IS NOT NULL AND NOT (t.v ? 'label') THEN t.v || jsonb_build_object('label', s.code || ' - ' || s.name) ELSE t.v END ORDER BY t.ord)
  FROM jsonb_array_elements(f.settings->'values') WITH ORDINALITY AS t(v, ord)
  LEFT JOIN (VALUES
    ('01', 'Jammu and Kashmir'),
    ('02', 'Himachal Pradesh'),
    ('03', 'Punjab'),
    ('04', 'Chandigarh'),
    ('05', 'Uttarakhand'),
    ('06', 'Haryana'),
    ('07', 'Delhi'),
    ('08', 'Rajasthan'),
    ('09', 'Uttar Pradesh'),
    ('10', 'Bihar'),
    ('11', 'Sikkim'),
    ('12', 'Arunachal Pradesh'),
    ('13', 'Nagaland'),
    ('14', 'Manipur'),
    ('15', 'Mizoram'),
    ('16', 'Tripura'),
    ('17', 'Meghalaya'),
    ('18', 'Assam'),
    ('19', 'West Bengal'),
    ('20', 'Jharkhand'),
    ('21', 'Odisha'),
    ('22', 'Chhattisgarh'),
    ('23', 'Madhya Pradesh'),
    ('24', 'Gujarat'),
    ('26', 'Dadra and Nagar Haveli and Daman and Diu'),
    ('27', 'Maharashtra'),
    ('29', 'Karnataka'),
    ('30', 'Goa'),
    ('31', 'Lakshadweep'),
    ('32', 'Kerala'),
    ('33', 'Tamil Nadu'),
    ('34', 'Puducherry'),
    ('35', 'Andaman and Nicobar Islands'),
    ('36', 'Telangana'),
    ('37', 'Andhra Pradesh'),
    ('38', 'Ladakh'),
    ('97', 'Other Territory')
  ) AS s(code, name) ON s.name = t.v->>'value'
))
WHERE f.type = 'picklist' AND f.settings->'values'->0->>'value' = 'Jammu and Kashmir';
--> statement-breakpoint

-- 3. Customer: "GST Status" with clearer choices, and MSME / Udyam number.
UPDATE fields f
SET label = 'GST Status',
    settings = jsonb_set(f.settings, '{values}', (
      SELECT jsonb_agg(CASE t.v->>'value' WHEN 'Regular' THEN t.v || '{"label":"Registered"}'::jsonb WHEN 'Consumer' THEN t.v || '{"label":"Consumer (B2C)"}'::jsonb ELSE t.v END ORDER BY t.ord)
      FROM jsonb_array_elements(f.settings->'values') WITH ORDINALITY AS t(v, ord)
    ))
FROM objects o
WHERE o.id = f.object_id AND o.api_name = 'Customer' AND o.is_custom = false
  AND f.api_name = 'gstRegistration' AND f.label = 'GST Registration' AND jsonb_typeof(f.settings->'values') = 'array';
--> statement-breakpoint

-- 4. New fields.
INSERT INTO fields (org_id, object_id, api_name, label, type, settings, help_text, sort_order)
SELECT o.org_id, o.id, v.api, v.label, v.type, v.settings::jsonb, v.help,
       (SELECT coalesce(max(f.sort_order), 0) FROM fields f WHERE f.object_id = o.id) + v.ord
FROM objects o
JOIN (VALUES
  ('Customer', 'udyam', 'MSME / Udyam No.', 'text', '{}', 'Udyam Registration Number, e.g. UDYAM-TN-02-0012345.', 1),
  ('Contact', 'whatsappSameAsMobile', 'Mobile is on WhatsApp', 'checkbox', '{"defaultValue":true}', NULL, 1),
  ('Contact', 'whatsapp', 'WhatsApp Number', 'phone', '{}', 'Only when it is different from the mobile number.', 2),
  ('Enquiry', 'whatsappSameAsMobile', 'Mobile is on WhatsApp', 'checkbox', '{"defaultValue":true}', NULL, 1),
  ('Enquiry', 'whatsapp', 'WhatsApp Number', 'phone', '{}', 'Only when it is different from the mobile number.', 2),
  ('Invoice', 'paymentStatus', 'Payment Status', 'formula', '{"formula":"IF(BLANKVALUE(amountReceived, 0) >= grandTotal, \"Paid\", IF(BLANKVALUE(amountReceived, 0) > 0, \"Partially Paid\", \"Unpaid\"))","returnType":"text"}', NULL, 1),
  ('FollowUp', 'callOutcome', 'Call Outcome', 'picklist', '{"values":[{"value":"Answered"},{"value":"Busy"},{"value":"No Answer"},{"value":"Call Back Later"},{"value":"Switched Off"},{"value":"Wrong Number"}]}', NULL, 1)
) AS v(obj, api, label, type, settings, help, ord) ON o.api_name = v.obj AND o.is_custom = false
WHERE NOT EXISTS (SELECT 1 FROM fields f WHERE f.object_id = o.id AND f.api_name = v.api);
--> statement-breakpoint

UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"mobile"', '"mobile", "whatsappSameAsMobile", "whatsapp"')::jsonb
FROM objects o
WHERE o.id = pl.object_id AND o.is_custom = false AND o.api_name IN ('Contact', 'Enquiry')
  AND pl.layout::text LIKE '%"mobile"%' AND pl.layout::text NOT LIKE '%"whatsappSameAsMobile"%'
  AND EXISTS (SELECT 1 FROM fields x WHERE x.object_id = o.id AND x.api_name = 'whatsappSameAsMobile');
--> statement-breakpoint

UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"pan"', '"pan", "udyam"')::jsonb
FROM objects o
WHERE o.id = pl.object_id AND o.is_custom = false AND o.api_name IN ('Customer')
  AND pl.layout::text LIKE '%"pan"%' AND pl.layout::text NOT LIKE '%"udyam"%'
  AND EXISTS (SELECT 1 FROM fields x WHERE x.object_id = o.id AND x.api_name = 'udyam');
--> statement-breakpoint

UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"balanceDue"', '"balanceDue", "paymentStatus"')::jsonb
FROM objects o
WHERE o.id = pl.object_id AND o.is_custom = false AND o.api_name IN ('Invoice')
  AND pl.layout::text LIKE '%"balanceDue"%' AND pl.layout::text NOT LIKE '%"paymentStatus"%'
  AND EXISTS (SELECT 1 FROM fields x WHERE x.object_id = o.id AND x.api_name = 'paymentStatus');
--> statement-breakpoint

UPDATE page_layouts pl
SET layout = regexp_replace(pl.layout::text, '"type"', '"type", "callOutcome"')::jsonb
FROM objects o
WHERE o.id = pl.object_id AND o.is_custom = false AND o.api_name IN ('FollowUp')
  AND pl.layout::text LIKE '%"type"%' AND pl.layout::text NOT LIKE '%"callOutcome"%'
  AND EXISTS (SELECT 1 FROM fields x WHERE x.object_id = o.id AND x.api_name = 'callOutcome');
--> statement-breakpoint

-- 5. Deals: a simple 5-stage pipeline. New Enquiry → Follow-up → Quote Sent → Negotiation → Won / Lost.
UPDATE fields f SET settings = replace(replace(replace(f.settings::text, '"Prospecting"', '"New Enquiry"'), '"Requirement Gathering"', '"Follow-up"'), '"Proposal / Quotation"', '"Quote Sent"')::jsonb
FROM objects o WHERE o.id = f.object_id AND o.api_name = 'Deal' AND o.is_custom = false AND f.api_name = 'stage' AND (f.settings::text LIKE '%"Prospecting"%' OR f.settings::text LIKE '%"Requirement Gathering"%' OR f.settings::text LIKE '%"Proposal / Quotation"%');
--> statement-breakpoint

UPDATE records r
SET data = jsonb_set(r.data, '{stage}', to_jsonb(CASE r.data->>'stage' WHEN 'Prospecting' THEN 'New Enquiry' WHEN 'Requirement Gathering' THEN 'Follow-up' ELSE 'Quote Sent' END))
FROM objects o WHERE o.id = r.object_id AND o.api_name = 'Deal' AND o.is_custom = false AND r.data->>'stage' IN ('Prospecting', 'Requirement Gathering', 'Proposal / Quotation');
--> statement-breakpoint

UPDATE record_types t SET picklist_values = replace(replace(replace(t.picklist_values::text, '"Prospecting"', '"New Enquiry"'), '"Requirement Gathering"', '"Follow-up"'), '"Proposal / Quotation"', '"Quote Sent"')::jsonb
FROM objects o WHERE o.id = t.object_id AND o.api_name = 'Deal' AND o.is_custom = false AND (t.picklist_values::text LIKE '%"Prospecting"%' OR t.picklist_values::text LIKE '%"Requirement Gathering"%' OR t.picklist_values::text LIKE '%"Proposal / Quotation"%');
--> statement-breakpoint

UPDATE list_views v SET filters = replace(replace(replace(v.filters::text, '"Prospecting"', '"New Enquiry"'), '"Requirement Gathering"', '"Follow-up"'), '"Proposal / Quotation"', '"Quote Sent"')::jsonb
FROM objects o WHERE o.id = v.object_id AND o.api_name = 'Deal' AND o.is_custom = false AND (v.filters::text LIKE '%"Prospecting"%' OR v.filters::text LIKE '%"Requirement Gathering"%' OR v.filters::text LIKE '%"Proposal / Quotation"%');
--> statement-breakpoint

UPDATE reports rp SET filters = replace(replace(replace(rp.filters::text, '"Prospecting"', '"New Enquiry"'), '"Requirement Gathering"', '"Follow-up"'), '"Proposal / Quotation"', '"Quote Sent"')::jsonb
FROM objects o WHERE o.id = rp.object_id AND o.api_name = 'Deal' AND o.is_custom = false AND (rp.filters::text LIKE '%"Prospecting"%' OR rp.filters::text LIKE '%"Requirement Gathering"%' OR rp.filters::text LIKE '%"Proposal / Quotation"%');
--> statement-breakpoint

UPDATE automations a SET conditions = replace(replace(replace(a.conditions::text, '"Prospecting"', '"New Enquiry"'), '"Requirement Gathering"', '"Follow-up"'), '"Proposal / Quotation"', '"Quote Sent"')::jsonb, actions = replace(replace(replace(a.actions::text, '"Prospecting"', '"New Enquiry"'), '"Requirement Gathering"', '"Follow-up"'), '"Proposal / Quotation"', '"Quote Sent"')::jsonb
FROM objects o WHERE o.id = a.object_id AND o.api_name = 'Deal' AND o.is_custom = false AND ((a.conditions::text LIKE '%"Prospecting"%' OR a.conditions::text LIKE '%"Requirement Gathering"%' OR a.conditions::text LIKE '%"Proposal / Quotation"%') OR (a.actions::text LIKE '%"Prospecting"%' OR a.actions::text LIKE '%"Requirement Gathering"%' OR a.actions::text LIKE '%"Proposal / Quotation"%'));
--> statement-breakpoint

-- 6. Quotations: no approval steps (Draft → Sent → Accepted / Rejected / Expired).
UPDATE records r SET data = jsonb_set(r.data, '{status}', '"Draft"')
FROM objects o WHERE o.id = r.object_id AND o.api_name = 'Quotation' AND o.is_custom = false AND r.data->>'status' IN ('In Review', 'Approved');
--> statement-breakpoint

UPDATE fields f
SET settings = jsonb_set(f.settings, '{values}', (
  SELECT coalesce(jsonb_agg(t.v ORDER BY t.ord), '[]'::jsonb)
  FROM jsonb_array_elements(f.settings->'values') WITH ORDINALITY AS t(v, ord)
  WHERE t.v->>'value' NOT IN ('In Review', 'Approved')
))
FROM objects o
WHERE o.id = f.object_id AND o.api_name = 'Quotation' AND o.is_custom = false AND f.api_name = 'status'
  AND (f.settings->'values') @> '[{"value":"In Review"}]';
--> statement-breakpoint

UPDATE record_types t
SET picklist_values = jsonb_set(t.picklist_values, '{status}', (
  SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(t.picklist_values->'status') x WHERE x #>> '{}' NOT IN ('In Review', 'Approved')
))
FROM objects o
WHERE o.id = t.object_id AND o.api_name = 'Quotation' AND o.is_custom = false AND jsonb_typeof(t.picklist_values->'status') = 'array';
--> statement-breakpoint

-- 7. Quotations: payment and delivery terms become ready lists. Typed terms that are not on the
-- list move into Terms & Conditions, so nothing is lost.
UPDATE records r
SET data = (r.data - 'paymentTerms') || jsonb_build_object('termsAndConditions',
  trim(both E'\n' FROM coalesce(r.data->>'termsAndConditions', '') || E'\n' || 'Payment terms: ' || (r.data->>'paymentTerms')))
FROM objects o
WHERE o.id = r.object_id AND o.api_name = 'Quotation' AND o.is_custom = false
  AND coalesce(r.data->>'paymentTerms', '') <> '' AND r.data->>'paymentTerms' NOT IN ('100% Advance', '50% Advance, 50% on Delivery', 'Against Delivery', 'Net 15 Days', 'Net 30 Days', 'Net 45 Days', 'Net 60 Days')
  AND EXISTS (SELECT 1 FROM fields f WHERE f.object_id = o.id AND f.api_name = 'paymentTerms' AND f.type <> 'picklist');
--> statement-breakpoint

UPDATE records r
SET data = (r.data - 'deliveryTerms') || jsonb_build_object('termsAndConditions',
  trim(both E'\n' FROM coalesce(r.data->>'termsAndConditions', '') || E'\n' || 'Delivery terms: ' || (r.data->>'deliveryTerms')))
FROM objects o
WHERE o.id = r.object_id AND o.api_name = 'Quotation' AND o.is_custom = false
  AND coalesce(r.data->>'deliveryTerms', '') <> '' AND r.data->>'deliveryTerms' NOT IN ('Ex-Works', 'FOR Destination', 'Door Delivery (Freight Included)', 'Freight Extra at Actuals', 'Courier Charges Extra')
  AND EXISTS (SELECT 1 FROM fields f WHERE f.object_id = o.id AND f.api_name = 'deliveryTerms' AND f.type <> 'picklist');
--> statement-breakpoint

UPDATE fields f
SET type = 'picklist',
    label = CASE f.api_name WHEN 'deliveryTerms' THEN 'Delivery / Freight' ELSE f.label END,
    settings = (CASE f.api_name WHEN 'paymentTerms' THEN '{"values":[{"value":"100% Advance"},{"value":"50% Advance, 50% on Delivery","isDefault":true},{"value":"Against Delivery"},{"value":"Net 15 Days"},{"value":"Net 30 Days"},{"value":"Net 45 Days"},{"value":"Net 60 Days"}]}' ELSE '{"values":[{"value":"Ex-Works","isDefault":true},{"value":"FOR Destination"},{"value":"Door Delivery (Freight Included)"},{"value":"Freight Extra at Actuals"},{"value":"Courier Charges Extra"}]}' END)::jsonb
FROM objects o
WHERE o.id = f.object_id AND o.api_name = 'Quotation' AND o.is_custom = false
  AND f.api_name IN ('paymentTerms', 'deliveryTerms') AND f.type <> 'picklist';
--> statement-breakpoint

UPDATE fields f SET help_text = 'Filled in from Settings → Quotation Terms on new quotations.'
FROM objects o
WHERE o.id = f.object_id AND o.api_name = 'Quotation' AND o.is_custom = false AND f.api_name = 'termsAndConditions' AND f.help_text IS NULL;
