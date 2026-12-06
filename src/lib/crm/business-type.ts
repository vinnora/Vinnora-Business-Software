/**
 * "What do you sell?" Goods (traders, manufacturers) or Services (agencies, consultants). The answer
 * sets the deal stages, units, HSN or SAC, and the ready payment, delivery and T&C presets. Client-safe.
 */

export type BusinessType = 'goods' | 'services';
export const BUSINESS_TYPES: BusinessType[] = ['goods', 'services'];

export interface BusinessPreset {
  label: string;
  hint: string;
  /** Deal stages in order. The won stages and Lost come last. */
  stages: { open: string[]; won: string[]; lost: string[] };
  units: string[];
  productType: string;
  taxCode: { label: string; help: string };
  paymentTerms: { values: string[]; default: string };
  /** The Quotation "deliveryTerms" field: freight for goods, billing cycle for services. */
  deliveryTerms: { label: string; values: string[]; default: string };
  /** Standard terms printed on quotations, one per line. */
  terms: string[];
}

export const BUSINESS_PRESETS: Record<BusinessType, BusinessPreset> = {
  goods: {
    label: 'Goods / Products',
    hint: 'Traders, distributors and manufacturers',
    stages: { open: ['New Enquiry', 'Sample / Catalogue Sent', 'Quote Sent'], won: ['PO Received', 'Dispatched'], lost: ['Lost'] },
    units: ['Nos', 'Pcs', 'Kg', 'Gram', 'Tonne', 'Litre', 'Metre', 'Box', 'Set', 'Pair', 'Dozen', 'Bag', 'Roll'],
    productType: 'Goods',
    taxCode: { label: 'HSN Code', help: 'HSN code of the goods: 4, 6 or 8 digits.' },
    paymentTerms: {
      values: ['100% Advance', '50% Advance, 50% on Delivery', 'Against Delivery', 'Net 15 Days', 'Net 30 Days', 'Net 45 Days', 'Net 60 Days'],
      default: '50% Advance, 50% on Delivery',
    },
    deliveryTerms: {
      label: 'Delivery / Freight',
      values: ['Ex-Works', 'FOR Destination', 'Door Delivery (Freight Included)', 'Freight Extra at Actuals', 'Courier Charges Extra'],
      default: 'Ex-Works',
    },
    terms: [
      'Prices are in Indian Rupees (₹). GST will be charged as applicable.',
      'Freight and transport as per the delivery terms above.',
      'Delivery within 15 days of receiving the purchase order and advance, if any.',
      'Warranty: 12 months from the date of supply against manufacturing defects. Damage from misuse is not covered.',
      'Goods once sold will not be taken back or exchanged.',
    ],
  },
  services: {
    label: 'Services / Projects',
    hint: 'Agencies, consultants and service providers',
    stages: { open: ['New Enquiry', 'Discovery Call', 'Proposal Sent', 'Negotiation'], won: ['Onboarding'], lost: ['Lost'] },
    units: ['Hour', 'Day', 'Month', 'Retainer', 'Project', 'Service'],
    productType: 'Service',
    taxCode: { label: 'SAC Code', help: 'SAC code of the service: 6 digits, starting with 99.' },
    paymentTerms: {
      values: ['100% Advance', '50% Advance, 50% on Completion', 'Milestone-based', 'Monthly Retainer, Billed in Advance', 'Net 15 Days', 'Net 30 Days'],
      default: '50% Advance, 50% on Completion',
    },
    deliveryTerms: {
      label: 'Billing Cycle',
      values: ['One-time Project', 'Monthly Retainer', 'Quarterly Retainer', 'Per Milestone', 'Hourly, Billed Monthly'],
      default: 'One-time Project',
    },
    terms: [
      'Scope of work is as described in this proposal. Work outside it will be quoted separately.',
      'Includes up to 2 rounds of revisions per deliverable. Further revisions are billed at the hourly rate.',
      'Retainers are billed monthly in advance, on the 1st of each month.',
      'GST at 18% will be charged extra.',
      'Where TDS is deducted, please share Form 16A each quarter.',
    ],
  },
};

export const isBusinessType = (v: unknown): v is BusinessType => v === 'goods' || v === 'services';

/** HSN is 4, 6 or 8 digits; SAC is 6 digits starting with 99. */
export const isValidTaxCode = (v: string) => /^(\d{4}|\d{6}|\d{8})$/.test(v.replace(/\s/g, ''));
