/**
 * Printed document templates: the ready-made samples, which app each document's templates belong to,
 * and the template a document prints with. Client-safe.
 *
 * Templates are app specific: invoice templates live in Finance, quotation and sales order templates
 * in CRM, purchase order templates in Operations. Each document prints with its active template
 * (chosen org-wide in Settings → object → Templates), else with the Finance settings' standard look.
 */
import type { AppKey } from '@/lib/app-catalog';
import type { OrgSettings, SavedDocTemplate } from '@/lib/db/schema';

export const DOC_TEMPLATE_APP: Record<string, AppKey> = {
  Invoice: 'finance',
  Quotation: 'crm',
  SalesOrder: 'crm',
  PurchaseOrder: 'operations',
};

export const hasDocTemplates = (object: string) => object in DOC_TEMPLATE_APP;

export interface DocSample {
  key: string;
  name: string;
  description: string;
  style: SavedDocTemplate['style'];
  accent: string;
  font: SavedDocTemplate['font'];
  footer?: string;
  recipient?: SavedDocTemplate['recipient'];
}

export const DOC_SAMPLES: DocSample[] = [
  { key: 'classic', name: 'Classic GST', description: 'Clean black and white, as accountants expect. Prints well on any printer.', style: 'classic', accent: '#111827', font: 'sans' },
  { key: 'modern', name: 'Modern band', description: 'Your colour across the top, white text. Stands out in an inbox.', style: 'modern', accent: '#0E7490', font: 'sans' },
  { key: 'elegant', name: 'Elegant serif', description: 'Serif type with a warm accent, for consultants and studios.', style: 'classic', accent: '#7C2D12', font: 'serif' },
  { key: 'bold', name: 'Bold colour', description: 'A strong red band for retail and trade counters.', style: 'modern', accent: '#B91C1C', font: 'sans' },
  { key: 'compact', name: 'Compact', description: 'Smaller type, more lines on a page. For long invoices.', style: 'compact', accent: '#374151', font: 'sans', recipient: { showShipTo: false } },
  { key: 'ledger', name: 'Ledger', description: 'Typewriter figures that line up, for distributors with many items.', style: 'compact', accent: '#1E3A8A', font: 'mono' },
];

/** What the editor works on: a saved template without its id and date. */
export type DocDraft = Omit<SavedDocTemplate, 'id' | 'updatedAt'>;

export function draftFromSample(object: string, key: string, standard?: { logoUrl?: string; footer?: string; signatory?: string }): DocDraft | null {
  const s = DOC_SAMPLES.find((x) => x.key === key);
  if (!s) return null;
  return {
    name: s.name,
    object,
    sample: s.key,
    style: s.style,
    accent: s.accent,
    font: s.font,
    logoUrl: standard?.logoUrl ?? '',
    footer: s.footer ?? standard?.footer ?? '',
    signatory: standard?.signatory ?? '',
    sender: {},
    recipient: { showContact: true, showGstin: true, showShipTo: true, ...(s.recipient ?? {}) },
  };
}

/** The template a document prints with: its active saved template, else null (the standard look). */
export function activeDocTemplate(settings: OrgSettings | null | undefined, object: string): SavedDocTemplate | null {
  const docs = settings?.documents;
  const id = docs?.active?.[object];
  return (id && docs?.templates?.find((t) => t.id === id && t.object === object)) || null;
}

/** "Invoice" → "invoices", for sentences. */
export const DOC_PLURAL: Record<string, string> = { Invoice: 'invoices', Quotation: 'quotations', SalesOrder: 'sales orders', PurchaseOrder: 'purchase orders' };
