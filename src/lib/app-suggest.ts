/**
 * Which apps to suggest at sign-up, from what the business wants to manage, its industry and what it
 * sells. Client-safe: the sign-up form shows the suggestion as the person answers.
 */
import type { AppKey } from './app-catalog';

/** "What do you want to manage?" at sign-up. */
export const GOALS = [
  { key: 'sell', label: 'Enquiries, deals and quotations', app: 'crm' },
  { key: 'service', label: 'Customer support and service', app: 'crm' },
  { key: 'books', label: 'Invoicing, accounts and GST', app: 'finance' },
  { key: 'make', label: 'Manufacturing, purchase and stock', app: 'operations' },
  { key: 'market', label: 'Campaigns and promotions', app: 'marketing' },
  { key: 'hr', label: 'Employees, leave and payroll', app: 'people' },
  { key: 'fleet', label: 'Lorries, buses, trips and diesel', app: 'fleet' },
] as const satisfies readonly { key: string; label: string; app: AppKey }[];

export type GoalKey = (typeof GOALS)[number]['key'];
export const GOAL_KEYS: string[] = GOALS.map((g) => g.key);

export interface Suggestion {
  /** The apps to start with. */
  apps: AppKey[];
  /** Worth adding: shown as add-ons with the combo price. */
  addOns: AppKey[];
  reason: string;
}

/** By industry, when the person isn't sure what they need. */
const BY_INDUSTRY: Record<string, { apps: AppKey[]; addOns: AppKey[]; reason: string }> = {
  manufacturing: { apps: ['operations'], addOns: ['finance'], reason: 'Manufacturers run on Operations: purchase, stock, bills of materials and work orders. Add Finance for GST invoices and the books, at the Make & Account combo price.' },
  logistics: { apps: ['fleet'], addOns: ['finance'], reason: 'Fleet tracks every vehicle: trips, diesel, mileage, services and renewals. Add Finance to invoice and get paid.' },
  wholesale: { apps: ['crm', 'finance'], addOns: ['operations'], reason: 'Distributors quote, take orders and invoice: CRM with Finance. Add Operations for stock across warehouses.' },
  retail: { apps: ['crm', 'finance'], addOns: ['marketing'], reason: 'Sell, invoice and get paid with CRM and Finance. Add Marketing for offers on WhatsApp and email.' },
  automobile: { apps: ['crm'], addOns: ['operations'], reason: 'CRM handles enquiries, job cards and service. Add Operations for spares stock.' },
  it: { apps: ['crm'], addOns: ['finance'], reason: 'CRM for deals, projects and support. Add Finance for invoices and subscriptions.' },
  professional: { apps: ['crm'], addOns: ['finance'], reason: 'CRM for clients, projects and timesheets. Add Finance to bill them.' },
  realestate: { apps: ['crm'], addOns: ['finance'], reason: 'CRM for site-visit enquiries, bookings and follow-ups. Add Finance for demand notes and receipts.' },
  healthcare: { apps: ['crm'], addOns: ['marketing'], reason: 'CRM for patient enquiries and appointments. Add Marketing for reminders and campaigns.' },
  education: { apps: ['crm'], addOns: ['marketing'], reason: 'CRM for admission enquiries and counselling. Add Marketing for campaigns.' },
  hospitality: { apps: ['crm'], addOns: ['marketing'], reason: 'CRM for bookings and guests. Add Marketing for offers and surveys.' },
  banking: { apps: ['crm'], addOns: ['finance'], reason: 'CRM for customers, accounts and service requests. Add Finance for the books.' },
  insurance: { apps: ['crm'], addOns: ['marketing'], reason: 'CRM for policies, renewals and claims. Add Marketing for renewal campaigns.' },
};

export function suggestApps(goals: string[], industry: string, sells: string): Suggestion {
  const picked = GOALS.filter((g) => goals.includes(g.key));
  const apps = [...new Set(picked.map((g) => g.app))] as AppKey[];

  if (apps.length === 1 && apps[0] === 'people') {
    return { apps: ['people'], addOns: [], reason: 'Only HR: the People app on its own covers employees, leave, attendance and payroll.' };
  }
  if (apps.length === 1 && apps[0] === 'fleet') {
    return { apps: ['fleet'], addOns: ['people'], reason: 'Fleet on its own covers vehicles, routes, trips, diesel, services and renewals. Add People for crew attendance and payroll.' };
  }
  if (apps.length) {
    const addOns: AppKey[] = [];
    if (apps.includes('operations') && !apps.includes('finance')) addOns.push('finance');
    if (apps.includes('crm') && !apps.includes('finance') && !addOns.includes('finance')) addOns.push('finance');
    if (apps.includes('marketing') && !apps.includes('crm')) addOns.push('crm');
    const reason = apps.includes('operations') && addOns.includes('finance')
      ? 'For what you make and stock, Operations. Finance turns it into GST invoices and accounts, and costs less with it.'
      : addOns.length
        ? 'The apps for what you chose, and one that works best with them.'
        : 'The apps for what you chose.';
    return { apps, addOns, reason };
  }

  const ind = BY_INDUSTRY[industry];
  if (ind) return { apps: [...ind.apps], addOns: [...ind.addOns], reason: ind.reason };
  return sells === 'goods'
    ? { apps: ['crm'], addOns: ['finance', 'operations'], reason: 'CRM to sell. Add Finance for invoicing and Operations for stock.' }
    : { apps: ['crm'], addOns: ['finance'], reason: 'CRM to win and serve clients. Add Finance to bill them.' };
}
