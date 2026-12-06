/**
 * Industries asked for at sign-up. Each one marks the ready-made automations and alert rules that suit
 * it, and may add an industry pack of extra objects (src/lib/metadata/industry-objects.ts). Client-safe.
 */

export const INDUSTRIES = [
  { key: 'manufacturing', label: 'Manufacturing', hint: 'Factories, OEMs, job-work units' },
  { key: 'banking', label: 'Banking & Financial Services', hint: 'Banks, NBFCs, co-operative societies, microfinance' },
  { key: 'insurance', label: 'Insurance', hint: 'Agencies, brokers, insurers' },
  { key: 'retail', label: 'Retail & E-commerce', hint: 'Shops, D2C brands, online sellers' },
  { key: 'wholesale', label: 'Wholesale & Distribution', hint: 'Distributors, stockists, traders' },
  { key: 'it', label: 'IT & Software Services', hint: 'Software, SaaS, IT support' },
  { key: 'healthcare', label: 'Healthcare', hint: 'Hospitals, clinics, diagnostics, pharmacies' },
  { key: 'education', label: 'Education & Coaching', hint: 'Schools, colleges, coaching, ed-tech' },
  { key: 'realestate', label: 'Real Estate & Construction', hint: 'Builders, brokers, contractors' },
  { key: 'hospitality', label: 'Hospitality & Travel', hint: 'Hotels, restaurants, tour operators' },
  { key: 'logistics', label: 'Logistics & Transport', hint: 'Transporters, couriers, warehousing' },
  { key: 'automobile', label: 'Automobile Dealers & Service', hint: 'Dealerships, workshops, spares' },
  { key: 'professional', label: 'Professional Services', hint: 'CA firms, legal, consulting, agencies' },
  { key: 'other', label: 'Other', hint: 'Anything else' },
] as const;

export type IndustryKey = (typeof INDUSTRIES)[number]['key'];

export const INDUSTRY_KEYS: string[] = INDUSTRIES.map((i) => i.key);

export function industryOf(key: string | null | undefined) {
  return INDUSTRIES.find((i) => i.key === key) ?? null;
}
