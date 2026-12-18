/**
 * Vinnora pricing: a company picks the apps it needs (CRM, Finance, Operations, Marketing, People, Fleet)
 * and a team size. Prices are per company, not per user, so a team can add its field reps and juniors
 * without the bill growing with every login. Apps bought together get a combo discount; paying yearly
 * costs less a month. Client-safe: the pricing page, sign-up, the Plan page and the server-side limit
 * checks all read these numbers. Change them here and every screen follows.
 *
 * Prices are in rupees a month, before 18% GST.
 */
import { APP_CATALOG, APP_KEYS, isAppKey, type AppKey } from './app-catalog';

export const PRODUCT_NAME = 'Vinnora';
export const GST_RATE = 0.18;
export const UPGRADE_URL = 'https://vinnora.com/pricing';
/** Where people write for a suggestion or a demo. */
export const CONTACT_EMAIL = 'contact@vinnora.com';

export type PlanKey = 'starter' | 'growth' | 'scale';
export const PLAN_KEYS: PlanKey[] = ['starter', 'growth', 'scale'];

/** Billing terms. Yearly is paid once a year at the lower monthly rate. */
export const TERMS = [
  { months: 1, label: 'Monthly' },
  { months: 12, label: 'Yearly' },
] as const;
export const TERM_MONTHS: number[] = TERMS.map((t) => t.months);

export interface PlanLimits {
  users: number;
  /** Customers and contacts together. Null = unlimited. */
  contacts: number | null;
  /** Quotations created per calendar month. Null = unlimited. */
  quotesPerMonth: number | null;
}

/** A team size. What it costs depends on the apps chosen (APP_PRICES). */
export interface Plan {
  key: PlanKey;
  name: string;
  tagline: string;
  limits: PlanLimits;
  features: string[];
}

export const PLANS: Record<PlanKey, Plan> = {
  starter: {
    key: 'starter',
    name: 'Starter',
    tagline: 'For solo founders and freelancers',
    limits: { users: 1, contacts: 100, quotesPerMonth: 15 },
    features: ['1 user', 'Up to 100 customers and contacts', '15 GST quotations a month', 'Free forever, no card needed'],
  },
  growth: {
    key: 'growth',
    name: 'Growth',
    tagline: 'For small teams',
    limits: { users: 5, contacts: null, quotesPerMonth: null },
    features: ['Up to 5 users', 'Unlimited customers, contacts and quotations', 'Your own document and email templates', 'Tally and Excel export'],
  },
  scale: {
    key: 'scale',
    name: 'Scale',
    tagline: 'For growing teams with roles',
    limits: { users: 15, contacts: null, quotesPerMonth: null },
    features: ['Up to 15 users', 'Everything in Growth', 'Roles, sharing rules and field security', 'Priority support on WhatsApp'],
  },
};

export const isPlanKey = (k: unknown): k is PlanKey => typeof k === 'string' && (PLAN_KEYS as string[]).includes(k);

interface Rate {
  /** Price a month when billed monthly. */
  monthly: number;
  /** Price a month when billed yearly. */
  yearly: number;
}

/** Each app's price for the whole company, by team size. Starter is free for every app. */
export const APP_PRICES: Record<AppKey, Record<Exclude<PlanKey, 'starter'>, Rate>> = {
  crm: { growth: { monthly: 699, yearly: 499 }, scale: { monthly: 1499, yearly: 1199 } },
  finance: { growth: { monthly: 799, yearly: 599 }, scale: { monthly: 1699, yearly: 1299 } },
  operations: { growth: { monthly: 999, yearly: 749 }, scale: { monthly: 1999, yearly: 1599 } },
  marketing: { growth: { monthly: 599, yearly: 449 }, scale: { monthly: 1299, yearly: 999 } },
  people: { growth: { monthly: 499, yearly: 349 }, scale: { monthly: 1099, yearly: 849 } },
  fleet: { growth: { monthly: 599, yearly: 449 }, scale: { monthly: 1299, yearly: 999 } },
};

export function appRate(app: AppKey, plan: PlanKey): Rate {
  return plan === 'starter' ? { monthly: 0, yearly: 0 } : APP_PRICES[app][plan];
}

/** Apps that cost less together. The best one that fits the chosen apps applies. */
export interface Combo {
  key: string;
  name: string;
  apps: AppKey[];
  /** Off the combined price of the combo's apps. */
  discount: number;
  pitch: string;
  /** Offered as a ready-made bundle at sign-up. */
  featured?: boolean;
}

export const COMBOS: Combo[] = [
  { key: 'make', name: 'Make & Account', apps: ['operations', 'finance'], discount: 0.2, pitch: 'Manufacturers: production and stock with the books and GST invoices that follow.' },
  { key: 'sell', name: 'Sell & Bill', apps: ['crm', 'finance'], discount: 0.15, pitch: 'From enquiry to invoice to payment, in one place.' },
  { key: 'grow', name: 'Find & Win', apps: ['marketing', 'crm'], discount: 0.15, pitch: 'Campaigns that feed enquiries straight to your sales team.' },
  { key: 'fleet-books', name: 'Fleet + Finance', apps: ['fleet', 'finance'], discount: 0.15, pitch: 'Transporters and bus operators: every vehicle\'s trips and costs, with invoices, vendor bills and the books.', featured: true },
  { key: 'make-move', name: 'Manufacturing + Inventory + Fleet', apps: ['operations', 'fleet'], discount: 0.15, pitch: 'Plants that deliver with their own lorries: production and stock in Operations, the vehicles in Fleet.', featured: true },
  { key: 'crm', name: 'CRM (Sales & Service)', apps: ['crm'], discount: 0, pitch: 'Enquiries, quotations, orders and the service after the sale.', featured: true },
  { key: 'suite', name: 'All Apps', apps: [...APP_KEYS], discount: 0.3, pitch: 'Not sure which? Take the whole pack: every app, the whole business on one system.', featured: true },
];

export interface Selection {
  apps: AppKey[];
  plan: PlanKey;
  months: number;
}

export interface QuoteLine {
  app: AppKey;
  /** Per month on the chosen term, before the combo discount. */
  perMonth: number;
  /** Per month if billed monthly. */
  monthly: number;
}

export interface Quote {
  plan: Plan;
  apps: AppKey[];
  months: number;
  termLabel: string;
  lines: QuoteLine[];
  combo: Combo | null;
  /** Per month on the chosen term, before the combo discount. */
  listPerMonth: number;
  /** What the combo takes off a month. */
  comboSaving: number;
  /** Per month on the chosen term, after the combo. */
  perMonth: number;
  /** For the whole term, before GST. */
  total: number;
  /** What the same period would cost paying month by month (combo included). */
  totalIfMonthly: number;
  termSaving: number;
  gst: number;
  totalWithGst: number;
}

function bestCombo(apps: AppKey[], rateOf: (a: AppKey) => number): { combo: Combo | null; saving: number } {
  let best: { combo: Combo | null; saving: number } = { combo: null, saving: 0 };
  for (const c of COMBOS) {
    if (!c.apps.every((a) => apps.includes(a))) continue;
    const saving = Math.round(c.apps.reduce((s, a) => s + rateOf(a), 0) * c.discount);
    if (saving > best.saving) best = { combo: c, saving };
  }
  return best;
}

export function quote(sel: Selection): Quote {
  const plan = PLANS[sel.plan] ?? PLANS.growth;
  const term = TERMS.find((t) => t.months === sel.months) ?? TERMS[1];
  const apps = APP_KEYS.filter((k) => sel.apps.includes(k));
  const yearly = term.months === 12;
  const lines = apps.map((app) => {
    const r = appRate(app, plan.key);
    return { app, perMonth: yearly ? r.yearly : r.monthly, monthly: r.monthly };
  });
  const listPerMonth = lines.reduce((s, l) => s + l.perMonth, 0);
  const { combo, saving } = bestCombo(apps, (a) => lines.find((l) => l.app === a)!.perMonth);
  const perMonth = listPerMonth - saving;
  const monthlyList = lines.reduce((s, l) => s + l.monthly, 0);
  const monthlyCombo = bestCombo(apps, (a) => lines.find((l) => l.app === a)!.monthly).saving;
  const total = perMonth * term.months;
  const totalIfMonthly = (monthlyList - monthlyCombo) * term.months;
  const gst = Math.round(total * GST_RATE);
  return { plan, apps, months: term.months, termLabel: term.label, lines, combo, listPerMonth, comboSaving: saving, perMonth, total, totalIfMonthly, termSaving: totalIfMonthly - total, gst, totalWithGst: total + gst };
}

/** What a year costs less by paying yearly, for these apps on this plan. */
export function yearlySaving(apps: AppKey[], plan: PlanKey): number {
  const y = quote({ apps, plan, months: 12 });
  return y.totalIfMonthly - y.total;
}

/** The biggest yearly discount across apps and plans, in percent. */
export const BEST_YEARLY_DISCOUNT = Math.max(...APP_KEYS.flatMap((a) => (['growth', 'scale'] as const).map((p) => Math.round((1 - APP_PRICES[a][p].yearly / APP_PRICES[a][p].monthly) * 100))));

/** The subscription stored on a workspace (older ones have no apps, or were per user). */
export interface StoredSubscription {
  plan?: string;
  apps?: string[];
  months: number;
  users?: number;
  startedAt: string;
}

/**
 * The plan a workspace is on. Workspaces from before plans existed, and per-user subscriptions
 * from before the switch to company pricing, keep a paid tier big enough for the users they bought.
 */
export function planOf(sub: StoredSubscription | null | undefined): Plan {
  if (sub && isPlanKey(sub.plan)) return PLANS[sub.plan];
  if (sub?.users && sub.users > PLANS.growth.limits.users) return PLANS.scale;
  return PLANS.growth;
}

/** The apps a workspace pays for. Workspaces from before app pricing have them all. */
export function subscribedApps(sub: StoredSubscription | null | undefined): AppKey[] {
  const apps = (sub?.apps ?? []).filter(isAppKey);
  return apps.length ? APP_KEYS.filter((k) => apps.includes(k)) : [...APP_KEYS];
}

/**
 * Whether a workspace may open an app: its own (custom) apps always, standard apps when subscribed.
 * `apiName` is the app record's api name.
 */
export function appSubscribed(sub: StoredSubscription | null | undefined, apiName: string): boolean {
  return !isAppKey(apiName) || subscribedApps(sub).includes(apiName);
}

/** The next plan up, or null on the top plan. */
export function nextPlan(key: PlanKey): Plan | null {
  const i = PLAN_KEYS.indexOf(key);
  return i >= 0 && i < PLAN_KEYS.length - 1 ? PLANS[PLAN_KEYS[i + 1]] : null;
}

/** "₹1,23,456" — Indian digit grouping, no decimals. */
export function rupees(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

export const priceLabel = (n: number) => (n === 0 ? 'Free' : rupees(n));

/** "CRM + Finance". */
export const appsLabel = (apps: AppKey[]) => apps.map((a) => APP_CATALOG[a].name).join(' + ');
