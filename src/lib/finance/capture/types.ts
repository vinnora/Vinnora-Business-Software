/** What was read from one bill, whether from embedded data, the AI or both. */
export interface BillLine {
  description: string | null;
  hsn: string | null;
  quantity: number | null;
  rate: number | null;
  amount: number | null;
  gstRate: number | null;
}

export interface BillRead {
  isBill: boolean;
  isCreditNote?: boolean;
  vendorName: string | null;
  vendorGstin: string | null;
  vendorPan: string | null;
  vendorEmail: string | null;
  vendorPhone: string | null;
  vendorAddress: string | null;
  buyerGstin: string | null;
  invoiceNumber: string | null;
  /** YYYY-MM-DD */
  invoiceDate: string | null;
  dueDate: string | null;
  poNumber: string | null;
  /** ISO code, e.g. INR. */
  currency: string | null;
  taxableAmount: number | null;
  cgst: number | null;
  sgst: number | null;
  igst: number | null;
  cess: number | null;
  /** Total GST when the split isn't known (e-invoice XML). */
  totalTax?: number | null;
  totalAmount: number | null;
  reverseCharge: boolean | null;
  placeOfSupply: string | null;
  expenseHead: string | null;
  tdsSection: string | null;
  lineItems: BillLine[];
  irn: string | null;
  /** 0 to 1: how sure the reader is that the main fields are right. */
  confidence: number | null;
  notes: string | null;
}

export const EMPTY_READ: BillRead = {
  isBill: true,
  vendorName: null,
  vendorGstin: null,
  vendorPan: null,
  vendorEmail: null,
  vendorPhone: null,
  vendorAddress: null,
  buyerGstin: null,
  invoiceNumber: null,
  invoiceDate: null,
  dueDate: null,
  poNumber: null,
  currency: null,
  taxableAmount: null,
  cgst: null,
  sgst: null,
  igst: null,
  cess: null,
  totalAmount: null,
  reverseCharge: null,
  placeOfSupply: null,
  expenseHead: null,
  tdsSection: null,
  lineItems: [],
  irn: null,
  confidence: null,
  notes: null,
};

/** Bill fields compared with what was read, to learn from the user's corrections. */
export const LEARNED_FIELDS = [
  'vendor',
  'vendorInvoiceNo',
  'billDate',
  'dueDate',
  'purchaseOrder',
  'taxableAmount',
  'gstAmount',
  'expenseHead',
  'tdsSection',
  'tdsRate',
  'itcEligible',
  'reverseCharge',
] as const;
export type LearnedField = (typeof LEARNED_FIELDS)[number];

/** Fields that are the vendor's usual classification rather than printed on the bill. */
export const VENDOR_DEFAULTS = ['expenseHead', 'tdsSection', 'tdsRate', 'itcEligible', 'reverseCharge'] as const;

export const FIELD_LABELS: Record<LearnedField, string> = {
  vendor: 'Vendor',
  vendorInvoiceNo: 'Vendor invoice no.',
  billDate: 'Bill date',
  dueDate: 'Due date',
  purchaseOrder: 'Purchase order',
  taxableAmount: 'Taxable value',
  gstAmount: 'GST amount',
  expenseHead: 'Expense head',
  tdsSection: 'TDS section',
  tdsRate: 'TDS rate',
  itcEligible: 'Input tax credit eligible',
  reverseCharge: 'Reverse charge',
};

export const EXPENSE_HEADS = ['Raw Material', 'Trading Goods', 'Services', 'Rent', 'Professional Fees', 'Freight', 'Utilities', 'Repairs', 'Capital Goods', 'Other'];
export const TDS_SECTIONS = ['None', '194C', '194J', '194I', '194H', '194Q'];

/** File types the reader accepts (what the AI can see). */
export const ACCEPTED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const MAX_BILL_BYTES = 10 * 1024 * 1024;
