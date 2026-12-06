/** Default terms & conditions for quotations. Client-safe. */
import { BUSINESS_PRESETS, type BusinessType } from './business-type';

export interface QuoteTerms {
  /** Days a quotation stays valid; fills Valid Until on new quotations. */
  validityDays: number;
  /** City for the jurisdiction clause, e.g. Chennai. */
  jurisdiction: string;
  /** Standard terms, one per line. */
  terms: string;
}

export const DEFAULT_TERMS_TEXT = [
  'Prices are in Indian Rupees (₹).',
  'GST will be charged as applicable at the time of invoicing.',
  'Payment and delivery as per the terms mentioned above.',
  'Delivery period is from the date of receipt of the purchase order and advance, if any.',
  'Goods once sold will not be taken back or exchanged.',
].join('\n');

/** The suggested terms for what the business sells. */
export const defaultTermsFor = (type: BusinessType | undefined) => (type ? BUSINESS_PRESETS[type].terms.join('\n') : DEFAULT_TERMS_TEXT);

export function quoteTermsOf(saved: Partial<QuoteTerms> | undefined, orgCity: string | null | undefined, type?: BusinessType): QuoteTerms {
  return {
    validityDays: saved?.validityDays && saved.validityDays > 0 ? saved.validityDays : 30,
    jurisdiction: saved?.jurisdiction ?? orgCity ?? '',
    terms: saved?.terms ?? defaultTermsFor(type),
  };
}

/** The numbered terms block printed on a quotation, ending with the validity and jurisdiction clauses. */
export function buildTermsText(t: QuoteTerms): string {
  const lines = t.terms
    .split('\n')
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim())
    .filter(Boolean);
  lines.push(`This quotation is valid for ${t.validityDays} days from the quotation date.`);
  if (t.jurisdiction.trim()) lines.push(`Subject to ${t.jurisdiction.trim()} jurisdiction.`);
  return lines.map((l, i) => `${i + 1}. ${l}`).join('\n');
}
