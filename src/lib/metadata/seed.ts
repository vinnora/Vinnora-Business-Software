/** Creates a new workspace's standard metadata: profiles, apps, objects, fields, layouts, list views. */
import { GST_RATE_CHOICES } from '@/lib/gst-rates';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { apps, fields, layoutAssignments, listViews, objects, pageLayouts, profiles, type FieldPermission, type LayoutDefinition, type ObjectPermission } from '@/lib/db/schema';
import { EMPLOYEE_PRIVATE_FIELDS, FIELD_ADDITIONS, HR_PRIVATE_OBJECTS } from './app-objects';
import { FORMULA_UPDATES, PICKLIST_ADDITIONS, ROLLUP_FILTER_UPDATES } from './finance-objects';
import { FLEET_PICKLIST_REMOVALS } from './fleet-objects';
import { UNIT_COST_DECIMALS, UNIT_COST_FIELDS } from './inventory-objects';
import { NOT_OPTIONAL, QUOTATION_ROLLUP_FILTERS } from './sales-objects';
import { SERVICE_OPTIONAL_FIELDS } from './service-objects';
import { keyFields } from './key-fields';
import { upgradeNamesAndCopies } from './name-upgrade';
import { simplifyWorkspace } from './simplify-upgrade';
import { INDUSTRY_PACKS, type IndustryPack } from './industry-objects';
import {
  CRM_APP,
  FINANCE_OBJECT_NAMES,
  FLEET_OBJECT_NAMES,
  MARKETING_OBJECT_NAMES,
  OPERATIONS_OBJECT_NAMES,
  PEOPLE_OBJECT_NAMES,
  SALES_OBJECTS,
  SERVICE_OBJECTS,
  SHARED_OBJECTS,
  STANDARD_APPS,
  STANDARD_OBJECTS,
  type StdField,
  type StdObject,
} from './standard-objects';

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
  { key: 'exportReports', label: 'Export Data', description: 'Download records, registers and results as Excel/CSV.' },
  { key: 'importData', label: 'Import Data', description: 'Bulk import records from Excel/CSV.' },
  { key: 'manageEmailTemplates', label: 'Manage Email Templates', description: 'Create and edit shared email templates.' },
  { key: 'sendBulkEmail', label: 'Send Bulk Email', description: 'Send or schedule email, SMS and WhatsApp campaigns, and start journeys.' },
  { key: 'manageAccounting', label: 'Manage Accounting', description: "Change Finance settings and lock dates, post in locked periods and approve sales over a customer's credit limit." },
  { key: 'viewEncryptedData', label: 'View Encrypted Data', description: 'See Encrypted Text fields in full instead of masked.' },
  { key: 'viewAuditTrail', label: 'View Audit Trail', description: 'See the audit trail: who changed Settings, users, security and data, and who signed in.' },
];

const ALL_SYSTEM = Object.fromEntries(SYSTEM_PERMISSIONS.map((p) => [p.key, true]));

const objNames = STANDARD_OBJECTS.map((o) => o.apiName);
const permsFor = (names: string[], perm: ObjectPermission) => Object.fromEntries(names.map((n) => [n, perm]));
const without = (names: string[], drop: string[]) => names.filter((n) => !drop.includes(n));
const ALL_APPS = STANDARD_APPS.map((a) => a.apiName);

/** What every employee does for themselves: claim expenses, log hours, ask for leave. */
const SELF_SERVICE = ['ExpenseClaim', 'Expense', 'Timesheet', 'LeaveRequest'];
const CRM_OBJECTS = [...SHARED_OBJECTS, ...SALES_OBJECTS, ...SERVICE_OBJECTS];
/** Vehicle objects that were part of People before Fleet became an app of its own. */
const FLEET_MOVED = ['Vehicle', 'VehicleLog', 'FleetContract'];

/** Read everything except HR-private records; create and edit `crud`; administer `full`. */
function access(crud: string[], full: string[] = []): Record<string, ObjectPermission> {
  return { ...permsFor(without(objNames, HR_PRIVATE_OBJECTS), READ), ...permsFor([...crud, ...SELF_SERVICE], CRUD), ...permsFor(full, FULL) };
}

/** Salary, bank and ID fields on employees are hidden from everyone but HR and administrators. */
const HIDE_EMPLOYEE_PRIVATE: Record<string, Record<string, FieldPermission>> = {
  Employee: Object.fromEntries(EMPLOYEE_PRIVATE_FIELDS.map((f) => [f, { read: false, edit: false }])),
};

interface StdProfile {
  name: string;
  description: string;
  objectPermissions: Record<string, ObjectPermission>;
  fieldPermissions: Record<string, Record<string, FieldPermission>>;
  systemPermissions: Record<string, boolean>;
  appAccess: string[];
}

function standardProfiles(): StdProfile[] {
  return [
    {
      name: 'Administrator',
      description: 'Full access to everything, including Settings.',
      objectPermissions: permsFor(objNames, FULL),
      fieldPermissions: {},
      systemPermissions: ALL_SYSTEM,
      appAccess: ALL_APPS,
    },
    {
      name: 'Standard User',
      description: 'Works with customer, sales, service, marketing, operations and fleet records; claims expenses, logs time and applies for leave. No Settings access.',
      objectPermissions: access([...CRM_OBJECTS, ...MARKETING_OBJECT_NAMES, ...OPERATIONS_OBJECT_NAMES, ...FLEET_OBJECT_NAMES]),
      fieldPermissions: HIDE_EMPLOYEE_PRIVATE,
      systemPermissions: { exportReports: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'Sales User',
      description: 'Sales: enquiries to invoices and payments. Can view everything else except HR records.',
      objectPermissions: access([...SALES_OBJECTS, ...SHARED_OBJECTS]),
      fieldPermissions: HIDE_EMPLOYEE_PRIVATE,
      systemPermissions: { exportReports: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'Service Agent',
      description: 'Service: tickets, live chat, appointments, AMCs, job cards, visits and projects. Can view everything else except HR records.',
      objectPermissions: access([...SERVICE_OBJECTS, ...SHARED_OBJECTS]),
      fieldPermissions: HIDE_EMPLOYEE_PRIVATE,
      systemPermissions: {},
      appAccess: ALL_APPS,
    },
    {
      name: 'Finance Manager',
      description: 'Finance: invoices, payments, vendor bills, journals, expense approvals, budgets and ESG.',
      objectPermissions: access(['Invoice', 'InvoiceLine', 'Payment', 'Customer', 'Vendor'], FINANCE_OBJECT_NAMES),
      fieldPermissions: HIDE_EMPLOYEE_PRIVATE,
      systemPermissions: { exportReports: true, importData: true, manageAccounting: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'Operations Manager',
      description: 'Operations: purchase, stock, manufacturing, maintenance and quality.',
      objectPermissions: access(['Product', 'SalesOrder', 'SalesOrderLine'], OPERATIONS_OBJECT_NAMES),
      fieldPermissions: HIDE_EMPLOYEE_PRIVATE,
      systemPermissions: { exportReports: true, importData: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'Marketing Manager',
      description: 'Marketing: campaigns, social, email, SMS and WhatsApp broadcasts, journeys and surveys, plus enquiries and contacts.',
      objectPermissions: access(['Enquiry', 'Contact', 'Customer', 'FollowUp', 'Meeting'], MARKETING_OBJECT_NAMES),
      fieldPermissions: HIDE_EMPLOYEE_PRIVATE,
      systemPermissions: { exportReports: true, importData: true, sendBulkEmail: true, manageEmailTemplates: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'HR Manager',
      description: 'People: employees, leave approvals, payroll, recruitment, appraisals and company vehicles, including salary details.',
      objectPermissions: { ...access([], PEOPLE_OBJECT_NAMES), ...permsFor(['Shift', 'Timesheet', 'ExpenseClaim', 'Expense', ...FLEET_MOVED], FULL) },
      fieldPermissions: {},
      systemPermissions: { exportReports: true, importData: true, viewEncryptedData: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'Fleet Manager',
      description: 'Fleet: vehicles, routes, crew, trips, fuel and expenses, services, tyres, workshop job cards and renewals, plus drivers, vendors and customers.',
      objectPermissions: access(['Employee', 'Vendor', 'Customer'], FLEET_OBJECT_NAMES),
      fieldPermissions: HIDE_EMPLOYEE_PRIVATE,
      systemPermissions: { exportReports: true, importData: true },
      appAccess: ALL_APPS,
    },
    {
      name: 'Read Only',
      description: 'Can view every record except HR records, but not change any.',
      objectPermissions: permsFor(without(objNames, HR_PRIVATE_OBJECTS), READ),
      fieldPermissions: HIDE_EMPLOYEE_PRIVATE,
      systemPermissions: {},
      appAccess: ALL_APPS,
    },
  ];
}

/** Access to objects a profile was not set up with (new standard objects, industry packs, custom objects). */
function laterPermission(profileName: string, objectApi: string): ObjectPermission | null {
  const std = standardProfiles().find((p) => p.name === profileName);
  if (std) return std.objectPermissions[objectApi] ?? null;
  // Custom profiles: they can look at new records, except HR-private ones.
  return HR_PRIVATE_OBJECTS.includes(objectApi) ? null : READ;
}

const TOTAL_FIELDS = ['placeOfSupply', 'subtotal', 'totalTax', 'cgst', 'sgst', 'igst', 'shippingCharges', 'freightTaxed', 'freightTax', 'roundOff', 'grandTotal', 'lineCount', 'amountReceived', 'tdsDeducted', 'creditNotes', 'balanceDue', 'paymentStatus'];

/** Default page layout: the key fields in a details section of two columns, a notes section, the system section. */
export function defaultLayout(std: Pick<StdObject, 'apiName' | 'fields' | 'highlights'>, children: { object: string; field: string }[]): LayoutDefinition {
  const obj = { ...std, fields: keyFields(std.apiName, std.fields) };
  const longText = (f: StdField) => f.type === 'longtext' || f.type === 'richtext' || f.type === 'textarea';
  // "Shipping same as Billing" sits at the top of the shipping address.
  const isAddress = (f: StdField) => /^(billing|shipping|mailing|address)(Street|Locality|City|State|Pincode|Country|SameAsBilling)$/.test(f.apiName);
  const isTotal = (f: StdField) => TOTAL_FIELDS.includes(f.apiName);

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
  const notes = obj.fields.filter((f) => longText(f) && !isAddress(f)).map((f) => f.apiName);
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
  if (['Standard User', 'Sales User', 'Service Agent', 'Finance Manager', 'Operations Manager'].includes(profileName)) return CRUD;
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
  await addRelatedLists(db, orgId, childRelationships(missing), new Set(missing.map((o) => o.apiName)));
  return missing.map((o) => o.label);
}

/** Adds related lists for `children` to the default layouts of parents that already existed. */
async function addRelatedLists(db: DB, orgId: string, children: Map<string, { object: string; field: string }[]>, skipParents: Set<string>) {
  for (const [parentApi, list] of children) {
    if (skipParents.has(parentApi)) continue;
    const [parentObj] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, parentApi))).limit(1);
    if (!parentObj) continue;
    const layouts = await db.select().from(pageLayouts).where(and(eq(pageLayouts.objectId, parentObj.id), eq(pageLayouts.isDefault, true)));
    for (const l of layouts) {
      const have = new Set(l.layout.relatedLists.map((r) => `${r.object}.${r.field}`));
      const add = list.filter((c) => !have.has(`${c.object}.${c.field}`)).map((c) => ({ ...c, columns: [] }));
      if (add.length) await db.update(pageLayouts).set({ layout: { ...l.layout, relatedLists: [...l.layout.relatedLists, ...add] } }).where(eq(pageLayouts.id, l.id));
    }
  }
}

/** Tabs the CRM gained with the services features, placed before Products in workspaces that already had the CRM. */
const CRM_TABS = STANDARD_APPS.find((a) => a.apiName === CRM_APP)!.navItems;
const SERVICE_TABS = ['ChatConversation', 'Appointment', 'Project', 'Timesheet'];
const CRM_PAGE_TABS = [['calls', 'FollowUp', ''], ['analysis', 'forecast', ''], ['helpdesk', '', 'Ticket'], ['livechat', '', 'ChatConversation'], ['booking', '', 'Appointment'], ['projects', '', 'Project'], ['timesheets', '', 'Timesheet'], ['planning', 'timesheets', '']] as const;
/** Most tabs an app can have. */
export const MAX_TABS = 32;
/** Tabs added to standard apps after they were first installed: pages, and existing objects that became tabs later (Expense in People). */
const PAGE_TABS = ['fleet', 'statements', 'scan', 'expenses', 'Expense', 'inventory', 'barcode', 'manufacturing', 'shopfloor', 'myspace', 'hr', 'timeoff', 'payroll', 'mailings', 'audience', 'social', 'whatsapp'];

/**
 * Brings an existing workspace up to the standard set of apps: the objects, fields and apps it does
 * not have yet, access for every profile, the new standard profiles, and related lists and tabs on
 * what was already there. Nothing the admin already has is changed or re-added. Safe to repeat.
 * `from` is the metadata version it had. Returns the labels of the apps it added.
 */
export async function installStandardApps(db: DB, orgId: string, from = 0): Promise<string[]> {
  // One install at a time per workspace.
  await db.execute(sql`select pg_advisory_xact_lock(hashtext(${'vinnora-apps:' + orgId}))`);

  const appRows = await db.select().from(apps).where(eq(apps.orgId, orgId));
  const haveApps = new Set(appRows.map((a) => a.apiName));
  const missingApps = STANDARD_APPS.filter((a) => !haveApps.has(a.apiName));

  // The apps' new names ("CRM – Sales & Service"…), unless the admin renamed them.
  for (const a of appRows) {
    const std = STANDARD_APPS.find((x) => x.apiName === a.apiName);
    if (!std) continue;
    const label = a.apiName === CRM_APP && a.label === 'Vinnora CRM' ? std.label : a.label;
    const description = a.description && a.description !== std.description && std.description.endsWith(` ${a.description}`) ? std.description : a.description;
    if (label !== a.label || description !== a.description) {
      await db.update(apps).set({ label, description }).where(eq(apps.id, a.id));
      a.label = label;
      a.description = description;
    }
  }

  const objRows = await db.select({ id: objects.id, api: objects.apiName }).from(objects).where(eq(objects.orgId, orgId));
  const objId = new Map(objRows.map((o) => [o.api, o.id]));
  const missing = STANDARD_OBJECTS.filter((o) => !objId.has(o.apiName));

  // New standard profiles (Finance Manager, HR Manager…), before objects so they get layouts too.
  const profRows = await db.select().from(profiles).where(eq(profiles.orgId, orgId));
  const haveProfiles = new Set(profRows.map((p) => p.name));
  // Objects beyond the standard set (industry packs, custom objects) that new profiles may read.
  const otherApis = objRows.map((o) => o.api).filter((api) => !objNames.includes(api));
  const newProfiles = standardProfiles().filter((p) => !haveProfiles.has(p.name));
  if (newProfiles.length) {
    await db.insert(profiles).values(
      newProfiles.map((p) => ({
        ...p,
        // Objects the workspace has beyond the standard set (industry packs, custom objects): read only.
        objectPermissions: { ...Object.fromEntries(otherApis.map((api) => [api, READ])), ...p.objectPermissions },
        appAccess: [...new Set([...p.appAccess, ...appRows.map((a) => a.apiName)])],
        orgId,
        isSystem: true,
      })),
    );
  }
  const profs = await db.select().from(profiles).where(eq(profiles.orgId, orgId));

  if (missing.length) await installObjects(db, orgId, missing, profs.map((p) => p.id), STANDARD_OBJECTS);

  // Vehicles, their logs and contracts were People objects: they belong to Fleet now, and so do their tabs.
  if (missingApps.some((a) => a.apiName === 'fleet')) {
    await db.update(objects).set({ element: 'trail' }).where(and(eq(objects.orgId, orgId), inArray(objects.apiName, FLEET_MOVED), eq(objects.element, 'horizon')));
    const people = appRows.find((a) => a.apiName === 'people');
    const nav = people?.navItems.filter((k) => !FLEET_MOVED.includes(k));
    if (people && nav && nav.length !== people.navItems.length) {
      await db.update(apps).set({ navItems: nav }).where(eq(apps.id, people.id));
      people.navItems = nav;
    }
  }

  // Fields other apps add to objects the workspace already had (Ticket → Support Team…).
  const newParts = new Set<string>();
  for (const [api, extra] of Object.entries(FIELD_ADDITIONS)) {
    const id = objId.get(api);
    if (!id) continue; // created above with these fields already
    const have = new Set((await db.select({ api: fields.apiName }).from(fields).where(eq(fields.objectId, id))).map((f) => f.api));
    const add = extra.filter((f) => !have.has(f.apiName));
    if (!add.length) continue;
    for (const f of add) newParts.add(`${api}.${f.apiName}`);
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${fields.sortOrder}), 0)` }).from(fields).where(eq(fields.objectId, id));
    await db.insert(fields).values(
      add.map((f, i) => ({
        orgId,
        objectId: id,
        apiName: f.apiName,
        label: f.label,
        type: f.type,
        required: Boolean(f.required),
        unique: Boolean(f.unique),
        isLocked: Boolean(f.locked),
        settings: f.settings || {},
        helpText: f.helpText || null,
        sortOrder: Number(max) + i + 1,
      })),
    );
    // On the layout, when they are key fields: at the end of the first section, or of the totals.
    const key = new Set(keyFields(api, add).map((f) => f.apiName));
    for (const l of await db.select().from(pageLayouts).where(and(eq(pageLayouts.objectId, id), eq(pageLayouts.isDefault, true)))) {
      if (!l.layout.sections[0]?.fields.length) continue;
      const placed = new Set(l.layout.sections.flatMap((sec) => sec.fields.flat()));
      const names = add.map((f) => f.apiName).filter((n) => key.has(n) && !placed.has(n));
      if (!names.length) continue;
      const totals = l.layout.sections.findIndex((sec) => sec.id === 'totals' && sec.fields.length);
      const home = (n: string) => (totals > 0 && TOTAL_FIELDS.includes(n) ? totals : 0);
      const sections = l.layout.sections.map((sec, at) => {
        const here = names.filter((n) => home(n) === at);
        return here.length ? { ...sec, fields: sec.fields.map((c, i) => (i === sec.fields.length - 1 ? [...c, ...here] : c)) } : sec;
      });
      await db.update(pageLayouts).set({ layout: { ...l.layout, sections } }).where(eq(pageLayouts.id, l.id));
    }
  }

  // Related lists for the new objects (and new Link fields) on parents that were already there.
  const newLinks: StdObject[] = [
    ...missing,
    ...Object.entries(FIELD_ADDITIONS)
      .filter(([api]) => objId.has(api))
      .map(([api, extra]) => ({ ...STANDARD_OBJECTS.find((o) => o.apiName === api)!, fields: extra })),
  ];
  await addRelatedLists(db, orgId, childRelationships(newLinks), new Set(missing.map((o) => o.apiName)));

  // Access to the new objects for profiles that were already there; HR-private employee fields hidden.
  for (const p of profRows) {
    const op = { ...p.objectPermissions };
    for (const o of missing) {
      if (op[o.apiName]) continue;
      const perm = laterPermission(p.name, o.apiName);
      if (perm) op[o.apiName] = perm;
    }
    const fp = { ...p.fieldPermissions };
    const isAdminLike = p.name === 'Administrator' || p.name === 'HR Manager' || p.systemPermissions?.modifyAllData;
    if (!isAdminLike && !fp.Employee) fp.Employee = HIDE_EMPLOYEE_PRIVATE.Employee;
    const access = p.appAccess.includes(CRM_APP) || p.name === 'Administrator' ? [...new Set([...p.appAccess, ...missingApps.map((a) => a.apiName)])] : p.appAccess;
    const sys = { ...p.systemPermissions };
    if ((p.name === 'Administrator' || p.name === 'Finance Manager') && sys.manageAccounting === undefined) sys.manageAccounting = true;
    await db.update(profiles).set({ objectPermissions: op, fieldPermissions: fp, systemPermissions: sys, appAccess: access }).where(eq(profiles.id, p.id));
  }

  // Standard formulas that changed, where the workspace still has the old expression.
  for (const u of FORMULA_UPDATES) {
    const id = objId.get(u.object);
    if (!id) continue;
    const [f] = await db.select().from(fields).where(and(eq(fields.objectId, id), eq(fields.apiName, u.field)));
    if (f && f.type === 'formula' && f.settings.formula === u.from) {
      await db.update(fields).set({ settings: { ...f.settings, formula: u.to } }).where(eq(fields.id, f.id));
    }
  }

  for (const [object, field] of UNIT_COST_FIELDS) {
    const id = objId.get(object);
    if (!id) continue;
    const [f] = await db.select().from(fields).where(and(eq(fields.objectId, id), eq(fields.apiName, field)));
    if (f && f.type === 'currency' && (f.settings.scale ?? 2) === 2) await db.update(fields).set({ settings: { ...f.settings, scale: UNIT_COST_DECIMALS } }).where(eq(fields.id, f.id));
  }

  // Roll-ups that now leave some records out, unless the admin set filters of their own.
  for (const u of ROLLUP_FILTER_UPDATES) {
    const id = objId.get(u.object);
    if (!id) continue;
    const [f] = await db.select().from(fields).where(and(eq(fields.objectId, id), eq(fields.apiName, u.field)));
    const r = f?.settings.rollup;
    if (f && f.type === 'rollup' && r && !r.filters?.length) await db.update(fields).set({ settings: { ...f.settings, rollup: { ...r, filters: u.filters } } }).where(eq(fields.id, f.id));
  }

  // Quotation totals that still count optional extras: they leave them out now (unless the admin added filters).
  const qid = objId.get('Quotation');
  if (qid) {
    for (const f of await db.select().from(fields).where(eq(fields.objectId, qid))) {
      const r = f.settings.rollup;
      if (f.type === 'rollup' && r && QUOTATION_ROLLUP_FILTERS.includes(f.apiName) && !r.filters?.length) {
        await db.update(fields).set({ settings: { ...f.settings, rollup: { ...r, filters: [NOT_OPTIONAL] } } }).where(eq(fields.id, f.id));
      }
    }
  }

  // GST rates: the ones in force first, then the old ones marked as old; rates the admin added stay.
  for (const f of await db.select({ id: fields.id, settings: fields.settings }).from(fields).innerJoin(objects, eq(objects.id, fields.objectId)).where(and(eq(objects.orgId, orgId), eq(fields.apiName, 'gstRate'), eq(fields.type, 'picklist')))) {
    const have = f.settings.values ?? [];
    const std = GST_RATE_CHOICES.filter((c) => have.some((x) => x.value === c.value) || c.value === '40').map(({ value, label }) => {
      const own = have.find((x) => x.value === value);
      return { ...own, value, label: own?.label && own.label !== value ? own.label : (label ?? value) };
    });
    const extra = have.filter((x) => !GST_RATE_CHOICES.some((c) => c.value === x.value));
    await db.update(fields).set({ settings: { ...f.settings, values: [...std, ...extra] } }).where(eq(fields.id, f.id));
  }

  // Dropdown values added to standard fields.
  for (const u of PICKLIST_ADDITIONS) {
    const id = objId.get(u.object);
    if (!id) continue;
    const [f] = await db.select().from(fields).where(and(eq(fields.objectId, id), eq(fields.apiName, u.field)));
    const have = f?.settings.values ?? [];
    const add = u.values.filter((v) => !have.some((x) => x.value === v));
    if (f && f.type === 'picklist' && add.length) {
      await db.update(fields).set({ settings: { ...f.settings, values: [...have, ...add.map((v) => ({ value: v, label: v }))] } }).where(eq(fields.id, f.id));
    }
  }

  // Dropdown values that are no longer standard (and with them, their steps on the record's path).
  for (const u of FLEET_PICKLIST_REMOVALS) {
    const id = objId.get(u.object);
    if (!id) continue;
    const [f] = await db.select().from(fields).where(and(eq(fields.objectId, id), eq(fields.apiName, u.field)));
    const have = f?.settings.values ?? [];
    if (f && f.type === 'picklist' && have.some((x) => u.values.includes(x.value))) {
      await db.update(fields).set({ settings: { ...f.settings, values: have.filter((x) => !u.values.includes(x.value)) } }).where(eq(fields.id, f.id));
    }
  }

  // Standard fields that are no longer required.
  for (const u of SERVICE_OPTIONAL_FIELDS) {
    const id = objId.get(u.object);
    if (id) await db.update(fields).set({ required: false }).where(and(eq(fields.objectId, id), eq(fields.apiName, u.field), eq(fields.required, true)));
  }

  // Tabs for the new objects (and new pages) in the standard apps the workspace already had.
  // Workspaces at version 20 or later have had the offered pages: one that is gone was taken away.
  const missingApis = new Set(missing.map((o) => o.apiName));
  const lateTabs = new Set<string>(from < 20 ? [...PAGE_TABS, ...SERVICE_TABS, ...CRM_PAGE_TABS.map(([k]) => k)] : []);
  for (const a of appRows) {
    const std = STANDARD_APPS.find((x) => x.apiName === a.apiName);
    if (!std || a.apiName === CRM_APP) continue; // the CRM's tabs are placed below
    const add = std.navItems.filter((k) => !a.navItems.includes(k) && (missingApis.has(k) || lateTabs.has(k)));
    if (!add.length) continue;
    const nav = [...a.navItems];
    for (const k of add) {
      if (nav.length >= MAX_TABS) break;
      // After the tab that comes before it in the standard app, else before Reports.
      const before = std.navItems.slice(0, std.navItems.indexOf(k)).reverse().find((x) => nav.includes(x));
      const at = before ? nav.indexOf(before) + 1 : nav.includes('reports') ? nav.indexOf('reports') : nav.length;
      nav.splice(at, 0, k);
    }
    await db.update(apps).set({ navItems: nav }).where(eq(apps.id, a.id));
  }

  // The new apps, after the ones the workspace already has.
  const nextOrder = Math.max(-1, ...appRows.map((a) => a.sortOrder)) + 1;
  if (missingApps.length) await db.insert(apps).values(
    missingApps.map((a, i) => ({ orgId, apiName: a.apiName, label: a.label, description: a.description, element: a.element, navItems: a.navItems, isStandard: true, sortOrder: nextOrder + i })),
  );

  // The CRM's new service tabs.
  const crm = appRows.find((a) => a.apiName === CRM_APP);
  if (crm) {
    const add = SERVICE_TABS.filter((k) => CRM_TABS.includes(k) && (missingApis.has(k) || lateTabs.has(k)) && !crm.navItems.includes(k));
    if (add.length && crm.navItems.length + add.length <= MAX_TABS) {
      const at = crm.navItems.indexOf('Product');
      const pos = at >= 0 ? at : crm.navItems.filter((k) => k !== 'forecast' && k !== 'reports').length;
      await db.update(apps).set({ navItems: [...crm.navItems.slice(0, pos), ...add, ...crm.navItems.slice(pos)] }).where(eq(apps.id, crm.id));
      crm.navItems = [...crm.navItems.slice(0, pos), ...add, ...crm.navItems.slice(pos)];
    }
    // The sales pages: the call queue before the forecast, analysis after it.
    const nav = [...crm.navItems];
    // The service pages, each before the tab of its records.
    for (const [k, after, before] of CRM_PAGE_TABS) {
      if (!CRM_TABS.includes(k) || !lateTabs.has(k) || nav.includes(k) || nav.length >= MAX_TABS) continue;
      const at = before && nav.includes(before) ? nav.indexOf(before) : after && nav.includes(after) ? nav.indexOf(after) + 1 : nav.includes('reports') ? nav.indexOf('reports') : nav.length;
      nav.splice(at, 0, k);
    }
    if (nav.length !== crm.navItems.length) await db.update(apps).set({ navItems: nav }).where(eq(apps.id, crm.id));
  }

  // People's names as First + Last, and the "same as" copy boxes (version 16).
  await upgradeNamesAndCopies(db, orgId);

  // The route map on route pages whose widgets were arranged before it existed: on the side, above
  // Activity (version 17). Layouts still on the default widgets get it from defaultWidgets.
  const routeId = objId.get('FleetRoute');
  if (routeId) {
    for (const l of await db.select().from(pageLayouts).where(eq(pageLayouts.objectId, routeId))) {
      const w = l.layout.widgets;
      if (!w || w.some((x) => x.type === 'routeMap')) continue;
      const at = w.findIndex((x) => x.type === 'activity' && x.column === 'side');
      const map = { id: 'w-route', type: 'routeMap' as const, column: 'side' as const };
      const widgets = at >= 0 ? [...w.slice(0, at), map, ...w.slice(at)] : [...w, map];
      await db.update(pageLayouts).set({ layout: { ...l.layout, widgets } }).where(eq(pageLayouts.id, l.id));
    }
  }

  // Pages with the key fields and apps with the main tabs (version 21), once: later choices are the admin's.
  if (from < 21) await simplifyWorkspace(db, orgId, (o) => defaultLayout(o, []), new Set([...newParts, ...missingApis, ...lateTabs]));
  return missingApps.map((a) => a.label);
}
