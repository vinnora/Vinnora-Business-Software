import { and, eq, sql } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { objectInApp, pageInApp, APP_PAGES, isStdApp, type StdAppName } from '@/lib/app-scope';
import { apps, auditEvents, fields, objects, orgs, pageLayouts, type LayoutDefinition } from '@/lib/db/schema';
import { KEY_FIELDS } from '@/lib/metadata/key-fields';
import { defaultLayout } from '@/lib/metadata/seed';
import { STANDARD_APPS, STANDARD_OBJECTS } from '@/lib/metadata/standard-objects';
import { ensureStandardApps } from '@/lib/metadata/upgrade';
import type { CU } from '@/lib/finance/system';
import { save, values, workspace } from './helpers';

const signedIn = vi.hoisted(() => ({ cu: null as unknown }));
vi.mock('@/lib/auth/current', async (original) => ({ ...(await original<object>()), requireUser: async () => signedIn.cu, getCurrentUser: async () => signedIn.cu }));

const OLD_NAV: Record<string, string> = {
  crm: 'home Enquiry Customer Contact Deal Quotation SalesOrder Invoice Payment helpdesk Ticket livechat ChatConversation booking Appointment ServiceContract JobCard Visit projects Project timesheets planning Timesheet Product FollowUp calls forecast analysis',
  finance: 'home Invoice CreditNote Subscription Payment OnlinePayment VendorBill scan VendorPayment PaymentBatch BankStatement JournalEntry LedgerAccount statements Asset DeferralSchedule AnalyticAccount Budget ExpenseClaim Customer Vendor SignRequest EsgRecord Company',
  operations: 'home inventory barcode manufacturing shopfloor Product StockMove Warehouse StorageLocation StockLot PurchaseOrder PurchaseTender Vendor ReorderRule ReturnOrder PickBatch StockCount RentalOrder BillOfMaterials WorkOrder WorkCenter Routing RepairOrder UnbuildOrder Equipment MaintenanceRequest EngineeringChange QualityCheck QualityAlert SalesOrder',
  marketing: 'home mailings audience social whatsapp Campaign SocialPost EmailCampaign SmsCampaign WhatsappCampaign MarketingJourney Survey SurveyResponse MailingList MarketingLink Enquiry Contact',
  people: 'home myspace hr timeoff payroll Employee Department EmployeeContract LeaveRequest LeaveAllocation Attendance PayrollRun Payslip PayslipInput TaxDeclaration SalaryStructure JobOpening Applicant Appraisal AppraisalGoal ActivityPlan Course Timesheet Shift ExpenseClaim Expense expenses',
  fleet: 'home fleet Vehicle FleetTrip VehicleLog ServiceSchedule VehicleTyre WorkshopJob FleetRoute VehicleCrew Employee Vendor FleetContract',
};
const placed = (l: LayoutDefinition) => l.sections.flatMap((s) => s.fields.flat());
/** The page as it was before: every field. */
const fullLayout = (api: string) => defaultLayout({ ...STANDARD_OBJECTS.find((o) => o.apiName === api)!, apiName: 'Everything' }, []);

describe('key fields and main tabs', () => {
  it('names fields and tabs that exist', () => {
    const wrong: string[] = [];
    for (const [api, keys] of Object.entries(KEY_FIELDS)) {
      const o = STANDARD_OBJECTS.find((x) => x.apiName === api);
      for (const k of keys) if (!o?.fields.some((f) => f.apiName === k)) wrong.push(`${api}.${k}`);
      if (new Set(keys).size !== keys.length) wrong.push(`${api} repeats`);
    }
    for (const a of STANDARD_APPS) for (const k of a.navItems) if (k !== 'home' && !APP_PAGES[a.apiName as StdAppName].includes(k) && !STANDARD_OBJECTS.some((o) => o.apiName === k)) wrong.push(`${a.apiName}:${k}`);
    expect(wrong).toEqual([]);
  });

  it('keeps every required field on the page', () => {
    const missing = STANDARD_OBJECTS.flatMap((o) => o.fields.filter((f) => f.required && !placed(defaultLayout(o, [])).includes(f.apiName)).map((f) => `${o.apiName}.${f.apiName}`));
    expect(missing).toEqual([]);
  });

  it('still opens every object and page that is no longer a tab', () => {
    const all = STANDARD_APPS.map((a) => a.apiName);
    const lost: string[] = [];
    for (const a of STANDARD_APPS.filter((x) => isStdApp(x.apiName))) {
      for (const k of OLD_NAV[a.apiName].split(' ')) {
        const o = STANDARD_OBJECTS.find((x) => x.apiName === k);
        if (!(o ? objectInApp(a, o, all) : pageInApp(a, k, all))) lost.push(`${a.apiName}:${k}`);
      }
    }
    expect(lost).toEqual([]);
  });
});

describe('workspaces made before', () => {
  let orgId: string;
  let db: Awaited<ReturnType<typeof workspace>>['db'];
  const layoutOf = async (api: string) => (await db.select({ id: pageLayouts.id, layout: pageLayouts.layout }).from(pageLayouts).innerJoin(objects, eq(objects.id, pageLayouts.objectId)).where(and(eq(objects.orgId, orgId), eq(objects.apiName, api))))[0];
  const setLayout = async (api: string, layout: LayoutDefinition) => db.update(pageLayouts).set({ layout }).where(eq(pageLayouts.id, (await layoutOf(api)).id));
  const nav = async (app: string) => (await db.select().from(apps).where(and(eq(apps.orgId, orgId), eq(apps.apiName, app))))[0].navItems;
  const upgrade = async (version: number) => {
    await db.update(orgs).set({ settings: { metadataVersion: version } as never }).where(eq(orgs.id, orgId));
    (globalThis as unknown as { __vinnoraAppsChecked: Map<string, unknown> }).__vinnoraAppsChecked.delete(orgId);
    await ensureStandardApps(orgId);
  };

  beforeAll(async () => {
    const w = await workspace();
    ({ orgId, db } = w);
    for (const o of STANDARD_OBJECTS) await setLayout(o.apiName, { ...(await layoutOf(o.apiName)).layout, sections: fullLayout(o.apiName).sections });
    for (const [app, items] of Object.entries(OLD_NAV)) await db.update(apps).set({ navItems: items.split(' ') }).where(and(eq(apps.orgId, orgId), eq(apps.apiName, app)));
    // Custom field on Employee, in the page.
    const emp = (await db.select().from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, 'Employee'))))[0];
    await db.insert(fields).values({ orgId, objectId: emp.id, apiName: 'cf_locker', label: 'Locker', type: 'text', isCustom: true, sortOrder: 999 } as never);
    const e = (await layoutOf('Employee')).layout;
    e.sections[0].fields[0].push('cf_locker');
    await setLayout('Employee', e);
    // Vendor: the administrator took a field away. Customer: moved into a section of their own.
    const v = (await layoutOf('Vendor')).layout;
    await setLayout('Vendor', { ...v, sections: v.sections.map((s) => ({ ...s, fields: s.fields.map((c) => c.filter((f) => f !== 'rating')) })) });
    const c = (await layoutOf('Customer')).layout;
    await setLayout('Customer', { ...c, sections: [{ id: 'mine', label: 'Mine', columns: 1, fields: [['gstin', ...placed({ ...c, sections: c.sections }).filter((f) => f !== 'gstin')]] }] });
    await db.insert(auditEvents).values({ orgId, category: 'settings', action: 'layout.saved', summary: 'x', href: '/setup/objects/Customer/layouts', actorName: 'Admin' });
    // Fleet: a tab taken away. Finance: a custom object's tab.
    await db.update(apps).set({ navItems: OLD_NAV.fleet.split(' ').filter((k) => k !== 'VehicleTyre') }).where(and(eq(apps.orgId, orgId), eq(apps.apiName, 'fleet')));
    await db.update(apps).set({ navItems: [...OLD_NAV.finance.split(' '), 'co_Locker'] }).where(and(eq(apps.orgId, orgId), eq(apps.apiName, 'finance')));
    await upgrade(20);
  });

  it('get the short pages, with their own fields', async () => {
    const e = (await layoutOf('Employee')).layout;
    expect(placed(e)).toContain('cf_locker');
    expect(placed(e).length).toBeLessThan(placed(fullLayout('Employee')).length);
    const inv = (await layoutOf('Invoice')).layout;
    expect(placed(inv).sort()).toEqual(placed(defaultLayout(STANDARD_OBJECTS.find((o) => o.apiName === 'Invoice')!, [])).sort());
    expect(inv.relatedLists.length).toBeGreaterThan(0);
  });
  it('keep what the administrator chose', async () => {
    expect(placed((await layoutOf('Vendor')).layout).length).toBe(placed(fullLayout('Vendor')).length - 1);
    const c = (await layoutOf('Customer')).layout;
    expect(c.sections.map((s) => s.label)).toEqual(['Mine']);
    expect(c.sections[0].fields[0][0]).toBe('gstin');
    expect(c.sections[0].fields[0].length).toBeLessThan(placed(fullLayout('Customer')).length);
    expect(await nav('fleet')).toContain('FleetContract');
    expect(await nav('fleet')).not.toContain('VehicleTyre');
  });
  it('get the main tabs, with their own', async () => {
    for (const a of ['crm', 'operations', 'marketing', 'people']) expect(await nav(a)).toEqual(STANDARD_APPS.find((x) => x.apiName === a)!.navItems);
    expect(await nav('finance')).toEqual([...STANDARD_APPS.find((x) => x.apiName === 'finance')!.navItems, 'co_Locker']);
  });
  it('happen once: what is put back or taken away later stays', async () => {
    await db.update(apps).set({ navItems: ['home', 'Employee'] }).where(and(eq(apps.orgId, orgId), eq(apps.apiName, 'people')));
    await upgrade(20.5 as number);
    expect(await nav('people')).toEqual(['home', 'Employee']);
  });
  it('from much older versions are shortened too', async () => {
    await db.execute(sql`delete from fields where org_id = ${orgId} and api_name = 'helpdeskTeam'`);
    await setLayout('Ticket', { ...(await layoutOf('Ticket')).layout, sections: fullLayout('Ticket').sections.map((s) => ({ ...s, fields: s.fields.map((c) => c.filter((f) => f !== 'team')) })) });
    await db.execute(sql`delete from fields where org_id = ${orgId} and api_name = 'team' and object_id in (select id from objects where org_id = ${orgId} and api_name = 'Ticket')`);
    await db.update(apps).set({ navItems: OLD_NAV.crm.split(' ').filter((k) => !['helpdesk', 'calls', 'planning'].includes(k)) }).where(and(eq(apps.orgId, orgId), eq(apps.apiName, 'crm')));
    await upgrade(12);
    const t = placed((await layoutOf('Ticket')).layout);
    expect(t).toContain('team');
    expect(t.length).toBeLessThan(placed(fullLayout('Ticket')).length);
    expect(await nav('crm')).toEqual(STANDARD_APPS[0].navItems);
  });
});

describe('creating a record from a Link field', () => {
  let w: Awaited<ReturnType<typeof workspace>>;
  let qc: typeof import('@/lib/data/quick-create-actions');
  const form = (object: string, v: Record<string, string>) => {
    const fd = new FormData();
    fd.set('object', object);
    for (const [k, x] of Object.entries(v)) fd.set(k.includes(':') || k === 'allowDuplicates' ? k : `f:${k}`, x);
    return fd;
  };
  beforeAll(async () => {
    w = await workspace();
    signedIn.cu = w.admin;
    (w.admin.org.subscription as { apps: string[] }).apps = STANDARD_APPS.map((a) => a.apiName);
    qc = await import('@/lib/data/quick-create-actions');
  });

  it('asks for the required fields, with the typed name filled in', async () => {
    const f = await qc.quickCreateForm('Employee', 'Ravi Kumar');
    if ('error' in f) throw new Error(f.error);
    expect(f.label).toBe('Employee');
    expect(f.values).toMatchObject({ firstName: 'Ravi', lastName: 'Kumar' });
    const required = STANDARD_OBJECTS.find((o) => o.apiName === 'Employee')!.fields.filter((x) => x.required).map((x) => x.apiName);
    expect(f.fields.map((x) => x.apiName)).toEqual(expect.arrayContaining(required));
  });
  it('can open for every object a Link field points to', async () => {
    const targets = new Set(STANDARD_OBJECTS.flatMap((o) => o.fields).map((f) => f.settings?.referenceTo).filter((t): t is string => Boolean(t) && t !== 'User'));
    const bad: string[] = [];
    for (const t of targets) {
      const f = await qc.quickCreateForm(t);
      if ('error' in f || !f.fields.length) bad.push(t);
    }
    expect(bad).toEqual([]);
  });
  it('saves it, and the link takes it', async () => {
    const f = await qc.quickCreateForm('Employee', 'Ravi Kumar');
    if ('error' in f) throw new Error(f.error);
    const fill: Record<string, string> = {};
    for (const x of f.fields) fill[x.apiName] = String(f.values[x.apiName] ?? (x.type === 'picklist' ? x.settings.values?.[0]?.value : x.type === 'date' ? '2026-04-01' : x.type === 'text' ? 'A1' : ''));
    const r = await qc.quickCreate(form('Employee', fill));
    expect(r).toMatchObject({ name: 'Ravi Kumar' });
    const vehicle = await save(w.admin, 'Vehicle', null, { name: 'TN 01 AB 1234' });
    const crewFields = STANDARD_OBJECTS.find((o) => o.apiName === 'VehicleCrew')!.fields;
    const link = crewFields.find((x) => x.settings?.referenceTo === 'Employee')!.apiName;
    const crew = await save(w.admin, 'VehicleCrew', null, { vehicle, [link]: r.id, role: 'Driver', fromDate: '2026-04-01' });
    expect((await values(w.admin, 'VehicleCrew', crew))[link]).toBe(r.id);
  });
  it('tells what is missing, and offers the record that is already there', async () => {
    const r = await qc.quickCreate(form('Customer', { name: '' }));
    expect(r.id).toBeUndefined();
    expect((r as { fieldErrors?: Record<string, string> }).fieldErrors).toHaveProperty('name');
  });
  it('is refused without the right to create', async () => {
    signedIn.cu = (await w.person('Read Only').catch(() => null)) as CU | null;
    if (!signedIn.cu) signedIn.cu = { ...w.admin, isAdmin: false };
    const cu = signedIn.cu as CU;
    const { canCreateFromLookup } = await import('@/lib/data/quick-create');
    const { describeObject } = await import('@/lib/metadata/describe');
    const allowed = await canCreateFromLookup(cu, (await describeObject(w.orgId, 'Employee'))!);
    const r = await qc.quickCreate(form('Employee', { firstName: 'X', lastName: 'Y' }));
    expect(allowed).toBe(false);
    expect(r).toEqual({ error: 'You can’t create this record' });
    signedIn.cu = w.admin;
  });
});
