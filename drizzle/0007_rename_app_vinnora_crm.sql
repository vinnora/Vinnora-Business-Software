-- The single app is called Vinnora CRM (for workspaces that ran 0006 under its earlier name).
UPDATE apps SET label = 'Vinnora CRM' WHERE api_name = 'crm' AND label = 'Sales & Service';
