/**
 * Income tax on salary and the provident fund, from dated tables: a payslip uses the rules in force in
 * its own period, so recomputing an old month gives what was right then. Pure functions, no database.
 *
 * Rates to confirm with a chartered accountant whenever a table gets a new row: slabs for 2026-27 are
 * those of 2025-26; the PF ceiling of ₹25,000 applies from 17 September 2026 (S.O. 5109(E)).
 */
import { round2 } from '@/lib/finance/system';

/* ------------------------------------------------------------------ */
/* Tax years                                                           */
/* ------------------------------------------------------------------ */

export const yearStart = (day: string) => `${Number(day.slice(5, 7)) >= 4 ? day.slice(0, 4) : Number(day.slice(0, 4)) - 1}-04-01`;
/** '2026-27' for any day of April 2026 to March 2027. */
export const taxYear = (day: string) => {
  const y = Number(yearStart(day).slice(0, 4));
  return `${y}-${String((y + 1) % 100).padStart(2, '0')}`;
};
/** Months from one day's month to another's: 0 in the same month. */
export const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

export type Regime = 'New' | 'Old';
type Slabs = [upTo: number, rate: number][];
interface TaxRules {
  from: string;
  slabs: Slabs;
  standardDeduction: number;
  /** Income up to this pays nothing. `relief`: just above it, tax is never more than the income above it. */
  rebateUpTo: number;
  relief: boolean;
  surcharge: [over: number, rate: number][];
}

const OVER_50_LAKH: [number, number][] = [[5000000, 0.1], [10000000, 0.15], [20000000, 0.25]];
const NEW: TaxRules[] = [
  { from: '2024-04-01', slabs: [[300000, 0], [700000, 0.05], [1000000, 0.1], [1200000, 0.15], [1500000, 0.2], [Infinity, 0.3]], standardDeduction: 75000, rebateUpTo: 700000, relief: true, surcharge: OVER_50_LAKH },
  { from: '2025-04-01', slabs: [[400000, 0], [800000, 0.05], [1200000, 0.1], [1600000, 0.15], [2000000, 0.2], [2400000, 0.25], [Infinity, 0.3]], standardDeduction: 75000, rebateUpTo: 1200000, relief: true, surcharge: OVER_50_LAKH },
];
const OLD: TaxRules[] = [
  { from: '2024-04-01', slabs: [[250000, 0], [500000, 0.05], [1000000, 0.2], [Infinity, 0.3]], standardDeduction: 50000, rebateUpTo: 500000, relief: false, surcharge: [...OVER_50_LAKH, [50000000, 0.37]] },
];
/** The last tax year these tables were checked for. Later payslips use the latest row and say so. */
export const RATES_CHECKED_TO = '2027-03-31';
const CESS = 0.04;

const rulesFor = (regime: Regime, day: string) => {
  const list = regime === 'Old' ? OLD : NEW;
  return [...list].reverse().find((r) => r.from <= day) ?? list[0];
};
export const standardDeduction = (regime: Regime, day: string) => rulesFor(regime, day).standardDeduction;

const onSlabs = (income: number, slabs: Slabs) => {
  let tax = 0;
  let low = 0;
  for (const [high, rate] of slabs) {
    if (income > low) tax += (Math.min(income, high) - low) * rate;
    low = high;
  }
  return tax;
};

/** Income tax for a year on income after every deduction: slabs, rebate, surcharge, each with marginal relief, and cess. */
export function incomeTax(taxable: number, day: string, regime: Regime = 'New', age = 0): number {
  const income = Math.round(Math.max(0, taxable) / 10) * 10;
  const r = rulesFor(regime, day);
  // Old regime: people of 60 and 80 pay nothing on the first ₹3 and ₹5 lakh.
  const slabs: Slabs = regime === 'Old' && age >= 80 ? [[500000, 0], [1000000, 0.2], [Infinity, 0.3]] : regime === 'Old' && age >= 60 ? [[300000, 0], [500000, 0.05], [1000000, 0.2], [Infinity, 0.3]] : r.slabs;
  if (income <= r.rebateUpTo) return 0;
  const base = (x: number) => (r.relief && x > r.rebateUpTo ? Math.min(onSlabs(x, slabs), x - r.rebateUpTo) : onSlabs(x, slabs));
  // Surcharge, with relief: crossing a limit never costs more than the income above it.
  const withSurcharge = (x: number, rates: [number, number][]): number => {
    const top = [...rates].reverse().find(([over]) => x > over);
    if (!top) return base(x);
    const atLimit = withSurcharge(top[0], rates.filter(([over]) => over < top[0]));
    return Math.min(base(x) * (1 + top[1]), atLimit + (x - top[0]));
  };
  return Math.round(withSurcharge(income, r.surcharge) * (1 + CESS));
}

/* ------------------------------------------------------------------ */
/* A year's tax, spread over the months left                           */
/* ------------------------------------------------------------------ */

export interface Declared {
  regime: Regime;
  previousIncome: number;
  previousTds: number;
  section80C: number;
  nps: number;
  health: number;
  homeLoanInterest: number;
  rentPaid: number;
  metro: boolean;
  other: number;
}
export const NOTHING_DECLARED: Declared = { regime: 'New', previousIncome: 0, previousTds: 0, section80C: 0, nps: 0, health: 0, homeLoanInterest: 0, rentPaid: 0, metro: false, other: 0 };

export interface YearPay {
  /** Gross pay and taxable perquisites for the whole year from this employer: paid, this month and expected. */
  income: number;
  basic: number;
  hra: number;
  employeePf: number;
  professionalTax: number;
}

/** What is left to tax after the deductions each regime allows. */
export function taxableIncome(pay: YearPay, d: Declared, day: string): number {
  const income = pay.income + d.previousIncome - standardDeduction(d.regime, day);
  if (d.regime === 'New') return Math.max(0, round2(income));
  const hra = d.rentPaid > 0 ? Math.max(0, Math.min(pay.hra, d.rentPaid - pay.basic * 0.1, pay.basic * (d.metro ? 0.5 : 0.4))) : 0;
  return Math.max(
    0,
    round2(income - hra - Math.min(2500, pay.professionalTax) - Math.min(150000, d.section80C + pay.employeePf) - Math.min(50000, d.nps) - Math.min(100000, d.health) - Math.min(200000, d.homeLoanInterest) - d.other),
  );
}

export interface TdsResult {
  taxable: number;
  annualTax: number;
  /** To deduct this month. */
  month: number;
  noPan: boolean;
}
/** This month's tax: the year's tax less what was already deducted, over this month and the months left. */
export function monthlyTds(pay: YearPay, d: Declared, o: { day: string; deducted: number; monthsLeft: number; hasPan: boolean; age?: number }): TdsResult {
  const taxable = taxableIncome(pay, d, o.day);
  let annualTax = incomeTax(taxable, o.day, d.regime, o.age);
  // Without a PAN: 20%, or the normal tax when that is higher.
  const noPan = !o.hasPan && annualTax > 0;
  if (noPan) annualTax = Math.max(annualTax, Math.round(taxable * 0.2));
  const left = annualTax - d.previousTds - o.deducted;
  return { taxable, annualTax, noPan, month: left > 0 ? Math.round(left / Math.max(1, o.monthsLeft)) : 0 };
}

/* ------------------------------------------------------------------ */
/* Provident fund                                                      */
/* ------------------------------------------------------------------ */

export const PF_CEILINGS: { from: string; ceiling: number }[] = [
  { from: '2014-09-01', ceiling: 15000 },
  { from: '2026-09-17', ceiling: 25000 },
];
const DAY = 86_400_000;
/** The PF wage ceiling for a pay period. A change inside the period counts by the days on each side. */
export function pfCeiling(from: string, to: string): number {
  const at = (d: string) => [...PF_CEILINGS].reverse().find((c) => c.from <= d)?.ceiling ?? PF_CEILINGS[0].ceiling;
  if (at(from) === at(to)) return at(to);
  let sum = 0;
  let days = 0;
  for (let t = Date.parse(from); t <= Date.parse(to); t += DAY, days++) sum += at(new Date(t).toISOString().slice(0, 10));
  return round2(sum / days);
}

export interface Pf {
  employee: number;
  employer: number;
  /** Of the employer's share, what goes to the pension fund (EPS); the rest goes to the provident fund. */
  pension: number;
  /** Employer's insurance (EDLI) and administration charges, on top. */
  charges: number;
  voluntary: number;
}
export function providentFund(basic: number, ceiling: number, o: { pension?: boolean; voluntaryPct?: number } = {}): Pf {
  const wage = Math.min(basic, ceiling);
  const employee = Math.round(wage * 0.12);
  return {
    employee,
    employer: employee,
    pension: o.pension === false ? 0 : Math.round(wage * 0.0833),
    charges: Math.round(wage * 0.005) + Math.round(wage * 0.005),
    voluntary: Math.round((basic * Math.min(88, Math.max(0, o.voluntaryPct ?? 0))) / 100),
  };
}

/** Taxable value of a company car a month: by engine size, more with a chauffeur. Raised from April 2026. */
export function carValue(day: string, engineCc: number, chauffeur: boolean): number {
  const [small, big, driver] = day >= '2026-04-01' ? [5000, 7000, 3000] : [1800, 2400, 900];
  return (engineCc > 1600 ? big : small) + (chauffeur ? driver : 0);
}
