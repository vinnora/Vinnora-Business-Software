/** Creates a new workspace's standard metadata: profiles, apps, objects, fields, layouts, list views. */
import { and, eq } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { apps, fields, layoutAssignments, listViews, objects, pageLayouts, profiles, type LayoutDefinition, type ObjectPermission } from '@/lib/db/schema';
import { INDUSTRY_PACKS, type IndustryPack } from './industry-objects';
import { SALES_OBJECTS, SERVICE_OBJECTS, SHARED_OBJECTS, STANDARD_APPS, STANDARD_OBJECTS, type StdField, type StdObject } from './standard-objects';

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
  { key: 'manageReports', label: 'Manage Public Reports', description: 'Create and edit shared reports.' },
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
const permsFor = (names: string[], perm: ObjectPermission) => Object.fromEntries(names.map((n) => [n, perm]));
const ALL_APPS = STANDARD_APPS.map((a) => a.apiName);

function standardProfiles() {
  return [
    {
      name: 'Administrator',
      description: 'Full access to everything, including Settings.',
      objectPermissions: permsFor(objNames, FULL),
      systemPermissions: ALL_SYSTEM,
      appAccess: ALL_APPS,
    },
    {
      name: 'Standard User',
      description: 'Works with every sales and service record; no Settings access.',
      objectPermissions: permsFor(objNames, CRUD),
      systemPermissions: { exportReports: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'Sales User',
      description: 'Sales: enquiries to invoices and payments. Can view service records.',
      objectPermissions: { ...permsFor(objNames, READ), ...permsFor([...SALES_OBJECTS, ...SHARED_OBJECTS], CRUD) },
      systemPermissions: { exportReports: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'Service Agent',
      description: 'Service: tickets, AMCs, job cards and visits. Can view sales records.',
      objectPermissions: { ...permsFor(objNames, READ), ...permsFor([...SERVICE_OBJECTS, ...SHARED_OBJECTS], CRUD) },
      systemPermissions: {},
      appAccess: ALL_APPS,
    },
    {
      name: 'Read Only',
      description: 'Can view every record but not change it.',
      objectPermissions: permsFor(objNames, READ),
      systemPermissions: {},
      appAccess: ALL_APPS,
    },
  ];
}

/** Default page layout: a details section in two columns, a notes section, the system section. */
export function defaultLayout(obj: Pick<StdObject, 'fields' | 'highlights'>, children: { object: string; field: string }[]): LayoutDefinition {
  const longText = (f: StdField) => f.type === 'longtext' || f.type === 'richtext' || f.type === 'textarea';
  const isAddress = (f: StdField) => /^(billing|shipping|mailing|address)(Street|Locality|City|State|Pincode|Country)$/.test(f.apiName);
  const isTotal = (f: StdField) => ['placeOfSupply', 'subtotal', 'totalTax', 'cgst', 'sgst', 'igst', 'shippingCharges', 'grandTotal', 'lineCount', 'amountReceived', 'tdsDeducted', 'balanceDue', 'paymentStatus'].includes(f.apiName);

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

/** Access to industry-pack objects for each standard profile. */
function packPermission(profileName: string): ObjectPermission {
  if (profileName === 'Administrator') return FULL;
  if (profileName === 'Standard User' || profileName === 'Sales User' || profileName === 'Service Agent') return CRUD;
  return READ;
}

/** Link fields of `objs` that point at another object, grouped by the parent (for related lists). */
function childRelationships(objs: StdObject[]) {
  const children = new Map<string, { object: string; field: string }[]>();
  for (const o of objs) {
    for (const f of o.fields) {
      const ref = f.settings?.referenceTo;
      if ((f.type === 'lookup' || f.type === 'masterdetail') && ref && ref !== 'User' && ref !== o.apiName) {
        children.set(ref, [...(children.get(ref) || []), { object: o.apiName, field: f.apiName }]);
      }
    }
  }
  return children;
}

/**
 * Objects, fields, default layouts (assigned to every profile) and standard list views for `objs`.
 * `allObjs` is every object the workspace will have, so parents get related lists for their children.
 */
async function installObjects(db: DB, orgId: string, objs: StdObject[], profileIds: string[], allObjs: StdObject[]) {
  if (!objs.length) return new Map<string, string>();
  const createdObjects = await db
    .insert(objects)
    .values(
      objs.map((o) => ({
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

  const fieldRows = objs.flatMap((o) =>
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

  const children = childRelationships(allObjs);
  const createdLayouts = await db
    .insert(pageLayouts)
    .values(objs.map((o) => ({ orgId, objectId: objId.get(o.apiName)!, name: `${o.label} Layout`, layout: defaultLayout(o, children.get(o.apiName) || []), isDefault: true })))
    .returning({ id: pageLayouts.id, objectId: pageLayouts.objectId });
  const assignments = createdLayouts.flatMap((l) => profileIds.map((profileId) => ({ orgId, objectId: l.objectId, profileId, layoutId: l.id })));
  for (let i = 0; i < assignments.length; i += 300) await db.insert(layoutAssignments).values(assignments.slice(i, i + 300));

  await db.insert(listViews).values(
    objs.flatMap((o) => [
      { orgId, objectId: objId.get(o.apiName)!, name: `All ${o.pluralLabel}`, scope: 'all', columns: o.listColumns, isStandard: true },
      { orgId, objectId: objId.get(o.apiName)!, name: `My ${o.pluralLabel}`, scope: 'mine', columns: o.listColumns, isStandard: true },
      { orgId, objectId: objId.get(o.apiName)!, name: 'Recently Viewed', scope: 'recent', columns: o.listColumns, isStandard: true, sortField: 'updatedAt' },
    ]),
  );
  return objId;
}

function navWithPack(apiName: string, navItems: string[], pack: IndustryPack | undefined) {
  const extra = (pack?.nav[apiName] || []).filter((k) => !navItems.includes(k));
  if (!extra.length) return navItems;
  const at = navItems[0] === 'home' ? 1 : 0;
  return [...navItems.slice(0, at), ...extra, ...navItems.slice(at)];
}

export async function seedWorkspace(db: DB, orgId: string, industry?: string | null) {
  const pack = industry ? INDUSTRY_PACKS[industry] : undefined;
  const packObjs = pack?.objects ?? [];

  const createdProfiles = await db
    .insert(profiles)
    .values(
      standardProfiles().map((p) => ({
        ...p,
        objectPermissions: { ...p.objectPermissions, ...Object.fromEntries(packObjs.map((o) => [o.apiName, packPermission(p.name)])) },
        orgId,
        isSystem: true,
      })),
    )
    .returning({ id: profiles.id, name: profiles.name });

  await db.insert(apps).values(
    STANDARD_APPS.map((a, i) => ({ orgId, apiName: a.apiName, label: a.label, description: a.description, element: a.element, navItems: navWithPack(a.apiName, a.navItems, pack), isStandard: true, sortOrder: i })),
  );

  const all = [...STANDARD_OBJECTS, ...packObjs];
  await installObjects(
    db,
    orgId,
    all,
    createdProfiles.map((p) => p.id),
    all,
  );

  return { adminProfileId: createdProfiles.find((p) => p.name === 'Administrator')!.id };
}

/**
 * Add an industry's pack to an existing workspace: objects it doesn't have yet, access for every
 * profile, tabs in the standard apps and related lists on parents' default layouts. Safe to repeat.
 */
export async function installIndustryPack(db: DB, orgId: string, industry: string): Promise<string[]> {
  const pack = INDUSTRY_PACKS[industry];
  if (!pack) return [];
  const existing = new Set((await db.select({ api: objects.apiName }).from(objects).where(eq(objects.orgId, orgId))).map((o) => o.api));
  const missing = pack.objects.filter((o) => !existing.has(o.apiName));
  if (!missing.length) return [];

  const profs = await db.select({ id: profiles.id, name: profiles.name, op: profiles.objectPermissions }).from(profiles).where(eq(profiles.orgId, orgId));
  await installObjects(
    db,
    orgId,
    missing,
    profs.map((p) => p.id),
    pack.objects,
  );
  for (const p of profs) {
    const perm = packPermission(p.name);
    await db
      .update(profiles)
      .set({ objectPermissions: { ...p.op, ...Object.fromEntries(missing.map((o) => [o.apiName, perm])) } })
      .where(eq(profiles.id, p.id));
  }

  const appRows = await db.select({ id: apps.id, apiName: apps.apiName, navItems: apps.navItems }).from(apps).where(and(eq(apps.orgId, orgId), eq(apps.isStandard, true)));
  for (const a of appRows) {
    const next = navWithPack(a.apiName, a.navItems, pack);
    if (next !== a.navItems) await db.update(apps).set({ navItems: next }).where(eq(apps.id, a.id));
  }

  // Related lists on existing parents (e.g. Bank Accounts on Customer).
  const missingNames = new Set(missing.map((o) => o.apiName));
  const children = childRelationships(missing);
  for (const [parentApi, list] of children) {
    if (missingNames.has(parentApi)) continue;
    const [parentObj] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, parentApi))).limit(1);
    if (!parentObj) continue;
    const layouts = await db.select().from(pageLayouts).where(and(eq(pageLayouts.objectId, parentObj.id), eq(pageLayouts.isDefault, true)));
    for (const l of layouts) {
      const have = new Set(l.layout.relatedLists.map((r) => `${r.object}.${r.field}`));
      const add = list.filter((c) => !have.has(`${c.object}.${c.field}`)).map((c) => ({ ...c, columns: [] }));
      if (add.length) await db.update(pageLayouts).set({ layout: { ...l.layout, relatedLists: [...l.layout.relatedLists, ...add] } }).where(eq(pageLayouts.id, l.id));
    }
  }
  return missing.map((o) => o.label);
}
