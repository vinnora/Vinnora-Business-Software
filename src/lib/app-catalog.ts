/**
 * The five Vinnora apps as customers see them on the pricing page, at sign-up and on the Plan page.
 * Client-safe. The app records themselves (tabs, objects) live in src/lib/metadata/standard-objects.ts;
 * the keys here are the same api names.
 */
import type { ElementKey } from '@/lib/elements';

export type AppKey = 'crm' | 'finance' | 'operations' | 'marketing' | 'people';
export const APP_KEYS: AppKey[] = ['crm', 'finance', 'operations', 'marketing', 'people'];
export const isAppKey = (k: unknown): k is AppKey => typeof k === 'string' && (APP_KEYS as string[]).includes(k);

export interface AppInfo {
  key: AppKey;
  name: string;
  /** What it covers, in a few words: "Sales & Service". */
  subtitle: string;
  element: ElementKey;
  summary: string;
  highlights: string[];
}

export const APP_CATALOG: Record<AppKey, AppInfo> = {
  crm: {
    key: 'crm',
    name: 'CRM',
    subtitle: 'Sales & Service',
    element: 'fire',
    summary: 'Enquiry to order and every service after it.',
    highlights: ['Enquiries, deals and follow-ups', 'GST quotations and sales orders', 'Helpdesk with SLAs, AMCs and field visits', 'Live chat, appointments and projects'],
  },
  finance: {
    key: 'finance',
    name: 'Finance',
    subtitle: 'Accounting & Invoicing',
    element: 'tide',
    summary: 'GST invoices, payments and the books behind them.',
    highlights: ['GST invoices, credit notes and e-invoicing', 'UPI and online payments with reminders', 'Vendor bills, bank reconciliation and journals', 'Financial statements, budgets and assets'],
  },
  operations: {
    key: 'operations',
    name: 'Operations',
    subtitle: 'Manufacturing & Inventory',
    element: 'stone',
    summary: 'Purchase, stock, production and dispatch.',
    highlights: ['Purchase orders and vendors', 'Stock across warehouses, lots and barcodes', 'Bills of materials and work orders', 'Maintenance and quality checks'],
  },
  marketing: {
    key: 'marketing',
    name: 'Marketing',
    subtitle: 'Campaigns & Journeys',
    element: 'breeze',
    summary: 'Campaigns that bring in enquiries.',
    highlights: ['Email, SMS and WhatsApp broadcasts', 'Social posts and tracked links', 'Marketing journeys', 'Customer surveys'],
  },
  people: {
    key: 'people',
    name: 'People',
    subtitle: 'HR & Payroll',
    element: 'horizon',
    summary: 'Hire, pay and look after your team.',
    highlights: ['Employees, contracts and org chart', 'Time off and attendance', 'Payroll with PF, ESI, PT and TDS', 'Recruitment and appraisals'],
  },
};

/** "CRM – Sales & Service". */
export const appTitle = (k: AppKey) => `${APP_CATALOG[k].name} – ${APP_CATALOG[k].subtitle}`;

/** Apps from a comma list or array, known ones only, in catalogue order, no repeats. */
export function parseApps(raw: unknown): AppKey[] {
  const list = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const set = new Set(list.map((s) => String(s).trim()));
  return APP_KEYS.filter((k) => set.has(k));
}
