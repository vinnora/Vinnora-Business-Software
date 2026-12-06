/**
 * Vinnora CRM plans: priced per company, not per user, so a team can add its field reps and
 * juniors without the bill growing with every login. Client-safe: the pricing page, sign-up,
 * the Plan page and the server-side limit checks all read these numbers. Change them here and
 * every screen follows.
 *
 * Prices are in rupees a month, before 18% GST.
 */

export const PRODUCT_NAME = 'Vinnora CRM';
export const GST_RATE = 0.18;
export const UPGRADE_URL = 'https://vinnora.com/products/vinnora-crm';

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

export interface Plan {
  key: PlanKey;
  name: string;
  tagline: string;
  /** Price a month when billed monthly. */
  monthly: number;
  /** Price a month when billed yearly. */
  yearly: number;
  limits: PlanLimits;
  features: string[];
}

export const PLANS: Record<PlanKey, Plan> = {
  starter: {
    key: 'starter',
    name: 'Starter',
    tagline: 'For solo founders and freelancers',
    monthly: 0,
    yearly: 0,
    limits: { users: 1, contacts: 100, quotesPerMonth: 15 },
    features: ['1 user', 'Up to 100 customers and contacts', '15 GST quotations a month', 'WhatsApp click-to-chat'],
  },
  growth: {
    key: 'growth',
    name: 'Growth',
    tagline: 'For small sales teams',
    monthly: 699,
    yearly: 499,
    limits: { users: 5, contacts: null, quotesPerMonth: null },
    features: ['Up to 5 users', 'Unlimited customers, contacts and quotations', 'Your own quotation terms', 'UPI QR code on quotations', 'Tally and Excel export'],
  },
  scale: {
    key: 'scale',
    name: 'Scale',
    tagline: 'For growing teams with roles',
    monthly: 1499,
    yearly: 1199,
    limits: { users: 15, contacts: null, quotesPerMonth: null },
    features: ['Up to 15 users', 'Everything in Growth', 'Role permissions: hide margins and totals from junior reps', 'Priority support on WhatsApp'],
  },
};

export const isPlanKey = (k: unknown): k is PlanKey => typeof k === 'string' && (PLAN_KEYS as string[]).includes(k);

/** The subscription stored on a workspace, old (per-user) or new (per-plan). */
export interface StoredSubscription {
  plan?: string;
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

export interface Quote {
  plan: Plan;
  months: number;
  termLabel: string;
  /** Per month on the chosen term. */
  perMonth: number;
  /** For the whole term, before GST. */
  total: number;
  /** What the same period would cost paying month by month. */
  totalIfMonthly: number;
  termSaving: number;
  gst: number;
  totalWithGst: number;
}

export function quote(key: PlanKey, months: number): Quote {
  const plan = PLANS[key];
  const term = TERMS.find((t) => t.months === months) ?? TERMS[1];
  const perMonth = term.months === 12 ? plan.yearly : plan.monthly;
  const total = perMonth * term.months;
  const totalIfMonthly = plan.monthly * term.months;
  const gst = Math.round(total * GST_RATE);
  return { plan, months: term.months, termLabel: term.label, perMonth, total, totalIfMonthly, termSaving: totalIfMonthly - total, gst, totalWithGst: total + gst };
}

/** What a year costs less by paying yearly. */
export const yearlySaving = (p: Plan) => (p.monthly - p.yearly) * 12;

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
