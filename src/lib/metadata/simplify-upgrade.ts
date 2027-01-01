/**
 * Metadata version 21, for workspaces that already existed: pages show each object's key fields, and
 * apps their main tabs. A page from which the administrator took standard fields away, or an app from
 * which they took tabs away, is their choice and stays as it is; a new order of either is kept. Nothing is
 * deleted: fields keep their values, and both can be put back in Settings. Server-only.
 */
import { and, eq } from 'drizzle-orm';
import type { DB } from '@/lib/db';
import { apps, auditEvents, fields, objects, pageLayouts, type LayoutDefinition } from '@/lib/db/schema';
import { FIRST_NAME, LAST_NAME, SALUTATION } from './field-rules';
import { KEY_FIELDS, keyFields } from './key-fields';
import { STANDARD_APPS, STANDARD_OBJECTS } from './standard-objects';

/** The tabs of the standard apps up to version 20. */
const FULL_NAV: Record<string, string> = {
  crm: 'home Enquiry Customer Contact Deal Quotation SalesOrder Invoice Payment helpdesk Ticket livechat ChatConversation booking Appointment ServiceContract JobCard Visit projects Project timesheets planning Timesheet Product FollowUp calls forecast analysis',
  finance: 'home Invoice CreditNote Subscription Payment OnlinePayment VendorBill scan VendorPayment PaymentBatch BankStatement JournalEntry LedgerAccount statements Asset DeferralSchedule AnalyticAccount Budget ExpenseClaim Customer Vendor SignRequest EsgRecord Company',
  operations: 'home inventory barcode manufacturing shopfloor Product StockMove Warehouse StorageLocation StockLot PurchaseOrder PurchaseTender Vendor ReorderRule ReturnOrder PickBatch StockCount RentalOrder BillOfMaterials WorkOrder WorkCenter Routing RepairOrder UnbuildOrder Equipment MaintenanceRequest EngineeringChange QualityCheck QualityAlert SalesOrder',
  marketing: 'home mailings audience social whatsapp Campaign SocialPost EmailCampaign SmsCampaign WhatsappCampaign MarketingJourney Survey SurveyResponse MailingList MarketingLink Enquiry Contact',
  people: 'home myspace hr timeoff payroll Employee Department EmployeeContract LeaveRequest LeaveAllocation Attendance PayrollRun Payslip PayslipInput TaxDeclaration SalaryStructure JobOpening Applicant Appraisal AppraisalGoal ActivityPlan Course Timesheet Shift ExpenseClaim Expense expenses',
  fleet: 'home fleet Vehicle FleetTrip VehicleLog ServiceSchedule VehicleTyre WorkshopJob FleetRoute VehicleCrew Employee Vendor FleetContract',
};
/** Tabs that earlier versions did not add to every workspace. */
const MAYBE = new Set(['InstalledProduct']);
/** Worked out, or shown on the page whatever its layout says. */
const ALWAYS = new Set(['name', FIRST_NAME, LAST_NAME, SALUTATION]);

/** The tabs of an app reduced to the main ones, or null when the administrator chose them. `fresh`: tabs it never had. */
export function mainTabs(app: string, nav: string[], fresh: Set<string> = new Set()): string[] | null {
  const std = STANDARD_APPS.find((a) => a.apiName === app);
  const all = FULL_NAV[app]?.split(' ');
  if (!std || !all || all.some((k) => !nav.includes(k) && !fresh.has(k))) return null;
  const full = all.filter((k) => nav.includes(k));
  // Tabs of custom objects and industry packs stay where they are: before or after the standard ones.
  const own = (k: string) => !all.includes(k) && !MAYBE.has(k) && k !== 'reports';
  const firstStd = nav.findIndex((k) => k !== 'home' && !own(k));
  const inOrder = full.every((k, i) => !i || nav.indexOf(full[i - 1]) < nav.indexOf(k));
  const main = inOrder ? std.navItems.filter((k) => k !== 'home') : [...nav.filter((k) => k !== 'home' && std.navItems.includes(k)), ...std.navItems.filter((k) => !nav.includes(k))];
  return [...new Set(['home', ...nav.slice(0, firstStd).filter(own), ...main, ...nav.slice(firstStd).filter(own)])];
}

/** The layout reduced to the key fields and the workspace's own, or null when the administrator chose the fields. */
export function mainLayout(layout: LayoutDefinition, standard: LayoutDefinition, keys: Set<string>, std: Set<string>, arranged: boolean): LayoutDefinition | null {
  const placed = new Set(layout.sections.flatMap((s) => s.fields.flat()));
  for (const f of std) if (!placed.has(f) && !ALWAYS.has(f)) return null;
  const stays = (f: string) => keys.has(f) || !std.has(f) || Boolean(layout.required?.includes(f));
  const known = new Set(['details', 'totals', 'addr-billing', 'addr-shipping', 'addr-mailing', 'addr-address', 'notes', 'system']);
  // Arranged by hand: what stays keeps its place.
  if (arranged || layout.sections.some((s) => !known.has(s.id))) return { ...layout, sections: layout.sections.map((s) => ({ ...s, fields: s.fields.map((c) => c.filter(stays)) })).filter((s) => s.fields.some((c) => c.length)) };
  const sections = structuredClone(standard.sections);
  const have = new Set(sections.flatMap((s) => s.fields.flat()));
  for (const s of layout.sections) {
    for (const f of s.fields.flat()) {
      if (have.has(f) || !stays(f)) continue;
      have.add(f);
      const to = (sections.find((x) => x.id === s.id) ?? sections[0]).fields;
      to.reduce((a, b) => (b.length < a.length ? b : a)).push(f);
    }
  }
  return { ...layout, sections };
}

/** `fresh`: what this upgrade just brought ("Object.field", tabs), so its absence says nothing. */
export async function simplifyWorkspace(db: DB, orgId: string, defaultLayout: (o: (typeof STANDARD_OBJECTS)[number]) => LayoutDefinition, fresh: Set<string>) {
  const saved = await db.select({ action: auditEvents.action, href: auditEvents.href, details: auditEvents.details }).from(auditEvents).where(and(eq(auditEvents.orgId, orgId), eq(auditEvents.category, 'settings')));
  const arranged = new Set(saved.filter((e) => e.action === 'layout.saved').map((e) => e.href?.split('/')[3]));

  for (const a of await db.select().from(apps).where(and(eq(apps.orgId, orgId), eq(apps.isStandard, true)))) {
    const nav = mainTabs(a.apiName, a.navItems, fresh);
    if (nav) await db.update(apps).set({ navItems: nav }).where(eq(apps.id, a.id));
  }

  const rows = await db
    .select({ api: objects.apiName, objectId: objects.id, id: pageLayouts.id, layout: pageLayouts.layout })
    .from(pageLayouts)
    .innerJoin(objects, eq(objects.id, pageLayouts.objectId))
    .where(and(eq(pageLayouts.orgId, orgId), eq(pageLayouts.isDefault, true)));
  const custom = await db.select({ objectId: fields.objectId, api: fields.apiName, required: fields.required }).from(fields).where(eq(fields.orgId, orgId));
  for (const r of rows) {
    const o = STANDARD_OBJECTS.find((x) => x.apiName === r.api);
    if (!o || !KEY_FIELDS[r.api]) continue;
    const mine = custom.filter((f) => f.objectId === r.objectId);
    const keys = new Set([...keyFields(r.api, o.fields).map((f) => f.apiName), ...mine.filter((f) => f.required).map((f) => f.api), 'name', 'ownerId']);
    const std = new Set(o.fields.map((f) => f.apiName).filter((f) => mine.some((m) => m.api === f)));
    const shown = new Set([...std].filter((f) => !fresh.has(`${r.api}.${f}`) || keys.has(f)));
    const layout = mainLayout(r.layout, defaultLayout(o), keys, shown, arranged.has(r.api));
    if (layout) await db.update(pageLayouts).set({ layout }).where(eq(pageLayouts.id, r.id));
  }
}
