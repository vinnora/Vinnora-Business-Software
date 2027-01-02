/**
 * Reads a bill (PDF or photo) with Claude: OCR and understanding in one step, returning the fields as
 * JSON that matches a schema. Machine-readable data already found in the file, and what the vendor's
 * template has learnt from past corrections, go into the request so the model follows them.
 *
 * Needs ANTHROPIC_API_KEY on the server. Server-only.
 */
import Anthropic from '@anthropic-ai/sdk';
import { AiLimit, withAi } from '@/lib/ops/usage';
import { pdfPages, type Embedded } from './embedded';
import { EMPTY_READ, EXPENSE_HEADS, TDS_SECTIONS, type BillLine, type BillRead } from './types';

const MODEL = 'claude-opus-5-5';

export const aiConfigured = () => Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);

let client: Anthropic | null = null;
const getClient = () => (client ??= new Anthropic({ maxRetries: 3, timeout: 5 * 60 * 1000 }));

export class ReadError extends Error {}

/** What the vendor's template tells the reader. */
export interface TemplateHints {
  vendorName: string;
  instructions: string;
  /** e.g. 'Vendor invoice no.: read "CH-114" but the correct value was "INV/2291"'. */
  corrections: string[];
}

const str = { anyOf: [{ type: 'string' }, { type: 'null' }] };
const numb = { anyOf: [{ type: 'number' }, { type: 'null' }] };
const bool = { anyOf: [{ type: 'boolean' }, { type: 'null' }] };
const oneOf = (values: string[]) => ({ anyOf: [{ type: 'string', enum: values }, { type: 'null' }] });
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

const SCHEMA = obj({
  isBill: { type: 'boolean', description: 'True for a tax invoice, bill of supply, purchase bill or credit note from a supplier.' },
  isCreditNote: { type: 'boolean' },
  vendorName: { ...str, description: 'The supplier (seller) who issued the bill, as printed.' },
  vendorGstin: { ...str, description: "The supplier's 15-character GSTIN." },
  vendorPan: str,
  vendorEmail: str,
  vendorPhone: str,
  vendorAddress: str,
  buyerGstin: { ...str, description: "The buyer's (bill-to) GSTIN." },
  invoiceNumber: { ...str, description: "The supplier's invoice / bill number exactly as printed." },
  invoiceDate: { ...str, description: 'YYYY-MM-DD' },
  dueDate: { ...str, description: 'YYYY-MM-DD, only if printed or computable from printed credit terms.' },
  poNumber: { ...str, description: 'Our purchase order number, if quoted.' },
  currency: { ...str, description: 'ISO 4217 code; INR for rupees.' },
  taxableAmount: { ...numb, description: 'Total taxable value before GST.' },
  cgst: numb,
  sgst: { ...numb, description: 'SGST or UTGST.' },
  igst: numb,
  cess: numb,
  totalAmount: { ...numb, description: 'Invoice total payable including tax and round-off.' },
  reverseCharge: { ...bool, description: 'Whether the bill says tax is payable on reverse charge.' },
  placeOfSupply: str,
  expenseHead: { ...oneOf(EXPENSE_HEADS), description: 'Best fit for what was bought.' },
  tdsSection: { ...oneOf(TDS_SECTIONS), description: 'Indian TDS section that would apply to this payment, or None.' },
  lineItems: {
    type: 'array',
    items: obj({ description: str, hsn: { ...str, description: 'HSN or SAC code.' }, quantity: numb, rate: numb, amount: numb, gstRate: { ...numb, description: 'GST % for the line.' } }),
  },
  irn: { ...str, description: 'E-invoice IRN (64 hex characters), if printed.' },
  confidence: { type: 'number', description: 'From 0 to 1: how sure you are that vendor, invoice number, date and amounts are right.' },
  notes: { ...str, description: 'Anything unclear, illegible, handwritten or inconsistent that a person should check. Null if nothing.' },
});

const SYSTEM = `You read supplier bills (purchase invoices) for an Indian business's accounts payable and return their details as JSON.

Rules:
- Copy identifiers (invoice number, GSTIN, PAN, IRN, PO number) exactly as printed, character for character. Don't confuse the supplier's invoice number with challan, order, e-way bill or acknowledgement numbers.
- The vendor is the seller who issued the bill, not the buyer it is addressed to.
- Dates as YYYY-MM-DD. Indian bills write dates day first (05/04/2025 is 5 April 2025).
- Amounts as plain numbers in the bill's currency, without commas or symbols. Use null when a value isn't on the bill; never guess figures.
- taxableAmount + cgst + sgst + igst + cess (+ round-off) should equal totalAmount; if the bill's figures don't add up, say so in notes.
- When the user message gives machine-readable data from the file (an e-invoice QR code or embedded invoice XML), it is exact: use those values.
- When it gives what you have learnt about this vendor's bills, follow it.
- Set isBill to false for anything that isn't a supplier bill or credit note (a quotation, delivery challan, purchase order, receipt, statement, or an unrelated document).`;

/** Added to the instructions when an employee submits a receipt for an expense claim. */
const RECEIPT = `

This document was submitted by an employee as the receipt for an expense they want reimbursed: a restaurant or hotel bill, a taxi, fuel, parking or toll receipt, a travel ticket, a shop bill or an online order. Treat it as a bill:
- isBill is true whenever it shows an amount paid; the vendor is the merchant.
- totalAmount is the amount actually paid, including taxes, tips and service charges.
- Use null for anything not printed; small receipts often have no GSTIN or invoice number.`;

/** Each page is paid for; a bill is rarely longer. */
const MAX_PAGES = 20;

export async function readWithAi(
  orgId: string,
  file: { bytes: Buffer; contentType: string; fileName: string },
  embedded: Embedded,
  template?: TemplateHints | null,
  mode: 'bill' | 'receipt' = 'bill',
): Promise<BillRead> {
  const pages = file.contentType === 'application/pdf' ? pdfPages(file.bytes) : 1;
  if (pages > MAX_PAGES) throw new ReadError(`This file has ${pages} pages; ${MAX_PAGES} at most. Upload only the pages of the bill.`);
  const data = file.bytes.toString('base64');
  const source: Anthropic.Beta.BetaContentBlockParam =
    file.contentType === 'application/pdf'
      ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
      : { type: 'image', source: { type: 'base64', media_type: file.contentType as 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif', data } };

  const parts = [mode === 'receipt' ? `Read this expense receipt (file "${file.fileName}").` : `Read this bill (file "${file.fileName}").`];
  const known = Object.entries(embedded.fields).filter(([, v]) => v !== null && v !== undefined);
  if (known.length) parts.push(`Machine-readable data found in the file (${embedded.sources.join(', ')}), exact:\n${JSON.stringify(Object.fromEntries(known), null, 1)}`);
  if (embedded.upi) parts.push(`The bill's UPI payment QR code pays ${embedded.upi.payee}${embedded.upi.name ? ` (${embedded.upi.name})` : ''}${embedded.upi.amount ? `, amount ${embedded.upi.amount}` : ''}.`);
  if (template && (template.instructions || template.corrections.length)) {
    const t = [`What you have learnt about bills from ${template.vendorName}:`];
    if (template.instructions) t.push(`Instructions from the accounts team: ${template.instructions}`);
    if (template.corrections.length) t.push(`Corrections the team made to earlier bills from this vendor (avoid repeating these mistakes):\n${template.corrections.map((c) => `- ${c}`).join('\n')}`);
    parts.push(t.join('\n'));
  }

  let msg: Anthropic.Beta.BetaMessage;
  try {
    msg = await withAi(orgId, () => getClient().beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      // If the model declines, the API retries on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'high', format: { type: 'json_schema', schema: SCHEMA } },
      system: mode === 'receipt' ? SYSTEM + RECEIPT : SYSTEM,
      messages: [{ role: 'user', content: [source, { type: 'text', text: parts.join('\n\n') }] }],
    }));
  } catch (e) {
    if (e instanceof AiLimit) throw new ReadError(e.message);
    if (e instanceof Anthropic.AuthenticationError) throw new ReadError('The AI key on the server was not accepted. Check ANTHROPIC_API_KEY.');
    if (e instanceof Anthropic.RateLimitError) throw new ReadError('The AI service is busy (rate limit). Retry in a few minutes.');
    if (e instanceof Anthropic.BadRequestError) throw new ReadError(`The AI could not open this file: ${e.message.slice(0, 200)}`);
    if (e instanceof Anthropic.APIError) throw new ReadError(`AI service error ${e.status ?? ''}: ${e.message.slice(0, 200)}`);
    throw e;
  }
  if (msg.stop_reason === 'refusal') throw new ReadError('The AI declined to read this file.');
  if (msg.stop_reason === 'max_tokens') throw new ReadError('The bill was too long to read in one go.');
  const text = msg.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new ReadError('The AI reply could not be understood.');
  }
  return normalize(raw);
}

const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v.replace(/,/g, ''))) ? Number(v.replace(/,/g, '')) : null);
const day = (v: unknown) => {
  const t = s(v);
  return t && /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(Date.parse(t)) ? t : null;
};
const upper = (v: unknown) => s(v)?.toUpperCase().replace(/\s+/g, '') ?? null;
const pickOf = (v: unknown, list: string[]) => (typeof v === 'string' && list.includes(v) ? v : null);

export function normalize(raw: Record<string, unknown>): BillRead {
  const lines = Array.isArray(raw.lineItems) ? raw.lineItems : [];
  const conf = n(raw.confidence);
  return {
    ...EMPTY_READ,
    isBill: raw.isBill !== false,
    isCreditNote: raw.isCreditNote === true,
    vendorName: s(raw.vendorName),
    vendorGstin: upper(raw.vendorGstin),
    vendorPan: upper(raw.vendorPan),
    vendorEmail: s(raw.vendorEmail),
    vendorPhone: s(raw.vendorPhone),
    vendorAddress: s(raw.vendorAddress),
    buyerGstin: upper(raw.buyerGstin),
    invoiceNumber: s(raw.invoiceNumber),
    invoiceDate: day(raw.invoiceDate),
    dueDate: day(raw.dueDate),
    poNumber: s(raw.poNumber),
    currency: upper(raw.currency),
    taxableAmount: n(raw.taxableAmount),
    cgst: n(raw.cgst),
    sgst: n(raw.sgst),
    igst: n(raw.igst),
    cess: n(raw.cess),
    totalAmount: n(raw.totalAmount),
    reverseCharge: typeof raw.reverseCharge === 'boolean' ? raw.reverseCharge : null,
    placeOfSupply: s(raw.placeOfSupply),
    expenseHead: pickOf(raw.expenseHead, EXPENSE_HEADS),
    tdsSection: pickOf(raw.tdsSection, TDS_SECTIONS),
    lineItems: lines.slice(0, 200).map((l): BillLine => {
      const r = (l ?? {}) as Record<string, unknown>;
      return { description: s(r.description), hsn: s(r.hsn), quantity: n(r.quantity), rate: n(r.rate), amount: n(r.amount), gstRate: n(r.gstRate) };
    }),
    irn: s(raw.irn),
    confidence: conf === null ? null : Math.max(0, Math.min(1, conf)),
    notes: s(raw.notes),
  };
}
