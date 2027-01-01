/**
 * Vinnora pricing (from 25 Dec 2026). A company pays by the apps it takes and the logins it needs:
 *
 * - One app alone: the first 2 users free, then per user a month: Finance ₹299; CRM (Sales & Service),
 *   Operations (Inventory & Manufacturing), Marketing and Fleet ₹499.
 * - Any 2 apps: ₹899; any 3 apps: ₹999. The owner's login included; each further login ₹99.
 * - All Apps: ₹1,199 for the whole suite, every login free and People included.
 * - People (HR only): the first 2 users free, then ₹99 per login, alone or on top of the apps above;
 *   free in All Apps. It is never one of a bundle's apps.
 * - A choice that comes to nothing (one app, or People, for up to 2 users) is the free plan, with its caps.
 * - Free: any one app for up to 2 users, with the caps in FREE_LIMITS.
 * - Yearly is paid once a year at 10 months' price: 2 months free.
 * - Founding customers (signed up while the offer is open) and existing customers (workspaces from
 *   before this pricing) get 30% off their first year. See OFFERS.
 *
 * Prices are in rupees a month, before 18% GST. Client-safe: the pricing page, sign-up, the Plan page
 * and the server-side checks all read these numbers. Change them here and every screen follows.
 */
import { APP_CATALOG, APP_KEYS, isAppKey, type AppKey } from './app-catalog';

export const PRODUCT_NAME = 'Vinnora';
export const GST_RATE = 0.18;
/** Service code on Vinnora's own invoices: licensing for the right to use computer software. */
export const SAC_CODE = '997331';
export const UPGRADE_URL = 'https://vinnora.com/pricing';
/** Where people write for a suggestion or a demo. */
export const CONTACT_EMAIL = 'contact@vinnora.com';

/** When this pricing started. Workspaces created before it are existing customers. */
export const PRICING_FROM = '2026-12-25T00:00:00+05:30';

export const PRICES = {
  /** Per user a month beyond the free users, for one app taken alone (People is priced separately). */
  aloneFinance: 299,
  aloneOther: 499,
  /** Users of one app alone, or of People, who pay nothing. */
  freeUsers: 2,
  twoApps: 899,
  threeApps: 999,
  allApps: 1199,
  /** Each login beyond the owner's, on CRM and the 2- and 3-app bundles. */
  extraLogin: 99,
  /** People, per login beyond the free users, except in All Apps. */
  peoplePerLogin: 99,
} as const;

/** What one more user of an app taken alone costs a month, past the free users. */
export const alonePerUser = (app: AppKey) => (app === 'finance' ? PRICES.aloneFinance : PRICES.aloneOther);

/** Months paid for a yearly term. */
export const YEARLY_BILLED_MONTHS = 10;
/** Free trial of a paid plan for new sign-ups, in days. */
export const TRIAL_DAYS = 60;

export type OfferKind = 'founding' | 'existing';
export const OFFERS: Record<OfferKind, { label: string; discount: number; months: number }> = {
  founding: { label: 'Founding customer', discount: 0.3, months: 12 },
  existing: { label: 'Existing customer', discount: 0.3, months: 12 },
};
export const isOfferKind = (k: unknown): k is OfferKind => k === 'founding' || k === 'existing';

/** Billing terms. */
export const TERMS = [
  { months: 1, label: 'Monthly' },
  { months: 12, label: 'Yearly' },
] as const;
export const TERM_MONTHS: number[] = TERMS.map((t) => t.months);

/** starter: the free plan. standard: paid. growth and scale are team-size plans from before this pricing. */
export type PlanKey = 'starter' | 'standard';
export const isPlanKey = (k: unknown): k is PlanKey => k === 'starter' || k === 'standard';
/** Team-size plans sold before this pricing; workspaces on them keep their user limit until they change plan. */
const LEGACY_PLANS: Record<string, { name: string; users: number }> = { growth: { name: 'Growth', users: 5 }, scale: { name: 'Scale', users: 15 } };

export interface PlanLimits {
  /** Active users. Null = unlimited. */
  users: number | null;
  /** Customers and contacts together. Null = unlimited. */
  contacts: number | null;
  /** Quotations created per calendar month. Null = unlimited. */
  quotesPerMonth: number | null;
  /** Apps. Null = as many as paid for. */
  apps: number | null;
}

export const FREE_LIMITS: PlanLimits = { users: 2, contacts: 100, quotesPerMonth: 15, apps: 1 };

export interface Plan {
  key: PlanKey | 'legacy';
  /** "Free", "CRM", "2-App Bundle", "All Apps", or a legacy plan's name. */
  name: string;
  limits: PlanLimits;
}

export type BundleKey = 'free' | 'people' | 'single' | 'two' | 'three' | 'all';

const BUNDLE_NAMES: Record<BundleKey, string> = {
  free: 'Free',
  people: 'People',
  single: 'Single App',
  two: '2-App Bundle',
  three: '3-App Bundle',
  all: 'All Apps',
};

export interface Selection {
  plan: PlanKey;
  apps: AppKey[];
  months: number;
  /** Logins (active users) paid for. All Apps has no limit; this is then just the team size. */
  users: number;
  /** A first-year discount the workspace qualifies for, while it lasts. */
  offer?: OfferKind | null;
}

export interface QuoteLine {
  label: string;
  /** Rupees a month. */
  amount: number;
}

export interface Quote {
  plan: Plan;
  bundle: BundleKey;
  apps: AppKey[];
  users: number;
  months: number;
  termLabel: string;
  lines: QuoteLine[];
  /** Rupees a month, before any discount. */
  perMonth: number;
  /** Months charged for the term: 1, or 10 for a year. */
  billedMonths: number;
  /** The term's price before the offer. */
  list: number;
  offer: OfferKind | null;
  /** What the offer takes off the term. */
  offerSaving: number;
  /** For the whole term, before GST, after the offer. */
  total: number;
  /** What the same 12 months would cost paying monthly (yearly terms only, else equal to list). */
  totalIfMonthly: number;
  termSaving: number;
  gst: number;
  totalWithGst: number;
}

/** Apps that count toward a bundle: everything but People. */
const bundleApps = (apps: AppKey[]) => apps.filter((a) => a !== 'people');

/** The bundle a set of apps falls into. 4 or more bundle apps are priced as All Apps (see normaliseApps). */
export function bundleOf(apps: AppKey[], plan: PlanKey = 'standard'): BundleKey {
  if (plan === 'starter') return 'free';
  const b = bundleApps(apps);
  if (b.length >= 4 || APP_KEYS.every((k) => apps.includes(k))) return 'all';
  if (b.length === 3) return 'three';
  if (b.length === 2) return 'two';
  if (b.length === 1) return 'single';
  return 'people';
}

/** Choosing 4 or more apps besides People costs the same as All Apps, which also brings People and free logins: take All Apps. */
export function normaliseApps(apps: AppKey[]): AppKey[] {
  const picked = APP_KEYS.filter((k) => apps.includes(k));
  return bundleApps(picked).length >= 4 ? [...APP_KEYS] : picked;
}

export function quote(sel: Selection): Quote {
  const term = TERMS.find((t) => t.months === sel.months) ?? TERMS[1];
  const apps = sel.plan === 'starter' ? APP_KEYS.filter((k) => sel.apps.includes(k)).slice(0, 1) : normaliseApps(sel.apps);
  const bundle = bundleOf(apps, sel.plan);
  const users = Math.max(1, Math.floor(sel.users || 1));
  const names = (list: AppKey[]) => list.map((a) => APP_CATALOG[a].name).join(' + ');
  const lines: QuoteLine[] = [];
  const extraLogins = (n: number) => n > 0 && lines.push({ label: `${n} more login${n > 1 ? 's' : ''} × ${rupees(PRICES.extraLogin)}`, amount: n * PRICES.extraLogin });

  switch (bundle) {
    case 'free':
      break;
    case 'all':
      lines.push({ label: `All Apps · every login free, People included`, amount: PRICES.allApps });
      break;
    case 'single': {
      const app = bundleApps(apps)[0];
      const paying = Math.max(0, users - PRICES.freeUsers);
      lines.push({ label: `${APP_CATALOG[app].name} · first ${PRICES.freeUsers} users free${paying ? `, ${paying} × ${rupees(alonePerUser(app))}` : ''}`, amount: paying * alonePerUser(app) });
      break;
    }
    case 'two':
    case 'three':
      lines.push({ label: `${BUNDLE_NAMES[bundle]} (${names(bundleApps(apps))}) · owner’s login included`, amount: bundle === 'two' ? PRICES.twoApps : PRICES.threeApps });
      extraLogins(users - 1);
      break;
    case 'people':
      break;
  }
  if (bundle !== 'all' && bundle !== 'free' && apps.includes('people')) {
    const paying = Math.max(0, users - PRICES.freeUsers);
    lines.push({ label: `People · first ${PRICES.freeUsers} users free${paying ? `, ${paying} × ${rupees(PRICES.peoplePerLogin)}` : ''}`, amount: paying * PRICES.peoplePerLogin });
  }

  const perMonth = lines.reduce((s, l) => s + l.amount, 0);
  const yearly = term.months === 12;
  const billedMonths = yearly ? YEARLY_BILLED_MONTHS : 1;
  const list = perMonth * billedMonths;
  const offer = list > 0 && sel.offer && isOfferKind(sel.offer) ? sel.offer : null;
  const offerSaving = offer ? Math.round(list * OFFERS[offer].discount) : 0;
  const total = list - offerSaving;
  const totalIfMonthly = perMonth * term.months;
  const gst = Math.round(total * GST_RATE);
  const name = bundle === 'single' ? APP_CATALOG[bundleApps(apps)[0]].name : BUNDLE_NAMES[bundle];
  const plan: Plan = { key: sel.plan, name, limits: limitsFor(sel.plan, bundle, users, perMonth) };
  return { plan, bundle, apps, users, months: term.months, termLabel: term.label, lines, perMonth, billedMonths, list, offer, offerSaving, total, totalIfMonthly, termSaving: totalIfMonthly - list, gst, totalWithGst: total + gst };
}

function limitsFor(plan: PlanKey, bundle: BundleKey, users: number, perMonth: number): PlanLimits {
  // Nothing to pay (one app, or People, for up to 2 users) is the free plan, caps included.
  if (plan === 'starter' || perMonth === 0) return FREE_LIMITS;
  return { users: bundle === 'all' ? null : users, contacts: null, quotesPerMonth: null, apps: null };
}

/** The subscription stored on a workspace (older ones have no apps, or were per user). */
export interface StoredSubscription {
  plan?: string;
  apps?: string[];
  months: number;
  users?: number;
  startedAt: string;
}

/**
 * The plan a workspace is on, with its limits. Team-size plans from before this pricing keep their
 * user limit; workspaces from before plans existed get the old Growth limit.
 */
export function planOf(sub: StoredSubscription | null | undefined): Plan {
  if (sub?.plan === 'starter') return { key: 'starter', name: 'Free', limits: FREE_LIMITS };
  if (sub?.plan === 'standard') {
    const apps = subscribedApps(sub);
    const q = quote({ plan: 'standard', apps, months: 1, users: Math.max(1, sub.users ?? 1) });
    return q.plan;
  }
  const legacy = LEGACY_PLANS[sub?.plan ?? ''] ?? (sub?.users && sub.users > 5 ? LEGACY_PLANS.scale : LEGACY_PLANS.growth);
  return { key: 'legacy', name: legacy.name, limits: { users: Math.max(legacy.users, sub?.users ?? 0), contacts: null, quotesPerMonth: null, apps: null } };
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

/** "₹1,23,456" — Indian digit grouping, no decimals. */
export function rupees(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

export const priceLabel = (n: number) => (n === 0 ? 'Free' : rupees(n));

/** "CRM + Finance". */
export const appsLabel = (apps: AppKey[]) => apps.map((a) => APP_CATALOG[a].name).join(' + ');

/** Ready-made picks for sign-up and the pricing page. Any apps can be chosen; these are starting points. */
export interface Bundle {
  key: string;
  name: string;
  apps: AppKey[];
  pitch: string;
}

export const SUGGESTED_BUNDLES: Bundle[] = [
  { key: 'crm', name: 'CRM (Sales & Service)', apps: ['crm'], pitch: 'Enquiries, quotations, orders and the service after the sale.' },
  { key: 'sell', name: 'Sell & Bill', apps: ['crm', 'finance'], pitch: 'From enquiry to invoice to payment, in one place.' },
  { key: 'make', name: 'Make & Account', apps: ['operations', 'finance'], pitch: 'Manufacturers: production and stock with the books and GST invoices that follow.' },
  { key: 'fleet-books', name: 'Fleet + Finance', apps: ['fleet', 'finance'], pitch: 'Transporters and bus operators: every vehicle’s trips and costs, with invoices, vendor bills and the books.' },
  { key: 'make-move', name: 'Make, Account & Move', apps: ['operations', 'finance', 'fleet'], pitch: 'Plants that deliver with their own lorries: production, stock, the books and the vehicles.' },
  { key: 'suite', name: 'All Apps', apps: [...APP_KEYS], pitch: 'The whole business on one system: every app, every login free, People included.' },
];
