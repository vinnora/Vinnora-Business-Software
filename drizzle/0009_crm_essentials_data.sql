-- Existing workspaces get the fields new ones are created with: Lead Score and LinkedIn on
-- enquiries, social profiles on customers and contacts, and a Forecast tab before Reports.

INSERT INTO fields (org_id, object_id, api_name, label, type, is_locked, settings, help_text, sort_order)
SELECT o.org_id, o.id, v.api, v.label, v.type, v.locked, v.settings::jsonb, v.help,
       (SELECT coalesce(max(f.sort_order), 0) FROM fields f WHERE f.object_id = o.id) + v.ord
FROM objects o
JOIN (VALUES
  ('Enquiry',  'score',     'Lead Score', 'number', true,  '{"precision":18,"scale":0}', 'Worked out automatically from 0 to 100: contact details, source, expected value and follow-ups done. Sets the rating when lead scoring is on.', 1),
  ('Enquiry',  'linkedin',  'LinkedIn',   'url',    false, '{}', NULL, 2),
  ('Customer', 'linkedin',  'LinkedIn',   'url',    false, '{}', NULL, 1),
  ('Customer', 'instagram', 'Instagram',  'url',    false, '{}', NULL, 2),
  ('Customer', 'facebook',  'Facebook',   'url',    false, '{}', NULL, 3),
  ('Contact',  'linkedin',  'LinkedIn',   'url',    false, '{}', NULL, 1),
  ('Contact',  'instagram', 'Instagram',  'url',    false, '{}', NULL, 2),
  ('Contact',  'facebook',  'Facebook',   'url',    false, '{}', NULL, 3)
) AS v(obj, api, label, type, locked, settings, help, ord) ON o.api_name = v.obj AND o.is_custom = false
WHERE NOT EXISTS (SELECT 1 FROM fields f WHERE f.object_id = o.id AND f.api_name = v.api);--> statement-breakpoint

-- Customer and contact layouts: a Social section just above System Information.
UPDATE page_layouts pl
SET layout = jsonb_insert(pl.layout, '{sections,-1}', '{"id":"social","label":"Social","columns":2,"fields":[["linkedin","instagram"],["facebook"]]}'::jsonb)
FROM objects o
WHERE o.id = pl.object_id AND o.is_custom = false AND o.api_name IN ('Customer', 'Contact')
  AND jsonb_array_length(pl.layout->'sections') > 0
  AND pl.layout::text NOT LIKE '%"linkedin"%';--> statement-breakpoint

-- Enquiry layouts: Lead Score and LinkedIn at the end of the first section.
UPDATE page_layouts pl
SET layout = jsonb_set(
  pl.layout,
  ARRAY['sections', '0', 'fields', (jsonb_array_length(pl.layout->'sections'->0->'fields') - 1)::text],
  (pl.layout->'sections'->0->'fields'->(jsonb_array_length(pl.layout->'sections'->0->'fields') - 1)) || '["score","linkedin"]'::jsonb
)
FROM objects o
WHERE o.id = pl.object_id AND o.is_custom = false AND o.api_name = 'Enquiry'
  AND jsonb_array_length(pl.layout->'sections') > 0
  AND jsonb_array_length(pl.layout->'sections'->0->'fields') > 0
  AND pl.layout::text NOT LIKE '%"score"%';--> statement-breakpoint

-- Forecast tab, just before Reports (or at the end).
UPDATE apps a
SET nav_items = (
  SELECT jsonb_agg(x ORDER BY pos)
  FROM (
    SELECT x, ord::numeric AS pos FROM jsonb_array_elements(a.nav_items) WITH ORDINALITY AS t(x, ord)
    UNION ALL
    SELECT '"forecast"'::jsonb, coalesce((SELECT ord FROM jsonb_array_elements_text(a.nav_items) WITH ORDINALITY AS r(k, ord) WHERE k = 'reports'), 100000) - 0.5
  ) s
)
WHERE a.api_name = 'crm' AND NOT a.nav_items ? 'forecast';
