/** Creates a new workspace's standard metadata: profiles, apps, objects, fields, layouts, list views. */
import type { DB } from '@/lib/db';
import { apps, fields, layoutAssignments, listViews, objects, pageLayouts, profiles, type LayoutDefinition, type ObjectPermission } from '@/lib/db/schema';
import { STANDARD_APPS, STANDARD_OBJECTS, type StdField, type StdObject } from './standard-objects';

const FULL: ObjectPermission = { read: true, create: true, edit: true, delete: true, viewAll: true, modifyAll: true };
const CRUD: ObjectPermission = { read: true, create: true, edit: true, delete: true };
const READ: ObjectPermission = { read: true };

/** System permissions an admin can grant on profiles / permission sets. */
export const SYSTEM_PERMISSIONS: { key: string; label: string; description: string }[] = [
  { key: 'viewSetup', label: 'View Settings', description: 'Open Settings and see configuration.' },
  { key: 'customizeApplication', label: 'Customise Application', description: 'Create and change objects, fields, layouts, rules, workflows and apps.' },
  { key: 'manageUsers', label: 'Manage Users', description: 'Add users, reset passwords, assign profiles, roles and permission sets.' },
  { key: 'manageProfiles', label: 'Manage Profiles & Permission Sets', description: 'Change what each profile and permission set allows.' },
  { key: 'viewAllData', label: 'View All Data', description: 'Read every record, ignoring sharing.' },
  { key: 'modifyAllData', label: 'Modify All Data', description: 'Edit and delete every record, ignoring sharing.' },
  { key: 'manageReports', label: 'Manage Public Reports & Dashboards', description: 'Create and edit shared reports and dashboards.' },
  { key: 'exportReports', label: 'Export Reports', description: 'Download report data as Excel/CSV.' },
  { key: 'importData', label: 'Import Data', description: 'Bulk import records from Excel/CSV.' },
  { key: 'manageEmailTemplates', label: 'Manage Email Templates', description: 'Create and edit shared email templates.' },
  { key: 'sendBulkEmail', label: 'Send Bulk Email', description: 'Send email blasts to segments.' },
  { key: 'approveDiscounts', label: 'Approve Discounts', description: 'Approve quotations above the discount limit.' },
  { key: 'viewEncryptedData', label: 'View Encrypted Data', description: 'See Encrypted Text fields in full instead of masked.' },
  { key: 'viewAuditTrail', label: 'View Audit Trail', description: 'See the record of Settings changes.' },
];

const ALL_SYSTEM = Object.fromEntries(SYSTEM_PERMISSIONS.map((p) => [p.key, true]));

const objNames = STANDARD_OBJECTS.map((o) => o.apiName);
const by = (cloud: string) => STANDARD_OBJECTS.filter((o) => o.element === cloud).map((o) => o.apiName);
const permsFor = (names: string[], perm: ObjectPermission) => Object.fromEntries(names.map((n) => [n, perm]));
const shared = by('core');

function standardProfiles() {
  return [
    {
      name: 'Administrator',
      description: 'Full access to everything, including Settings.',
      objectPermissions: permsFor(objNames, FULL),
      systemPermissions: ALL_SYSTEM,
      appAccess: STANDARD_APPS.map((a) => a.apiName),
    },
    {
      name: 'Standard User',
      description: 'Works with records in every cloud; no Settings access.',
      objectPermissions: permsFor(objNames, CRUD),
      systemPermissions: { exportReports: true },
      appAccess: STANDARD_APPS.map((a) => a.apiName),
    },
    {
      name: 'Sales User',
      description: 'Agni Sales: enquiries to invoices and payments.',
      objectPermissions: { ...permsFor(objNames, READ), ...permsFor([...by('agni'), ...shared], CRUD) },
      systemPermissions: { exportReports: true },
      appAccess: ['sales'],
    },
    {
      name: 'Service Agent',
      description: 'Jal Service: tickets, job cards and visits.',
      objectPermissions: { ...permsFor(objNames, READ), ...permsFor([...by('jal'), ...shared], CRUD) },
      systemPermissions: {},
      appAccess: ['service'],
    },
    {
      name: 'Marketing User',
      description: 'Vayu Marketing: campaigns, segments, blasts and web forms.',
      objectPermissions: { ...permsFor(objNames, READ), ...permsFor([...by('vayu'), 'Enquiry', 'Contact'], CRUD) },
      systemPermissions: { sendBulkEmail: true, manageEmailTemplates: true },
      appAccess: ['marketing'],
    },
    {
      name: 'Production User',
      description: 'Prithvi Manufacturing: production, purchase, stock and dispatch.',
      objectPermissions: { ...permsFor(objNames, READ), ...permsFor([...by('prithvi'), 'Product'], CRUD) },
      systemPermissions: {},
      appAccess: ['manufacturing'],
    },
    {
      name: 'Store Manager',
      description: 'Akash Commerce: stores, listings, coupons, online orders and returns.',
      objectPermissions: { ...permsFor(objNames, READ), ...permsFor([...by('akash'), 'SalesOrder', 'SalesOrderLine', 'Product', 'Customer'], CRUD) },
      systemPermissions: {},
      appAccess: ['commerce'],
    },
    {
      name: 'Read Only',
      description: 'Can view records in every cloud but not change them.',
      objectPermissions: permsFor(objNames, READ),
      systemPermissions: {},
      appAccess: STANDARD_APPS.map((a) => a.apiName),
    },
  ];
}

/** Default page layout: a details section in two columns, a notes section, the system section. */
export function defaultLayout(obj: Pick<StdObject, 'fields' | 'highlights'>, children: { object: string; field: string }[]): LayoutDefinition {
  const longText = (f: StdField) => f.type === 'longtext' || f.type === 'richtext' || f.type === 'textarea';
  const isAddress = (f: StdField) => /^(billing|shipping|mailing|address)(Street|City|State|Pincode|Country)$/.test(f.apiName);
  const isTotal = (f: StdField) => ['placeOfSupply', 'subtotal', 'totalTax', 'cgst', 'sgst', 'igst', 'shippingCharges', 'grandTotal', 'lineCount', 'amountReceived', 'balanceDue'].includes(f.apiName);

  const main = ['name', ...obj.fields.filter((f) => !longText(f) && !isAddress(f) && !isTotal(f)).map((f) => f.apiName), 'ownerId'];
  const half = Math.ceil(main.length / 2);
  const sections: LayoutDefinition['sections'] = [{ id: 'details', label: 'Details', columns: 2, fields: [main.slice(0, half), main.slice(half)] }];

  const totals = obj.fields.filter(isTotal).map((f) => f.apiName);
  if (totals.length) {
    const h = Math.ceil(totals.length / 2);
    sections.push({ id: 'totals', label: 'Tax & Totals', columns: 2, fields: [totals.slice(0, h), totals.slice(h)] });
  }
  for (const prefix of ['billing', 'shipping', 'mailing', 'address']) {
    const addr = obj.fields.filter((f) => f.apiName.startsWith(prefix) && isAddress(f)).map((f) => f.apiName);
    if (addr.length) {
      const label = prefix === 'address' ? 'Address' : `${prefix[0].toUpperCase()}${prefix.slice(1)} Address`;
      sections.push({ id: `addr-${prefix}`, label, columns: 1, fields: [addr] });
    }
  }
  const notes = obj.fields.filter(longText).map((f) => f.apiName);
  if (notes.length) sections.push({ id: 'notes', label: 'Description & Notes', columns: 1, fields: [notes] });
  sections.push({ id: 'system', label: 'System Information', columns: 2, fields: [['createdById', 'createdAt'], ['updatedById', 'updatedAt']] });

  return {
    sections,
    relatedLists: children.map((c) => ({ object: c.object, field: c.field, columns: [] })),
    highlights: obj.highlights,
  };
}

export async function seedWorkspace(db: DB, orgId: string) {
  // Profiles
  const createdProfiles = await db
    .insert(profiles)
    .values(standardProfiles().map((p) => ({ ...p, orgId, isSystem: true })))
    .returning({ id: profiles.id, name: profiles.name });

  // Apps
  await db.insert(apps).values(
    STANDARD_APPS.map((a, i) => ({ orgId, apiName: a.apiName, label: a.label, description: a.description, element: a.element, navItems: a.navItems, isStandard: true, sortOrder: i })),
  );

  // Objects
  const createdObjects = await db
    .insert(objects)
    .values(
      STANDARD_OBJECTS.map((o) => ({
        orgId,
        apiName: o.apiName,
        label: o.label,
        pluralLabel: o.pluralLabel,
        description: o.description,
        icon: o.icon,
        element: o.element,
        nameFieldLabel: o.nameFieldLabel,
        nameFieldType: o.autoNumber ? 'autonumber' : 'text',
        autoNumberFormat: o.autoNumber || null,
        defaultSharing: o.defaultSharing || 'readwrite',
      })),
    )
    .returning({ id: objects.id, apiName: objects.apiName });
  const objId = new Map(createdObjects.map((o) => [o.apiName, o.id]));

  // Fields
  const fieldRows = STANDARD_OBJECTS.flatMap((o) =>
    o.fields.map((f, i) => ({
      orgId,
      objectId: objId.get(o.apiName)!,
      apiName: f.apiName,
      label: f.label,
      type: f.type,
      required: Boolean(f.required),
      unique: Boolean(f.unique),
      isLocked: Boolean(f.locked),
      settings: f.settings || {},
      helpText: f.helpText || null,
      sortOrder: i,
    })),
  );
  for (let i = 0; i < fieldRows.length; i += 200) await db.insert(fields).values(fieldRows.slice(i, i + 200));

  // Child relationships, for related lists on the parent's layout.
  const children = new Map<string, { object: string; field: string }[]>();
  for (const o of STANDARD_OBJECTS) {
    for (const f of o.fields) {
      const ref = f.settings?.referenceTo;
      if ((f.type === 'lookup' || f.type === 'masterdetail') && ref && ref !== 'User' && ref !== o.apiName) {
        children.set(ref, [...(children.get(ref) || []), { object: o.apiName, field: f.apiName }]);
      }
    }
  }

  // Layouts (one default per object, assigned to every profile) and "All" list views.
  const createdLayouts = await db
    .insert(pageLayouts)
    .values(STANDARD_OBJECTS.map((o) => ({ orgId, objectId: objId.get(o.apiName)!, name: `${o.label} Layout`, layout: defaultLayout(o, children.get(o.apiName) || []), isDefault: true })))
    .returning({ id: pageLayouts.id, objectId: pageLayouts.objectId });
  const assignments = createdLayouts.flatMap((l) => createdProfiles.map((p) => ({ orgId, objectId: l.objectId, profileId: p.id, layoutId: l.id })));
  for (let i = 0; i < assignments.length; i += 300) await db.insert(layoutAssignments).values(assignments.slice(i, i + 300));

  await db.insert(listViews).values(
    STANDARD_OBJECTS.flatMap((o) => [
      { orgId, objectId: objId.get(o.apiName)!, name: `All ${o.pluralLabel}`, scope: 'all', columns: o.listColumns, isStandard: true },
      { orgId, objectId: objId.get(o.apiName)!, name: `My ${o.pluralLabel}`, scope: 'mine', columns: o.listColumns, isStandard: true },
      { orgId, objectId: objId.get(o.apiName)!, name: 'Recently Viewed', scope: 'recent', columns: o.listColumns, isStandard: true, sortField: 'updatedAt' },
    ]),
  );

  return { adminProfileId: createdProfiles.find((p) => p.name === 'Administrator')!.id };
}
