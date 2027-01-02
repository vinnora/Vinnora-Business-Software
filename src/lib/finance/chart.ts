/**
 * The India accounting setup: a chart of accounts, GST taxes, fiscal positions, journals, currencies,
 * payment follow-up levels and analytic plans. Loaded from Settings → Finance; anything with the same
 * code or name is left alone, so it can be loaded again safely. Server-only.
 */
import { sql } from 'drizzle-orm';
import { saveRecord } from '@/lib/data/records';
import { withLock } from '@/lib/db/lock';
import { records } from '@/lib/db/schema';
import { adminContext, rawRecords, type CU } from './system';
import { istDay } from '@/lib/india';

/** Ledger codes the automatic postings use. */
export const ACCOUNT = {
  debtors: '1100',
  bank: '1200',
  cash: '1210',
  inputGst: '1310',
  tdsReceivable: '1320',
  prepaid: '1330',
  inventory: '1400',
  fixedAssets: '1500',
  accumulatedDep: '1590',
  creditors: '2100',
  employeePayable: '2150',
  cgst: '2310',
  sgst: '2311',
  igst: '2312',
  tdsPayable: '2320',
  deferredRevenue: '2400',
  capital: '3000',
  retained: '3100',
  sales: '4000',
  otherIncome: '4100',
  fxGainLoss: '4200',
  roundOff: '4300',
  purchases: '5000',
  cogs: '5100',
  stockAdjust: '5200',
  expenses: '6000',
  depreciation: '6100',
  bankCharges: '6200',
  salaries: '6300',
  employerContributions: '6310',
  salaryPayable: '2160',
  rcmPayable: '2313',
  pfPayable: '2330',
  esiPayable: '2331',
  ptPayable: '2332',
  payrollDeductions: '2340',
} as const;

const LEDGERS: [code: string, name: string, group: string, type: string][] = [
  [ACCOUNT.debtors, 'Sundry Debtors', 'Assets', 'Sundry Debtors'],
  [ACCOUNT.bank, 'Bank Accounts', 'Assets', 'Bank'],
  [ACCOUNT.cash, 'Cash in Hand', 'Assets', 'Cash'],
  [ACCOUNT.inputGst, 'Input GST (ITC)', 'Assets', 'Current Asset'],
  [ACCOUNT.tdsReceivable, 'TDS Receivable', 'Assets', 'Current Asset'],
  [ACCOUNT.prepaid, 'Prepaid Expenses', 'Assets', 'Current Asset'],
  [ACCOUNT.inventory, 'Stock in Hand', 'Assets', 'Current Asset'],
  [ACCOUNT.fixedAssets, 'Fixed Assets', 'Assets', 'Fixed Asset'],
  [ACCOUNT.accumulatedDep, 'Accumulated Depreciation', 'Assets', 'Fixed Asset'],
  [ACCOUNT.creditors, 'Sundry Creditors', 'Liabilities', 'Sundry Creditors'],
  [ACCOUNT.employeePayable, 'Employee Reimbursements Payable', 'Liabilities', 'Current Liability'],
  [ACCOUNT.cgst, 'Output CGST', 'Liabilities', 'Duties & Taxes'],
  [ACCOUNT.sgst, 'Output SGST / UTGST', 'Liabilities', 'Duties & Taxes'],
  [ACCOUNT.igst, 'Output IGST', 'Liabilities', 'Duties & Taxes'],
  [ACCOUNT.rcmPayable, 'GST Payable under Reverse Charge', 'Liabilities', 'Duties & Taxes'],
  [ACCOUNT.tdsPayable, 'TDS Payable', 'Liabilities', 'Duties & Taxes'],
  [ACCOUNT.deferredRevenue, 'Deferred Revenue (Advance from Customers)', 'Liabilities', 'Current Liability'],
  [ACCOUNT.capital, 'Capital Account', 'Equity', 'Capital'],
  [ACCOUNT.retained, 'Retained Earnings', 'Equity', 'Capital'],
  [ACCOUNT.sales, 'Sales', 'Income', 'Sales'],
  [ACCOUNT.otherIncome, 'Other Income', 'Income', 'Other Income'],
  [ACCOUNT.fxGainLoss, 'Exchange Gain / Loss', 'Income', 'Other Income'],
  [ACCOUNT.roundOff, 'Round Off', 'Income', 'Other Income'],
  [ACCOUNT.purchases, 'Purchases & Direct Costs', 'Expenses', 'Direct Expense'],
  [ACCOUNT.cogs, 'Cost of Goods Sold', 'Expenses', 'Direct Expense'],
  [ACCOUNT.stockAdjust, 'Stock Adjustments & Write-offs', 'Expenses', 'Direct Expense'],
  [ACCOUNT.expenses, 'General Expenses', 'Expenses', 'Indirect Expense'],
  [ACCOUNT.depreciation, 'Depreciation', 'Expenses', 'Indirect Expense'],
  [ACCOUNT.bankCharges, 'Bank Charges', 'Expenses', 'Indirect Expense'],
  [ACCOUNT.salaries, 'Salaries & Wages', 'Expenses', 'Indirect Expense'],
  [ACCOUNT.employerContributions, 'Employer PF & ESI Contributions', 'Expenses', 'Indirect Expense'],
  [ACCOUNT.salaryPayable, 'Salaries Payable', 'Liabilities', 'Current Liability'],
  [ACCOUNT.pfPayable, 'Provident Fund Payable', 'Liabilities', 'Duties & Taxes'],
  [ACCOUNT.esiPayable, 'ESI Payable', 'Liabilities', 'Duties & Taxes'],
  [ACCOUNT.ptPayable, 'Professional Tax Payable', 'Liabilities', 'Duties & Taxes'],
  [ACCOUNT.payrollDeductions, 'Other Payroll Deductions Payable', 'Liabilities', 'Current Liability'],
  ['6400', 'Rent', 'Expenses', 'Indirect Expense'],
  ['6500', 'Professional Fees', 'Expenses', 'Indirect Expense'],
];

const TAXES: Record<string, unknown>[] = [
  ...[0, 5, 18, 40].flatMap((r) => [
    { name: `GST ${r}%`, taxType: 'GST', scope: 'Both', computation: 'Group of Taxes', rate: r, children: `CGST ${r / 2}% + SGST ${r / 2}%`, treatment: r ? 'Taxable' : 'Nil Rated', reportBox: 'GSTR-1 B2B / B2C · GSTR-3B 3.1(a)' },
    { name: `IGST ${r}%`, taxType: 'IGST', scope: 'Both', computation: 'Percentage of Price', rate: r, treatment: r ? 'Taxable' : 'Nil Rated', reportBox: 'GSTR-1 B2B / B2CL · GSTR-3B 3.1(a)' },
  ]),
  { name: 'GST 18% (price inclusive)', taxType: 'GST', scope: 'Sales', computation: 'Group of Taxes', rate: 18, children: 'CGST 9% + SGST 9%', priceIncluded: true, treatment: 'Taxable', reportBox: 'GSTR-1 B2C' },
  { name: 'Exempt', taxType: 'GST', scope: 'Both', computation: 'Percentage of Price', rate: 0, treatment: 'Exempt', reportBox: 'GSTR-3B 3.1(c)' },
  { name: 'Export (LUT, zero rated)', taxType: 'IGST', scope: 'Sales', computation: 'Percentage of Price', rate: 0, treatment: 'Zero Rated (Export / SEZ)', reportBox: 'GSTR-1 EXP · GSTR-3B 3.1(b)' },
  { name: 'GST RCM 18%', taxType: 'GST', scope: 'Purchases', computation: 'Percentage of Price', rate: 18, treatment: 'Reverse Charge', reportBox: 'GSTR-3B 3.1(d)' },
];

const POSITIONS = [
  { name: 'Intra-state (CGST + SGST)', applies: 'Same State', taxMapping: 'IGST n% → GST n% (CGST + SGST)' },
  { name: 'Inter-state (IGST)', applies: 'Other State', taxMapping: 'GST n% → IGST n%' },
  { name: 'Export under LUT', applies: 'Export', taxMapping: 'GST n% → Export (LUT, zero rated)\nIGST n% → Export (LUT, zero rated)', accountMapping: 'Sales → Sales (Export)' },
  { name: 'SEZ supply', applies: 'SEZ', taxMapping: 'GST n% → IGST n%' },
  // Chosen on the customer or the invoice by a business that has filed a LUT.
  { name: 'SEZ under LUT', applies: 'SEZ', taxMapping: 'GST n% → SEZ (LUT, zero rated)\nIGST n% → SEZ (LUT, zero rated)', autoApply: false },
];

const JOURNALS = [
  { name: 'Sales', code: 'INV', journalType: 'Sales', account: ACCOUNT.sales },
  { name: 'Purchases', code: 'BILL', journalType: 'Purchase', account: ACCOUNT.purchases },
  { name: 'Bank', code: 'BNK1', journalType: 'Bank', account: ACCOUNT.bank },
  { name: 'Cash', code: 'CSH1', journalType: 'Cash', account: ACCOUNT.cash },
  { name: 'Miscellaneous', code: 'MISC', journalType: 'Miscellaneous', account: '' },
];

const CURRENCIES = [
  { code: 'INR', name: 'Indian Rupee', symbol: '₹', rateToInr: 1, autoUpdate: false },
  { code: 'USD', name: 'US Dollar', symbol: '$', rateToInr: 85, autoUpdate: true },
  { code: 'EUR', name: 'Euro', symbol: '€', rateToInr: 92, autoUpdate: true },
  { code: 'GBP', name: 'British Pound', symbol: '£', rateToInr: 108, autoUpdate: true },
  { code: 'AED', name: 'UAE Dirham', symbol: 'AED', rateToInr: 23, autoUpdate: true },
  { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', rateToInr: 63, autoUpdate: true },
];

const DUNNING = [
  { name: 'Gentle reminder', daysOverdue: 1, channels: 'Email', message: 'Dear {customer},\n\nThis is a friendly reminder that invoice {invoice} for {amount} was due on {dueDate}. You can pay with any UPI app, card or bank transfer here: {payLink}\n\nPlease ignore this if you have already paid.' },
  { name: 'Second reminder', daysOverdue: 15, channels: 'Email;WhatsApp', message: 'Dear {customer},\n\nInvoice {invoice} for {amount} is now {days} days overdue. Please pay at {payLink} or let us know if there is a problem with the invoice.' },
  { name: 'Final notice', daysOverdue: 30, channels: 'Email;WhatsApp', stopCredit: true, message: 'Dear {customer},\n\nInvoice {invoice} for {amount} is {days} days overdue. New orders are on hold until it is paid. Pay now: {payLink}' },
];

const PAYMENT_TERMS = [
  { name: 'Immediate', days: 0 },
  { name: 'Net 7', days: 7 },
  { name: 'Net 15', days: 15 },
  { name: 'Net 30', days: 30 },
  { name: 'Net 45', days: 45 },
  { name: 'Net 60', days: 60 },
  { name: '30 days end of month', days: 30, endOfMonth: true },
  { name: '2% 10, Net 30', days: 30, earlyDiscount: 2, earlyDiscountDays: 10, printNote: '2% discount if paid within 10 days of the invoice date; otherwise due in 30 days.' },
  { name: '50% advance, balance in 30 days', days: 30, advancePercent: 50 },
];

const PLANS = [
  { name: 'Projects', applicability: 'Optional' },
  { name: 'Departments', applicability: 'Optional' },
  { name: 'Branches', applicability: 'Optional' },
];

const byField = async (orgId: string, api: string, field: string) => {
  const rows = await rawRecords(orgId, api, sql`true`);
  return new Map(rows.map((r) => [String(field === 'name' ? r.name : r.data[field] ?? ''), r.id]));
};

/** Loads the setup; returns how many records were added. */
export async function loadIndiaSetup(cu: CU): Promise<number> {
  return withLock(`chart:${cu.org.id}`, () => loadSetup(cu, false));
}

/**
 * Gives a workspace that has no ledgers the standard chart of accounts and journals, so its first
 * invoice is in the books. One that made its own ledgers is left as it is.
 */
export async function ensureChart(cu: CU): Promise<void> {
  if (await hasLedgers(cu.org.id)) return;
  await withLock(`chart:${cu.org.id}`, async () => {
    if (await hasLedgers(cu.org.id)) return;
    await loadSetup((await adminContext(cu.org.id)) ?? cu, true);
  });
}
const hasLedgers = async (orgId: string) => (await rawRecords(orgId, 'LedgerAccount', sql`true`, 1)).length > 0;

async function loadSetup(cu: CU, chartOnly: boolean): Promise<number> {
  const orgId = cu.org.id;
  let added = 0;
  const make = async (api: string, values: Record<string, unknown>) => {
    const r = await saveRecord(cu, api, null, values, { quiet: true, skipDuplicateCheck: true });
    added++;
    return r.id;
  };

  const ledgers = await byField(orgId, 'LedgerAccount', 'code');
  for (const [code, name, accountGroup, accountType] of LEDGERS) {
    if (!ledgers.has(code)) ledgers.set(code, await make('LedgerAccount', { code, name, accountGroup, accountType, isActive: true }));
  }
  const journals = await byField(orgId, 'Journal', 'code');
  for (const j of JOURNALS) {
    if (!journals.has(j.code)) await make('Journal', { name: j.name, code: j.code, journalType: j.journalType, defaultAccount: j.account ? ledgers.get(j.account) : undefined, isActive: true });
  }
  if (chartOnly) return added;
  const taxLedger = (t: Record<string, unknown>) => (t.taxType === 'IGST' ? ACCOUNT.igst : t.treatment === 'Reverse Charge' ? ACCOUNT.rcmPayable : t.scope === 'Purchases' ? ACCOUNT.inputGst : ACCOUNT.cgst);
  const taxes = await byField(orgId, 'Tax', 'name');
  let seq = 1;
  for (const t of TAXES) {
    if (!taxes.has(String(t.name))) await make('Tax', { ...t, sequence: seq, basis: 'Invoice (Accrual)', taxAccount: ledgers.get(taxLedger(t)), isActive: true });
    seq++;
  }
  const positions = await byField(orgId, 'FiscalPosition', 'name');
  for (const p of POSITIONS) if (!positions.has(p.name)) await make('FiscalPosition', { autoApply: true, ...p, isActive: true });
  const currencies = await byField(orgId, 'Currency', 'code');
  for (const c of CURRENCIES) if (!currencies.has(c.code)) await make('Currency', { ...c, rateDate: istDay(), isActive: true });
  const levels = await byField(orgId, 'DunningLevel', 'name');
  for (const d of DUNNING) if (!levels.has(d.name)) await make('DunningLevel', { ...d, notifyOwner: true, isActive: true });
  const terms = await byField(orgId, 'PaymentTerm', 'name');
  for (const t of PAYMENT_TERMS) if (!terms.has(t.name)) await make('PaymentTerm', { ...t, isActive: true });
  const plans = await byField(orgId, 'AnalyticPlan', 'name');
  for (const p of PLANS) if (!plans.has(p.name)) await make('AnalyticPlan', { ...p, isActive: true });
  return added;
}

/**
 * Standard ledgers added to the chart after a workspace loaded it (Exchange Gain / Loss, Round Off…),
 * created when a posting first needs them. Only for workspaces that have the chart.
 */
export async function ensureLedgers(cu: CU, codes: string[]): Promise<void> {
  const have = await ledgerIds(cu.org.id);
  if (!have.has(ACCOUNT.debtors)) return;
  for (const [code, name, accountGroup, accountType] of LEDGERS) {
    if (codes.includes(code) && !have.has(code)) await saveRecord(cu, 'LedgerAccount', null, { code, name, accountGroup, accountType, isActive: true }, { quiet: true, skipDuplicateCheck: true });
  }
}

/** Ledger ids by code, for postings. */
export async function ledgerIds(orgId: string): Promise<Map<string, string>> {
  const rows = await rawRecords(orgId, 'LedgerAccount', sql`${records.data}->>'code' is not null`);
  return new Map(rows.map((r) => [String(r.data.code), r.id]));
}
