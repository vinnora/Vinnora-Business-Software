/**
 * Sample data for trying the CRM: a small, connected set of Indian businesses with enquiries, deals,
 * quotations, orders, invoices, payments, follow-ups and service work, dated around today so the
 * Home page, "due today" and "overdue" lists have something in them.
 *
 * Records are saved through the record service (so GST totals, rollups and validation all apply) but
 * quietly: no automations, emails, WhatsApp messages or webhooks. Their ids are kept in the org's
 * settings so "Remove sample data" deletes exactly these records and nothing else. Server-only.
 */
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { orgs, recordComments, recordFiles, recordHistory, records } from '@/lib/db/schema';
import { RecordError, saveRecord } from '@/lib/data/records';
import { dateFromToday, STATES } from '@/lib/india';
import { describeObject, type FieldDef, type ObjectDef } from '@/lib/metadata/describe';
import { listObjects } from '@/lib/metadata/queries';
import { isComputed } from '@/lib/metadata/field-types';
import { isLostStage, isWonStage } from './pipeline';
import { FLEET_SAMPLE_OBJECTS, loadFleetSample } from '@/lib/fleet/sample-data';
import { asEngine } from '@/lib/inventory/stock';

type CU = NonNullable<CurrentUser>;
type Values = Record<string, unknown>;

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** A GSTIN with a correct check digit: state code + PAN + entity number + Z + check. */
export function makeGstin(stateCode: string, pan: string, entity = '1') {
  const body = `${stateCode}${pan}${entity}Z`;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const val = GSTIN_CHARS.indexOf(body[i]) * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(val / 36) + (val % 36);
  }
  return body + GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

const activeValues = (f: FieldDef) => (f.settings.values ?? []).filter((v) => v.isActive !== false).map((v) => v.value);
const stateCode = (name: string) => STATES.find((s) => s.name === name)?.code ?? '';
/** Obviously made-up mobile numbers (90000 000xx), so no real person gets a call or WhatsApp. */
const mobile = (n: number) => `90000${String(10000 + n).slice(1)}`;
const pad = (n: number) => String(n).padStart(2, '0');

class Loader {
  ids: string[] = [];
  failures: string[] = [];
  private defs = new Map<string, ObjectDef | null>();

  constructor(private cu: CU) {}

  async def(api: string) {
    if (!this.defs.has(api)) this.defs.set(api, await describeObject(this.cu.org.id, api));
    return this.defs.get(api) ?? null;
  }

  /**
   * Create one record. Fields the workspace doesn't have are dropped, and dropdown values it has
   * switched off fall back to the field's default, so the set still loads after customisation.
   */
  async make(api: string, values: Values): Promise<string | null> {
    const obj = await this.def(api);
    if (!obj) return null;
    const input: Values = {};
    for (const [k, v] of Object.entries(values)) {
      const f = obj.byApi[k];
      if (!f || v === undefined || v === null || v === '') continue;
      if (f.type === 'picklist') {
        const allowed = activeValues(f);
        if (!allowed.includes(String(v))) {
          if (f.required && allowed.length) input[k] = allowed[0];
          continue;
        }
      }
      if (f.type === 'multipicklist' && Array.isArray(v)) {
        const allowed = activeValues(f);
        const list = allowed.length ? v.filter((x) => allowed.includes(String(x))) : v;
        if (list.length) input[k] = list;
        continue;
      }
      input[k] = v;
    }
    try {
      const { id } = await asEngine({ sample: true }, () => saveRecord(this.cu, api, null, input, { quiet: true, skipDuplicateCheck: true, channel: 'import' }));
      this.ids.push(id);
      return id;
    } catch (e) {
      const detail = e instanceof RecordError && Object.keys(e.fieldErrors).length ? Object.values(e.fieldErrors).join('; ') : e instanceof Error ? e.message : String(e);
      this.failures.push(`${obj.label}: ${detail}`);
      return null;
    }
  }
}

/* ------------------------------------------------------------------ */
/* The sample businesses                                               */
/* ------------------------------------------------------------------ */

interface SampleCustomer {
  name: string;
  type: string;
  industry: string;
  pan: string | null;
  gst: string;
  street: string;
  locality: string;
  city: string;
  state: string;
  pin: string;
  source: string;
  rating: string;
  turnover: number;
  employees: number;
  creditDays: number;
  contacts: { salutation: string; first: string; last: string; designation: string; department: string; email: string }[];
}

const CUSTOMERS: SampleCustomer[] = [
  {
    name: 'Sri Lakshmi Textiles Pvt Ltd',
    type: 'Customer',
    industry: 'Textiles',
    pan: 'AAKCS4821M',
    gst: 'Regular',
    street: '14, Avinashi Road',
    locality: 'Peelamedu',
    city: 'Coimbatore',
    state: 'Tamil Nadu',
    pin: '641004',
    source: 'Referral',
    rating: 'Hot',
    turnover: 450000000,
    employees: 320,
    creditDays: 30,
    contacts: [
      { salutation: 'Mr.', first: 'Ramesh', last: 'Subramanian', designation: 'Purchase Manager', department: 'Purchase', email: 'ramesh.s@example.com' },
      { salutation: 'Ms.', first: 'Divya', last: 'Krishnan', designation: 'Accounts Head', department: 'Accounts', email: 'divya.k@example.com' },
    ],
  },
  {
    name: 'Deccan Agro Industries',
    type: 'Customer',
    industry: 'Agriculture',
    pan: 'AAFFD7310K',
    gst: 'Regular',
    street: 'Plot 22, IDA Phase II',
    locality: 'Cherlapally',
    city: 'Hyderabad',
    state: 'Telangana',
    pin: '500051',
    source: 'Trade Show',
    rating: 'Warm',
    turnover: 120000000,
    employees: 85,
    creditDays: 45,
    contacts: [{ salutation: 'Mr.', first: 'Srinivas', last: 'Reddy', designation: 'Director', department: 'Management', email: 'srinivas@example.com' }],
  },
  {
    name: 'Patel Engineering Works',
    type: 'Dealer',
    industry: 'Manufacturing',
    pan: 'AAPFP2264H',
    gst: 'Regular',
    street: 'Shed 7, GIDC Estate',
    locality: 'Vatva',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pin: '382445',
    source: 'IndiaMART',
    rating: 'Warm',
    turnover: 65000000,
    employees: 40,
    creditDays: 15,
    contacts: [{ salutation: 'Mr.', first: 'Hitesh', last: 'Patel', designation: 'Proprietor', department: 'Management', email: 'hitesh.patel@example.com' }],
  },
  {
    name: 'Kaveri Multispeciality Hospital',
    type: 'Customer',
    industry: 'Healthcare',
    pan: 'AABCK9035Q',
    gst: 'Regular',
    street: '80 Feet Road',
    locality: 'Koramangala',
    city: 'Bengaluru',
    state: 'Karnataka',
    pin: '560034',
    source: 'Website',
    rating: 'Hot',
    turnover: 900000000,
    employees: 650,
    creditDays: 60,
    contacts: [
      { salutation: 'Dr.', first: 'Anitha', last: 'Rao', designation: 'Medical Superintendent', department: 'Administration', email: 'anitha.rao@example.com' },
      { salutation: 'Mr.', first: 'Prakash', last: 'Gowda', designation: 'Maintenance Engineer', department: 'Engineering', email: 'prakash.g@example.com' },
    ],
  },
  {
    name: 'Shree Ganesh Traders',
    type: 'Distributor',
    industry: 'Wholesale & Distribution',
    pan: 'ABDPJ5512C',
    gst: 'Composition',
    street: '112, Bhavani Peth',
    locality: 'Timber Market',
    city: 'Pune',
    state: 'Maharashtra',
    pin: '411042',
    source: 'Cold Call',
    rating: 'Cold',
    turnover: 18000000,
    employees: 12,
    creditDays: 7,
    contacts: [{ salutation: 'Mr.', first: 'Sachin', last: 'Jadhav', designation: 'Owner', department: 'Management', email: 'sachin.j@example.com' }],
  },
  {
    name: 'Green Valley Resorts',
    type: 'Prospect',
    industry: 'Hospitality',
    pan: null,
    gst: 'Unregistered',
    street: 'NH 66, Near Marine Drive',
    locality: 'Ernakulam',
    city: 'Kochi',
    state: 'Kerala',
    pin: '682031',
    source: 'WhatsApp',
    rating: 'Warm',
    turnover: 30000000,
    employees: 55,
    creditDays: 0,
    contacts: [{ salutation: 'Ms.', first: 'Meera', last: 'Nair', designation: 'General Manager', department: 'Operations', email: 'meera.nair@example.com' }],
  },
];

interface SampleProduct {
  name: string;
  sku: string;
  type: 'Goods' | 'Service';
  category: string;
  brand?: string;
  hsn: string;
  gst: string;
  unit: string;
  price: number;
  cost: number;
  mrp?: number;
  stock?: number;
  warranty?: number;
  description: string;
}

const GOODS: SampleProduct[] = [
  { name: 'Centrifugal Pump 1 HP', sku: 'CP-1HP', type: 'Goods', category: 'Finished Goods', brand: 'AquaFlow', hsn: '84137010', gst: '18', unit: 'Nos', price: 8500, cost: 6200, mrp: 9990, stock: 42, warranty: 12, description: 'Single-phase, cast-iron body, 25 mm outlet.' },
  { name: 'Submersible Pump 3 HP', sku: 'SP-3HP', type: 'Goods', category: 'Finished Goods', brand: 'AquaFlow', hsn: '84137010', gst: '18', unit: 'Nos', price: 24500, cost: 18100, mrp: 27990, stock: 15, warranty: 18, description: 'Borewell pump, 100 mm, stainless-steel impellers.' },
  { name: 'Induction Motor 5 HP', sku: 'IM-5HP', type: 'Goods', category: 'Finished Goods', brand: 'VoltPro', hsn: '85015210', gst: '18', unit: 'Nos', price: 31000, cost: 23500, mrp: 34500, stock: 9, warranty: 24, description: 'Three-phase, IE2 efficiency, foot-mounted.' },
  { name: 'Motor Control Panel', sku: 'MCP-01', type: 'Goods', category: 'Finished Goods', brand: 'VoltPro', hsn: '85371000', gst: '18', unit: 'Nos', price: 12800, cost: 8900, stock: 20, warranty: 12, description: 'Star-delta starter with overload and dry-run protection.' },
  { name: 'PVC Pipe 50 mm (6 m)', sku: 'PVC-50', type: 'Goods', category: 'Consumable', hsn: '39172390', gst: '18', unit: 'Nos', price: 640, cost: 455, stock: 600, description: '6 kg/cm² pressure rating, ISI marked.' },
  { name: 'Brass Ball Valve 50 mm', sku: 'BV-50', type: 'Goods', category: 'Spare Part', hsn: '84818030', gst: '18', unit: 'Nos', price: 1450, cost: 980, stock: 120, description: 'Full-bore, lever operated.' },
  { name: 'Installation and Commissioning', sku: 'SVC-INST', type: 'Service', category: 'Service', hsn: '998729', gst: '18', unit: 'Service', price: 3500, cost: 1500, description: 'On-site installation, alignment and trial run.' },
  { name: 'Annual Maintenance Contract (Pump Set)', sku: 'SVC-AMC', type: 'Service', category: 'AMC', hsn: '998719', gst: '18', unit: 'Service', price: 9000, cost: 4000, description: 'Four preventive visits a year and breakdown support.' },
];

const SERVICES: SampleProduct[] = [
  { name: 'Website Design and Development', sku: 'WEB-DEV', type: 'Service', category: 'Service', hsn: '998314', gst: '18', unit: 'Project', price: 85000, cost: 40000, description: 'Up to 12 pages, responsive, with a content management system.' },
  { name: 'SEO Retainer', sku: 'SEO-RET', type: 'Service', category: 'Subscription', hsn: '998365', gst: '18', unit: 'Month', price: 25000, cost: 11000, description: 'Monthly on-page and off-page SEO with a report.' },
  { name: 'Social Media Management', sku: 'SMM-RET', type: 'Service', category: 'Subscription', hsn: '998365', gst: '18', unit: 'Month', price: 30000, cost: 14000, description: '20 posts a month on Instagram, Facebook and LinkedIn.' },
  { name: 'Cloud Hosting (Annual)', sku: 'HOST-YR', type: 'Service', category: 'Subscription', hsn: '998315', gst: '18', unit: 'Service', price: 18000, cost: 9000, description: 'Managed hosting with daily backups and SSL.' },
  { name: 'Consulting', sku: 'CONS-HR', type: 'Service', category: 'Service', hsn: '998311', gst: '18', unit: 'Hour', price: 3500, cost: 1200, description: 'Business and technology consulting, billed per hour.' },
  { name: 'Staff Training Workshop', sku: 'TRN-DAY', type: 'Service', category: 'Service', hsn: '999293', gst: '18', unit: 'Day', price: 40000, cost: 15000, description: 'One-day on-site workshop for up to 25 people.' },
  { name: 'Annual Support Plan', sku: 'SUP-AMC', type: 'Service', category: 'AMC', hsn: '998713', gst: '18', unit: 'Service', price: 48000, cost: 20000, description: 'Priority support with a 4-hour response time.' },
  { name: 'Logo and Brand Identity', sku: 'BRAND-ID', type: 'Service', category: 'Service', hsn: '998391', gst: '18', unit: 'Project', price: 35000, cost: 12000, description: 'Logo, colours, typography and a brand guide.' },
];

/* ------------------------------------------------------------------ */
/* Loading                                                             */
/* ------------------------------------------------------------------ */

export interface SampleResult {
  created: number;
  byObject: { label: string; count: number }[];
  failures: string[];
}

/** Standard objects this file fills by hand; any other object gets a few generic records. */
const HANDLED = new Set([
  'Customer', 'Contact', 'Product', 'PriceList', 'PriceListItem', 'FollowUp', 'Meeting', 'Enquiry', 'Deal', 'DealProduct', 'Quotation', 'QuotationLine',
  'SalesOrder', 'SalesOrderLine', 'Invoice', 'InvoiceLine', 'Payment', 'Agreement', 'SalesTarget', 'Ticket', 'HelpArticle', 'InstalledProduct',
  'ServiceContract', 'JobCard', 'Visit', 'Technician', 'SlaPolicy',
  ...FLEET_SAMPLE_OBJECTS,
]);

export async function loadSampleData(cu: CU): Promise<SampleResult> {
  const L = new Loader(cu);
  const tz = cu.org.timezone;
  const day = (n: number) => dateFromToday(tz, n);
  /** Date and time in India, n days from today. */
  const at = (n: number, hour: number, minute = 0) => `${day(n)}T${pad(hour)}:${pad(minute)}`;
  const me = cu.user.id;
  const services = cu.org.settings?.businessType === 'services';
  const catalogue = services ? SERVICES : GOODS;
  const homeState = STATES.find((s) => s.code === cu.org.stateCode)?.name ?? 'Tamil Nadu';

  // Customers and their contacts.
  const customers: { id: string; c: SampleCustomer; contacts: string[] }[] = [];
  let phoneNo = 1;
  for (const c of CUSTOMERS) {
    const code = stateCode(c.state);
    const gstin = c.pan && code ? makeGstin(code, c.pan) : undefined;
    const id = await L.make('Customer', {
      name: c.name,
      customerType: c.type,
      industry: c.industry,
      phone: mobile(phoneNo++),
      email: `info.${c.name.split(' ')[0].toLowerCase()}@example.com`,
      website: `https://www.example.com/${c.name.split(' ')[0].toLowerCase()}`,
      gstin,
      pan: c.pan ?? undefined,
      gstRegistration: c.gst,
      billingStreet: c.street,
      billingLocality: c.locality,
      billingCity: c.city,
      billingState: c.state,
      billingPincode: c.pin,
      billingCountry: 'India',
      shippingStreet: c.street,
      shippingLocality: c.locality,
      shippingCity: c.city,
      shippingState: c.state,
      shippingPincode: c.pin,
      shippingCountry: 'India',
      annualTurnover: c.turnover,
      employees: c.employees,
      rating: c.rating,
      creditDays: c.creditDays,
      creditLimit: c.creditDays ? Math.round(c.turnover / 200 / 10000) * 10000 : undefined,
      source: c.source,
      description: `Sample customer in ${c.city}.`,
    });
    if (!id) continue;
    const contacts: string[] = [];
    for (const p of c.contacts) {
      const cid = await L.make('Contact', {
        name: `${p.first} ${p.last}`,
        salutation: p.salutation,
        firstName: p.first,
        lastName: p.last,
        customer: id,
        designation: p.designation,
        department: p.department,
        mobile: mobile(phoneNo++),
        whatsappSameAsMobile: true,
        whatsappOptIn: true,
        email: p.email,
        preferredLanguage: 'English',
        mailingCity: c.city,
        mailingState: c.state,
        mailingPincode: c.pin,
        birthday: `1985-${pad((contacts.length + customers.length) % 12 + 1)}-15`,
      });
      if (cid) contacts.push(cid);
    }
    customers.push({ id, c, contacts });
  }
  const cust = (i: number) => customers[i % Math.max(customers.length, 1)];

  // Products, and a dealer price list.
  const products: { id: string; p: SampleProduct }[] = [];
  for (const p of catalogue) {
    const id = await L.make('Product', {
      name: p.name,
      sku: `${p.sku}-S`,
      productType: p.type,
      category: p.category,
      brand: p.brand,
      hsnCode: p.hsn,
      gstRate: p.gst,
      unit: p.unit,
      mrp: p.mrp,
      listPrice: p.price,
      costPrice: p.cost,
      isActive: true,
      stockOnHand: p.stock,
      reorderLevel: p.stock ? Math.max(2, Math.round(p.stock / 5)) : undefined,
      warrantyMonths: p.warranty,
      description: p.description,
    });
    if (id) products.push({ id, p });
  }
  const prod = (i: number) => products[i % Math.max(products.length, 1)];

  const dealerList = await L.make('PriceList', { name: 'Dealer Price List', channel: 'Dealer', isActive: true, validFrom: day(-60), validTo: day(305), description: '10% below the standard price.' });
  await L.make('PriceList', { name: 'Retail Price List', channel: 'Retail', isStandard: true, isActive: true, validFrom: day(-60), description: 'Standard prices.' });
  if (dealerList) {
    for (const { id, p } of products.slice(0, 4)) await L.make('PriceListItem', { priceList: dealerList, product: id, unitPrice: Math.round(p.price * 0.9), minQuantity: 1, isActive: true });
  }

  /** Line items on a deal, quotation, order or invoice. */
  const lines = async (api: string, parentField: string, parentId: string | null, picks: [number, number, number?][]) => {
    if (!parentId || !products.length) return;
    for (const [pi, qty, discount] of picks) {
      const { id, p } = prod(pi);
      await L.make(api, { [parentField]: parentId, product: id, hsnCode: p.hsn, quantity: qty, unit: p.unit, unitPrice: p.price, discount, gstRate: p.gst, description: p.description });
    }
  };
  const value = (picks: [number, number, number?][]) => picks.reduce((s, [pi, qty, d]) => s + (prod(pi)?.p.price ?? 0) * qty * (1 - (d ?? 0) / 100), 0);

  // Enquiries.
  const enquiries = [
    { first: 'Arjun', last: 'Mehta', company: 'Mehta Cold Storage', designation: 'Partner', status: 'New', source: 'Website', industry: 'Agriculture', city: 'Indore', state: 'Madhya Pradesh', pin: '452001', value: 180000, req: services ? 'New website with online booking' : 'Two 3 HP submersible pumps for a new unit' },
    { first: 'Fatima', last: 'Sheikh', company: 'Noor Garments', designation: 'Owner', status: 'Contacted', source: 'IndiaMART', industry: 'Retail', city: 'Surat', state: 'Gujarat', pin: '395003', value: 65000, req: services ? 'Instagram and Facebook management' : 'Pump and control panel for a factory sump' },
    { first: 'Vikram', last: 'Singh', company: 'Rajputana Builders', designation: 'Project Head', status: 'Qualified', source: 'Referral', industry: 'Real Estate & Construction', city: 'Jaipur', state: 'Rajasthan', pin: '302017', value: 1250000, req: services ? 'Website, SEO and brand identity for a housing project' : 'Pumps and motors for a 200-flat housing project' },
    { first: 'Lakshmi', last: 'Iyer', company: 'Iyer Dental Clinic', designation: 'Doctor', status: 'New', source: 'WhatsApp', industry: 'Healthcare', city: 'Chennai', state: 'Tamil Nadu', pin: '600020', value: 40000, req: services ? 'Appointment booking website' : 'Pressure pump for the clinic' },
    { first: 'Rohan', last: 'Das', company: 'Eastern Logistics', designation: 'Operations Manager', status: 'Contacted', source: 'JustDial', industry: 'Logistics', city: 'Kolkata', state: 'West Bengal', pin: '700091', value: 320000, req: services ? 'Fleet-tracking dashboard consulting' : 'Fire-fighting pump set for the warehouse' },
    { first: 'Neha', last: 'Kulkarni', company: 'Kulkarni Foods', designation: 'Director', status: 'Not Interested', source: 'Cold Call', industry: 'Manufacturing', city: 'Nashik', state: 'Maharashtra', pin: '422007', value: 90000, req: services ? 'SEO retainer' : 'Replacement motor' },
    { first: 'Imran', last: 'Khan', company: 'Khan Hardware Mart', designation: 'Owner', status: 'New', source: 'Walk-in', industry: 'Retail', city: 'Lucknow', state: 'Uttar Pradesh', pin: '226001', value: 150000, req: services ? 'Staff training on digital marketing' : 'Dealership for pumps and pipes' },
    { first: 'Priya', last: 'Menon', company: 'Menon Ayurveda', designation: 'Founder', status: 'Qualified', source: 'Partner', industry: 'Healthcare', city: 'Thrissur', state: 'Kerala', pin: '680001', value: 560000, req: services ? 'E-commerce website and hosting' : 'Pumps and filtration for a new wellness centre' },
  ];
  const enquiryIds: string[] = [];
  for (const e of enquiries) {
    const id = await L.make('Enquiry', {
      name: `${e.first} ${e.last}`,
      firstName: e.first,
      lastName: e.last,
      company: e.company,
      designation: e.designation,
      mobile: mobile(phoneNo++),
      whatsappSameAsMobile: true,
      email: `${e.first.toLowerCase()}.${e.last.toLowerCase()}@example.com`,
      status: e.status,
      source: e.source,
      industry: e.industry,
      requirement: e.req,
      expectedValue: e.value,
      city: e.city,
      state: e.state,
      pincode: e.pin,
      description: 'Sample enquiry.',
    });
    if (id) enquiryIds.push(id);
  }

  // Deals spread across the pipeline, with products.
  const dealField = (await L.def('Deal'))?.byApi.stage;
  const stages = dealField ? activeValues(dealField) : [];
  const open = stages.filter((s) => !isWonStage(s) && !isLostStage(s));
  const won = stages.find((s) => isWonStage(s)) ?? 'Won';
  const lost = stages.find((s) => isLostStage(s)) ?? 'Lost';
  const dealPlans: { name: string; c: number; stage: string; close: number; picks: [number, number, number?][]; type: string; forecast: string; next?: string; lossReason?: string }[] = [
    { name: services ? 'Website revamp' : 'Pump sets for dyeing unit', c: 0, stage: open[0] ?? 'New Enquiry', close: 25, picks: [[0, 4], [3, 2]], type: 'New Business', forecast: 'Pipeline', next: 'Visit the site and take measurements' },
    { name: services ? 'SEO and social media retainer' : 'Irrigation pumps, Phase 1', c: 1, stage: open[1] ?? open[0] ?? 'New Enquiry', close: 18, picks: [[1, 3], [4, 40]], type: 'New Business', forecast: 'Best Case', next: 'Share samples and catalogue' },
    { name: services ? 'Annual support plan' : 'Dealer stock order', c: 2, stage: open[2] ?? open[0] ?? 'New Enquiry', close: 10, picks: [[0, 10, 10], [5, 25, 10]], type: 'Repeat Order', forecast: 'Commit', next: 'Follow up on the quotation' },
    { name: services ? 'Hospital patient portal' : 'Hospital plumbing system upgrade', c: 3, stage: open[open.length - 1] ?? 'Negotiation', close: 6, picks: [[2, 2], [3, 2], [6, 2]], type: 'New Business', forecast: 'Commit', next: 'Final price discussion' },
    { name: services ? 'Brand identity project' : 'Motor replacement order', c: 0, stage: won, close: -12, picks: [[2, 1], [6, 1]], type: 'Repeat Order', forecast: 'Closed' },
    { name: services ? 'Staff training' : 'Hospital AMC', c: 3, stage: won, close: -30, picks: [[7, 1]], type: 'AMC', forecast: 'Closed' },
    { name: services ? 'Hosting for resort website' : 'Resort pool pumps', c: 5, stage: lost, close: -20, picks: [[1, 2]], type: 'New Business', forecast: 'Omitted', lossReason: 'Price' },
  ];
  const deals: string[] = [];
  for (const d of dealPlans) {
    const k = cust(d.c);
    if (!k) break;
    const id = await L.make('Deal', {
      name: `${k.c.name.split(' ').slice(0, 2).join(' ')} – ${d.name}`,
      customer: k.id,
      primaryContact: k.contacts[0],
      stage: d.stage,
      amount: Math.round(value(d.picks) * 1.18),
      closeDate: day(d.close),
      dealType: d.type,
      forecastCategory: d.forecast,
      source: k.c.source,
      nextStep: d.next,
      lossReason: d.lossReason,
      competitor: d.lossReason ? 'A local supplier' : undefined,
      description: 'Sample deal.',
    });
    if (id) deals.push(id);
    await lines('DealProduct', 'deal', id, d.picks);
  }

  // Quotations.
  const quotePlans: { c: number; deal: number; status: string; date: number; picks: [number, number, number?][]; freight?: number }[] = [
    { c: 2, deal: 2, status: 'Sent', date: -5, picks: [[0, 10, 10], [5, 25, 10]], freight: 1500 },
    { c: 3, deal: 3, status: 'Sent', date: -3, picks: [[2, 2], [3, 2], [6, 2]] },
    { c: 0, deal: 4, status: 'Accepted', date: -20, picks: [[2, 1], [6, 1]] },
    { c: 1, deal: 1, status: 'Draft', date: 0, picks: [[1, 3], [4, 40]], freight: 2500 },
    { c: 5, deal: 6, status: 'Rejected', date: -28, picks: [[1, 2]] },
  ];
  const quotes: (string | null)[] = [];
  for (const q of quotePlans) {
    const k = cust(q.c);
    if (!k) break;
    const id = await L.make('Quotation', {
      subject: dealPlans[q.deal]?.name,
      deal: deals[q.deal],
      customer: k.id,
      contact: k.contacts[0],
      status: q.status,
      quoteDate: day(q.date),
      shippingCharges: q.freight,
      billingStreet: k.c.street,
      billingLocality: k.c.locality,
      billingCity: k.c.city,
      billingState: k.c.state,
      billingPincode: k.c.pin,
      shippingCity: k.c.city,
      shippingState: k.c.state,
      shippingPincode: k.c.pin,
    });
    quotes.push(id);
    await lines('QuotationLine', 'quotation', id, q.picks);
  }

  // Sales orders.
  const orderPlans: { c: number; quote?: number; deal?: number; status: string; date: number; delivery: number; picks: [number, number, number?][]; pay: string }[] = [
    { c: 0, quote: 2, deal: 4, status: 'Delivered', date: -18, delivery: -8, picks: [[2, 1], [6, 1]], pay: 'Paid' },
    { c: 3, deal: 5, status: 'Confirmed', date: -28, delivery: 5, picks: [[7, 1]], pay: 'Partially Paid' },
    { c: 2, status: 'Dispatched', date: -6, delivery: 2, picks: [[0, 6, 10], [4, 60, 10]], pay: 'Unpaid' },
  ];
  const orders: (string | null)[] = [];
  for (const o of orderPlans) {
    const k = cust(o.c);
    if (!k) break;
    const id = await L.make('SalesOrder', {
      customer: k.id,
      contact: k.contacts[0],
      deal: o.deal !== undefined ? deals[o.deal] : undefined,
      quotation: o.quote !== undefined ? quotes[o.quote] : undefined,
      customerPoNumber: `PO/${new Date().getFullYear()}/${100 + orders.length * 7}`,
      customerPoDate: day(o.date - 1),
      orderDate: day(o.date),
      expectedDelivery: day(o.delivery),
      status: o.status,
      channel: k.c.type === 'Dealer' ? 'Dealer' : 'Direct',
      paymentStatus: o.pay,
      billingCity: k.c.city,
      billingState: k.c.state,
      shippingCity: k.c.city,
      shippingState: k.c.state,
      notes: 'Sample order.',
    });
    orders.push(id);
    await lines('SalesOrderLine', 'salesOrder', id, o.picks);
  }

  // Invoices and payments: one paid, one part-paid with TDS, one overdue, one proforma.
  const invoicePlans: { c: number; order?: number; quote?: number; type: string; status: string; date: number; due: number; picks: [number, number, number?][]; pay?: 'full' | 'tds' }[] = [
    { c: 0, order: 0, type: 'Tax Invoice', status: 'Paid', date: -15, due: 15, picks: [[2, 1], [6, 1]], pay: 'full' },
    { c: 3, order: 1, type: 'Tax Invoice', status: 'Partially Paid', date: -25, due: 35, picks: [[7, 1]], pay: 'tds' },
    { c: 2, order: 2, type: 'Tax Invoice', status: 'Overdue', date: -40, due: -10, picks: [[0, 6, 10], [4, 60, 10]] },
    { c: 1, quote: 3, type: 'Proforma', status: 'Issued', date: 0, due: 7, picks: [[1, 3], [4, 40]] },
  ];
  const invoices: { id: string; total: number; c: number }[] = [];
  for (const inv of invoicePlans) {
    const k = cust(inv.c);
    if (!k) break;
    const id = await L.make('Invoice', {
      customer: k.id,
      salesOrder: inv.order !== undefined ? orders[inv.order] : undefined,
      quotation: inv.quote !== undefined ? quotes[inv.quote] : undefined,
      invoiceDate: day(inv.date),
      dueDate: day(inv.date + inv.due),
      invoiceType: inv.type,
      status: inv.status,
      billingStreet: k.c.street,
      billingLocality: k.c.locality,
      billingCity: k.c.city,
      billingState: k.c.state,
      billingPincode: k.c.pin,
      shippingCity: k.c.city,
      shippingState: k.c.state,
      shippingPincode: k.c.pin,
    });
    await lines('InvoiceLine', 'invoice', id, inv.picks);
    if (!id) continue;
    const total = Math.round(value(inv.picks) * 1.18 * 100) / 100;
    invoices.push({ id, total, c: inv.c });
    if (inv.pay === 'full') {
      await L.make('Payment', { customer: k.id, invoice: id, paymentDate: day(inv.date + 6), amount: total, mode: 'NEFT / RTGS', reference: 'UTR SAMPLE0001', status: 'Cleared', notes: 'Sample payment.' });
    } else if (inv.pay === 'tds') {
      const tds = Math.round(value(inv.picks) * 0.02);
      await L.make('Payment', { customer: k.id, invoice: id, paymentDate: day(inv.date + 10), amount: Math.round(total / 2), tdsDeducted: tds, mode: 'UPI', reference: 'UPI SAMPLE0002', status: 'Received', notes: 'Half paid; customer deducted 2% TDS.' });
    }
  }

  // Agreements and targets.
  await L.make('Agreement', { customer: cust(2)?.id, agreementType: 'Dealer Agreement', status: 'Active', startDate: day(-90), termMonths: 12, contractValue: 1500000, renewalReminderDays: 30, specialTerms: 'Dealer discount 10%; payment within 15 days.' });
  await L.make('Agreement', { customer: cust(3)?.id, agreementType: services ? 'Service Agreement' : 'Rate Contract', status: 'Draft', startDate: day(15), termMonths: 24, contractValue: 900000, renewalReminderDays: 45 });
  const monthStart = `${day(0).slice(0, 8)}01`;
  const monthEndDate = new Date(`${monthStart}T00:00:00Z`);
  monthEndDate.setUTCMonth(monthEndDate.getUTCMonth() + 1);
  monthEndDate.setUTCDate(0);
  await L.make('SalesTarget', { salesperson: me, period: 'Monthly', periodStart: monthStart, periodEnd: monthEndDate.toISOString().slice(0, 10), targetAmount: 500000, targetUnits: 20 });

  // Follow-ups: two due today, two overdue, one upcoming, one done.
  const related = (object: string, id: string | null | undefined) => (id ? { relatedObject: object, relatedId: id } : {});
  const fu = [
    { name: 'Call back about the quotation', type: 'Call', status: 'Open', priority: 'High', due: 0, hour: 11, rel: related('Deal', deals[2]), contact: cust(2)?.contacts[0] },
    { name: 'Send product catalogue on WhatsApp', type: 'WhatsApp', status: 'Open', priority: 'Normal', due: 0, hour: 16, rel: related('Enquiry', enquiryIds[0]) },
    { name: 'Payment follow-up for the overdue invoice', type: 'Payment Follow-up', status: 'Open', priority: 'High', due: -3, hour: 10, rel: related('Invoice', invoices[2]?.id), contact: cust(2)?.contacts[0] },
    { name: 'First call to the new enquiry', type: 'Call', status: 'Open', priority: 'Normal', due: -1, hour: 12, rel: related('Enquiry', enquiryIds[3]) },
    { name: 'Confirm the site visit date', type: 'Call', status: 'Open', priority: 'Normal', due: 2, hour: 15, rel: related('Deal', deals[0]), contact: cust(0)?.contacts[0] },
    { name: 'Discussed final pricing', type: 'Call', status: 'Completed', priority: 'Normal', due: -2, hour: 14, rel: related('Deal', deals[3]), contact: cust(3)?.contacts[0], outcome: 'Answered' },
  ];
  for (const f of fu) {
    await L.make('FollowUp', {
      name: f.name,
      type: f.type,
      status: f.status,
      priority: f.priority,
      dueDate: day(f.due),
      reminderAt: f.status === 'Open' ? at(f.due, f.hour) : undefined,
      callOutcome: f.outcome,
      contact: f.contact,
      comments: 'Sample follow-up.',
      ...f.rel,
    });
  }

  // Meetings.
  await L.make('Meeting', { name: 'Product demo', startAt: at(0, 15), endAt: at(0, 16), mode: 'In Person', location: cust(3)?.c.city, contact: cust(3)?.contacts[0], agenda: 'Demo and price discussion.', ...related('Deal', deals[3]) });
  await L.make('Meeting', { name: 'Requirement discussion', startAt: at(1, 11), endAt: at(1, 11, 45), mode: 'Video Call', contact: cust(1)?.contacts[0], agenda: 'Understand the requirement and timelines.', ...related('Deal', deals[1]) });
  await L.make('Meeting', { name: 'Kick-off meeting', startAt: at(-10, 10), endAt: at(-10, 11), mode: 'In Person', location: cust(0)?.c.city, contact: cust(0)?.contacts[0], agenda: 'Delivery plan.', minutes: 'Agreed on delivery dates and the payment schedule.', ...related('Deal', deals[4]) });

  // Service: SLA policies, technicians, installed products, AMCs, tickets, job cards, visits, help articles.
  for (const [priority, first, resolve] of [
    ['Critical', 1, 8],
    ['High', 4, 24],
    ['Medium', 8, 48],
    ['Low', 24, 120],
  ] as const) {
    await L.make('SlaPolicy', { name: `${priority} priority`, priority, firstResponseHours: first, resolutionHours: resolve, businessHoursOnly: priority !== 'Critical', isActive: true });
  }
  const techs: (string | null)[] = [];
  for (const [i, t] of [
    ['Suresh Kumar', ['Installation', 'Mechanical'], ['Coimbatore', 'Tiruppur'], false],
    ['Manoj Yadav', ['Electrical', 'Electronics'], ['Bengaluru'], false],
    ['Quick Fix Services', ['Plumbing', 'Mechanical'], ['Ahmedabad', 'Vadodara'], true],
  ].entries()) {
    techs.push(await L.make('Technician', { name: t[0], user: i === 0 ? me : undefined, mobile: mobile(80 + i), skills: t[1], serviceAreas: t[2], isActive: true, isPartner: t[3] }));
  }

  const installed: (string | null)[] = [];
  for (const [i, x] of [
    { c: 0, p: 2, serial: 'SN-24-0001', bought: -200, warranty: 530 },
    { c: 3, p: services ? 6 : 1, serial: 'SN-24-0002', bought: -400, warranty: 148 },
    { c: 2, p: 0, serial: 'SN-24-0003', bought: -800, warranty: -70 },
  ].entries()) {
    const k = cust(x.c);
    if (!k || !prod(x.p)) continue;
    installed.push(
      await L.make('InstalledProduct', {
        name: `${prod(x.p).p.name} at ${k.c.name.split(' ')[0]}`,
        customer: k.id,
        product: prod(x.p).id,
        contact: k.contacts[k.contacts.length - 1],
        serialNumber: `${x.serial}-${i}`,
        purchaseDate: day(x.bought),
        installationDate: day(x.bought + 3),
        warrantyEnd: day(x.warranty),
        status: 'Installed',
        siteAddress: `${k.c.street}, ${k.c.locality}, ${k.c.city} ${k.c.pin}`,
      }),
    );
  }

  const amcs: (string | null)[] = [];
  amcs.push(await L.make('ServiceContract', { customer: cust(3)?.id, contractType: 'Comprehensive AMC', startDate: day(-120), endDate: day(245), contractValue: 54000, visitsIncluded: 4, responseHours: 4, resolutionHours: 24, coverage: '24x7', status: 'Active', coverageNotes: 'Parts and labour; four preventive visits.' }));
  amcs.push(await L.make('ServiceContract', { customer: cust(0)?.id, contractType: 'Warranty', startDate: day(-200), endDate: day(530), responseHours: 24, resolutionHours: 72, coverage: 'Business Hours (Mon–Sat)', status: 'Active', coverageNotes: 'Manufacturing defects.' }));
  amcs.push(await L.make('ServiceContract', { customer: cust(2)?.id, contractType: 'Non-comprehensive AMC', startDate: day(-400), endDate: day(-35), contractValue: 18000, visitsIncluded: 2, responseHours: 24, resolutionHours: 72, coverage: 'Business Hours (Mon–Fri)', status: 'Expired', coverageNotes: 'Labour only. Due for renewal.' }));

  const ticketPlans = [
    { subject: services ? 'Website down since morning' : 'Pump not starting', c: 3, status: 'In Progress', priority: 'Critical', type: 'Breakdown', channel: 'Phone', reason: 'Product Defect', ip: 1, amc: 0, created: 0 },
    { subject: services ? 'Change the banner on the home page' : 'Low pump pressure', c: 0, status: 'New', priority: 'Medium', type: 'Service Request', channel: 'WhatsApp', reason: 'Usage Help', ip: 0, amc: 1, created: 0 },
    { subject: 'Invoice copy needed for audit', c: 1, status: 'Waiting on Customer', priority: 'Low', type: 'Query', channel: 'Email', reason: 'Billing', created: -2 },
    { subject: services ? 'Monthly report not received' : 'Motor overheating', c: 2, status: 'Escalated', priority: 'High', type: 'Complaint', channel: 'Phone', reason: 'Product Defect', ip: 2, amc: 2, created: -4 },
    { subject: services ? 'Login help for new staff' : 'Installation of new panel', c: 3, status: 'Resolved', priority: 'Medium', type: 'Installation', channel: 'Web Form', reason: 'Installation Issue', created: -9, resolved: true },
  ];
  const sla: Record<string, [number, number]> = { Critical: [1, 8], High: [4, 24], Medium: [8, 48], Low: [24, 120] };
  const tickets: (string | null)[] = [];
  for (const t of ticketPlans) {
    const k = cust(t.c);
    if (!k) break;
    const startH = 10;
    const [resp, resol] = sla[t.priority];
    const resolutionDay = t.created + Math.floor((startH + resol) / 24);
    tickets.push(
      await L.make('Ticket', {
        subject: t.subject,
        customer: k.id,
        contact: k.contacts[0],
        installedProduct: t.ip !== undefined ? installed[t.ip] : undefined,
        serviceContract: t.amc !== undefined ? amcs[t.amc] : undefined,
        status: t.status,
        priority: t.priority,
        ticketType: t.type,
        channel: t.channel,
        reason: t.reason,
        description: `Sample ticket: ${t.subject.toLowerCase()}.`,
        firstResponseDue: at(t.created + Math.floor((startH + resp) / 24), (startH + resp) % 24),
        resolutionDue: at(resolutionDay, (startH + resol) % 24),
        slaBreached: t.status === 'Escalated',
        resolvedAt: t.resolved ? at(t.created + 1, 17) : undefined,
        resolution: t.resolved ? 'Completed on site and explained to the customer.' : undefined,
        satisfaction: t.resolved ? '5 - Excellent' : undefined,
      }),
    );
  }

  const jobPlans = [
    { subject: services ? 'Restore the website server' : 'Repair submersible pump', ticket: 0, c: 3, ip: 1, work: 'Repair', status: 'In Progress', priority: 'Critical', chargeable: false, tech: 1, visit: [0, 9, 'On Site'] as const },
    { subject: services ? 'Quarterly review' : 'Preventive maintenance visit', c: 3, ip: 1, work: 'Preventive Maintenance', status: 'Scheduled', priority: 'Medium', chargeable: false, tech: 1, visit: [3, 10, 'Scheduled'] as const },
    { subject: services ? 'Fix the monthly report job' : 'Inspect overheating motor', ticket: 3, c: 2, ip: 2, work: 'Inspection', status: 'Completed', priority: 'High', chargeable: true, charge: 1500, parts: 650, tech: 2, visit: [-2, 11, 'Completed'] as const },
  ];
  for (const j of jobPlans) {
    const k = cust(j.c);
    if (!k) break;
    const id = await L.make('JobCard', {
      subject: j.subject,
      ticket: j.ticket !== undefined ? tickets[j.ticket] : undefined,
      customer: k.id,
      installedProduct: installed[j.ip],
      workType: j.work,
      status: j.status,
      priority: j.priority,
      chargeable: j.chargeable,
      serviceCharge: j.charge,
      partsCost: j.parts,
      workDone: j.status === 'Completed' ? 'Cleaned, checked the wiring and replaced the bearing.' : undefined,
      siteAddress: `${k.c.street}, ${k.c.locality}, ${k.c.city}`,
      sitePincode: k.c.pin,
    });
    if (!id) continue;
    const [d, h, status] = j.visit;
    await L.make('Visit', {
      jobCard: id,
      technician: techs[j.tech],
      scheduledStart: at(d, h),
      scheduledEnd: at(d, h + 2),
      checkInAt: status !== 'Scheduled' ? at(d, h, 10) : undefined,
      checkOutAt: status === 'Completed' ? at(d, h + 1, 50) : undefined,
      status,
      customerSignature: status === 'Completed' && k.c.contacts[0] ? `${k.c.contacts[0].first} ${k.c.contacts[0].last}` : undefined,
      notes: 'Sample visit.',
    });
  }

  const article = (title: string, category: string, summary: string, steps: string[]) =>
    L.make('HelpArticle', { name: title, category, status: 'Published', isPublic: true, summary, body: `<p>${summary}</p><ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol>`, language: 'English', helpfulCount: 3 + steps.length });
  if (services) {
    await article('How to reset your website password', 'Usage', 'Reset a forgotten admin password in two minutes.', ['Open the login page and choose "Forgot password".', 'Enter your work email.', 'Click the link in the email and choose a new password.']);
    await article('What the annual support plan covers', 'Warranty', 'Response times and what is included.', ['Bug fixes and security updates.', 'Response within 4 business hours.', 'Up to 5 hours of small changes a month.']);
  } else {
    await article('Pump does not start: first checks', 'Troubleshooting', 'Quick checks before calling a technician.', ['Check the power supply and the starter.', 'Make sure the dry-run protection has not tripped.', 'Check that the suction line is primed.']);
    await article('Warranty terms for pumps and motors', 'Warranty', 'What is covered and how to claim.', ['Warranty runs from the invoice date.', 'Manufacturing defects are covered; burnt windings from voltage problems are not.', 'Share the serial number and invoice copy to claim.']);
  }
  await article('Paying an invoice by UPI', 'Billing', 'Scan the QR code on the invoice to pay.', ['Open any UPI app.', 'Scan the QR code printed on the invoice.', 'Share the transaction ID with us.']);

  await fleetSample(cu, L);

  // Custom and industry objects: a few generic records each.
  for (const o of await listObjects(cu.org.id)) {
    if (HANDLED.has(o.apiName)) continue;
    const obj = await L.def(o.apiName);
    if (!obj) continue;
    for (let i = 1; i <= 3; i++) {
      const v = await genericValues(cu, obj, i, homeState, L.ids);
      if (v) await L.make(o.apiName, v);
    }
  }

  return remember(cu, L);
}

/** The sample fleet (src/lib/fleet/sample-data.ts), for workspaces that have the Fleet objects. */
async function fleetSample(cu: CU, L: Loader) {
  if (!(await L.def('FleetTrip'))) return;
  await loadFleetSample({
    make: (api, values) => L.make(api, values),
    // Trips and logs come with every value worked out: the fleet rules need not run for each of them.
    fast: (api, values) => asEngine({ hr: true }, () => L.make(api, values)),
    day: (n) => dateFromToday(cu.org.timezone, n),
    orgName: cu.org.name,
  });
}

/** Only the sample fleet, added to whatever sample data the workspace already has. */
export async function loadFleetSampleData(cu: CU): Promise<SampleResult> {
  const L = new Loader(cu);
  await fleetSample(cu, L);
  return remember(cu, L);
}

/** Remembers what was added so it can be removed again. */
async function remember(cu: CU, L: Loader): Promise<SampleResult> {
  const db = await getDb();
  const previous = cu.org.settings?.sampleData;
  const fleet = previous?.fleet === true || Boolean(await L.def('FleetTrip'));
  await db
    .update(orgs)
    .set({ settings: sql`coalesce(${orgs.settings}, '{}'::jsonb) || ${JSON.stringify({ sampleData: { ids: [...(previous?.ids ?? []), ...L.ids], loadedAt: previous?.loadedAt ?? new Date().toISOString(), fleet } })}::jsonb` })
    .where(eq(orgs.id, cu.org.id));
  return { created: L.ids.length, byObject: await countByObject(cu.org.id, L.ids), failures: L.failures };
}

/** Plausible values for an object this file doesn't know: one per field, by type. Null if a required parent is missing. */
async function genericValues(cu: CU, obj: ObjectDef, i: number, homeState: string, created: string[]): Promise<Values | null> {
  const db = await getDb();
  const v: Values = {};
  if (obj.nameFieldType !== 'autonumber') v.name = `Sample ${obj.label} ${i}`;
  for (const f of obj.fields) {
    if (f.isSystem || isComputed(f.type) || f.type === 'autonumber' || f.type === 'encrypted') continue;
    if (f.settings.defaultValue !== undefined && f.settings.defaultValue !== null && !f.required) continue;
    switch (f.type) {
      case 'text':
        v[f.apiName] = f.unique ? `${f.label} S-${Date.now().toString(36)}-${i}` : `${f.label} ${i}`;
        break;
      case 'textarea':
      case 'longtext':
        v[f.apiName] = `Sample ${f.label.toLowerCase()} for record ${i}.`;
        break;
      case 'richtext':
        v[f.apiName] = `<p>Sample ${f.label.toLowerCase()} for record ${i}.</p>`;
        break;
      case 'number':
        v[f.apiName] = i * 10;
        break;
      case 'currency':
        v[f.apiName] = i * 25000;
        break;
      case 'percent':
        v[f.apiName] = i * 10;
        break;
      case 'checkbox':
        v[f.apiName] = i % 2 === 1;
        break;
      case 'date':
        v[f.apiName] = dateFromToday(cu.org.timezone, (i - 2) * 7);
        break;
      case 'datetime':
        v[f.apiName] = `${dateFromToday(cu.org.timezone, i - 1)}T11:00`;
        break;
      case 'email':
        v[f.apiName] = `sample${i}@example.com`;
        break;
      case 'phone':
        v[f.apiName] = mobile(90 + i);
        break;
      case 'url':
        v[f.apiName] = `https://www.example.com/sample-${i}`;
        break;
      case 'pincode':
        v[f.apiName] = `6000${pad(i)}`;
        break;
      case 'picklist': {
        const list = activeValues(f);
        if (list.length) v[f.apiName] = f.apiName.toLowerCase().includes('state') && list.includes(homeState) ? homeState : list[(i - 1) % list.length];
        break;
      }
      case 'multipicklist': {
        const list = activeValues(f);
        if (list.length) v[f.apiName] = [list[(i - 1) % list.length]];
        break;
      }
      case 'lookup':
      case 'masterdetail': {
        const target = f.settings.referenceTo;
        if (!target) break;
        if (target === 'User') {
          v[f.apiName] = cu.user.id;
          break;
        }
        const tObj = await describeObject(cu.org.id, target);
        if (!tObj) break;
        const rows = await db
          .select({ id: records.id })
          .from(records)
          .where(and(eq(records.orgId, cu.org.id), eq(records.objectId, tObj.id), eq(records.isDeleted, false), created.length ? inArray(records.id, created) : undefined))
          .limit(3);
        const pickRow = rows[(i - 1) % Math.max(rows.length, 1)];
        if (pickRow) v[f.apiName] = pickRow.id;
        else if (f.required) return null;
        break;
      }
      default:
        break;
    }
  }
  return v;
}

async function countByObject(orgId: string, ids: string[]) {
  if (!ids.length) return [];
  const db = await getDb();
  const rows = await db.execute<{ label: string; count: number }>(
    sql`select o.plural_label as label, count(*)::int as count from records r join objects o on o.id = r.object_id where r.org_id = ${orgId} and r.id in (${sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )}) group by o.plural_label order by o.plural_label`,
  );
  return (rows as unknown as { rows?: { label: string; count: number }[] }).rows ?? (rows as unknown as { label: string; count: number }[]);
}

/**
 * Delete the sample records for good, along with their history, comments and files, and any
 * follow-ups or meetings logged against them since. Records the user added are untouched.
 */
export async function removeSampleData(cu: CU): Promise<number> {
  const ids = cu.org.settings?.sampleData?.ids ?? [];
  const db = await getDb();
  let removed = 0;
  if (ids.length) {
    // Activities logged on sample records, and line items added to sample documents.
    const extra = await db
      .select({ id: records.id })
      .from(records)
      .where(and(eq(records.orgId, cu.org.id), sql`${records.data}->>'relatedId' in (${sql.join(ids.map((id) => sql`${id}`), sql`, `)})`));
    const all = [...new Set([...ids, ...extra.map((r) => r.id)])];
    const children = await db
      .select({ id: records.id })
      .from(records)
      .where(
        and(
          eq(records.orgId, cu.org.id),
          sql`(${records.data}->>'quotation' in (${sql.join(all.map((id) => sql`${id}`), sql`, `)}) or ${records.data}->>'salesOrder' in (${sql.join(all.map((id) => sql`${id}`), sql`, `)}) or ${records.data}->>'invoice' in (${sql.join(all.map((id) => sql`${id}`), sql`, `)}) or ${records.data}->>'deal' in (${sql.join(all.map((id) => sql`${id}`), sql`, `)}))`,
          sql`exists (select 1 from objects o where o.id = ${records.objectId} and o.api_name in ('QuotationLine', 'SalesOrderLine', 'InvoiceLine', 'DealProduct'))`,
        ),
      );
    const doomed = [...new Set([...all, ...children.map((r) => r.id)])];
    await db.transaction(async (tx) => {
      for (let i = 0; i < doomed.length; i += 500) {
        const chunk = doomed.slice(i, i + 500);
        await tx.delete(recordHistory).where(inArray(recordHistory.recordId, chunk));
        await tx.delete(recordComments).where(inArray(recordComments.recordId, chunk));
        await tx.delete(recordFiles).where(inArray(recordFiles.recordId, chunk));
        const gone = await tx
          .delete(records)
          .where(and(eq(records.orgId, cu.org.id), inArray(records.id, chunk)))
          .returning({ id: records.id });
        removed += gone.length;
      }
    });
  }
  await db.update(orgs).set({ settings: sql`coalesce(${orgs.settings}, '{}'::jsonb) - 'sampleData'` }).where(eq(orgs.id, cu.org.id));
  return removed;
}
