/**
 * Vendor bill templates: what Vinnora learns about each vendor's bills.
 *
 * When someone edits a bill that was read from a document, the bill is compared with what was read.
 * Each difference is kept as a correction on the vendor's template (Vendor Bill Template object),
 * along with the vendor's usual expense head, TDS and credit terms and the names its bills go by.
 * The next bill from that vendor is read with those corrections in front of the AI, and the usual
 * classification is filled in directly. Server-only.
 */
import { sql } from 'drizzle-orm';
import { saveRecord } from '@/lib/data/records';
import { records } from '@/lib/db/schema';
import { adminContext, isId, isoDay, patchData, rawRecord, rawRecords, str, type CU, type RawRecord } from '@/lib/finance/system';
import type { TemplateHints } from './ai';
import { FIELD_LABELS, LEARNED_FIELDS, VENDOR_DEFAULTS, type BillRead, type LearnedField } from './types';

interface Correction {
  /** The document the bill was read from. */
  doc: string;
  field: LearnedField;
  read: string;
  correct: string;
  at: string;
}

export interface TemplateMemory {
  /** Names and GSTINs this vendor's bills were read as, when someone had to pick the vendor. */
  aliases: { name?: string; gstin?: string }[];
  corrections: Correction[];
  /** The vendor's usual expense head, TDS section and rate, credit and reverse charge. */
  defaults: Partial<Record<(typeof VENDOR_DEFAULTS)[number], unknown>>;
  /** Days from bill date to due date, when the bills don't print it. */
  dueDays?: number;
}

/** What the document recorded about the read, to compare corrections with. */
export interface ReadSnapshot {
  read: BillRead;
  proposed: Record<string, unknown>;
  sources: string[];
}

const MAX_CORRECTIONS = 40;

export interface Template {
  id: string;
  vendor: string;
  instructions: string;
  active: boolean;
  memory: TemplateMemory;
}

const emptyMemory = (): TemplateMemory => ({ aliases: [], corrections: [], defaults: {} });

function parseMemory(v: unknown): TemplateMemory {
  try {
    const m = JSON.parse(String(v || '{}')) as Partial<TemplateMemory>;
    return { aliases: Array.isArray(m.aliases) ? m.aliases : [], corrections: Array.isArray(m.corrections) ? m.corrections : [], defaults: m.defaults ?? {}, dueDays: m.dueDays };
  } catch {
    return emptyMemory();
  }
}

const toTemplate = (r: RawRecord): Template => ({
  id: r.id,
  vendor: str(r.data.vendor),
  instructions: str(r.data.instructions),
  active: r.data.isActive !== false,
  memory: parseMemory(r.data.memory),
});

export async function templateFor(orgId: string, vendorId: string | null): Promise<Template | null> {
  if (!isId(vendorId)) return null;
  const [row] = await rawRecords(orgId, 'BillTemplate', sql`${records.data}->>'vendor' = ${vendorId}`, 1);
  return row ? toTemplate(row) : null;
}

/** A vendor whose template remembers this name or GSTIN. */
export async function vendorByAlias(orgId: string, name: string | null, gstin: string | null): Promise<string | null> {
  const key = normName(name);
  if (!key && !gstin) return null;
  for (const r of await rawRecords(orgId, 'BillTemplate', sql`${records.data}->>'memory' like '%aliases%'`, 2000)) {
    const t = toTemplate(r);
    if (t.memory.aliases.some((a) => (gstin && a.gstin === gstin) || (key && normName(a.name ?? null) === key))) return t.vendor;
  }
  return null;
}

/** "M/s. Sharma Traders Pvt. Ltd." and "SHARMA TRADERS PRIVATE LIMITED" are the same vendor. */
export function normName(name: string | null): string {
  return (name ?? '')
    .toLowerCase()
    .replace(/^m\/s\.?\s*/, '')
    .replace(/\b(private|pvt|limited|ltd|llp|inc|co|company|the|and|&)\b\.?/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export function hintsFor(t: Template | null, vendorName: string): TemplateHints | null {
  if (!t || !t.active) return null;
  const corrections = t.memory.corrections
    // Missing due dates are covered by the vendor's usual credit days.
    .filter((c) => c.field !== 'vendor' && !(VENDOR_DEFAULTS as readonly string[]).includes(c.field) && !(c.field === 'dueDate' && !c.read))
    .slice(-15)
    .map((c) => `${FIELD_LABELS[c.field] ?? c.field}: read "${c.read || '(blank)'}" but the correct value was "${c.correct || '(blank)'}"`);
  if (!t.instructions && !corrections.length) return null;
  return { vendorName, instructions: t.instructions, corrections };
}

/** Fills in what the vendor's bills usually are, where the bill itself doesn't say. */
export function applyTemplate(proposed: Record<string, unknown>, read: BillRead, t: Template | null) {
  if (!t || !t.active) return;
  const d = t.memory.defaults;
  for (const f of VENDOR_DEFAULTS) {
    if (d[f] === undefined) continue;
    // Reverse charge printed on the bill wins over the usual.
    if (f === 'reverseCharge' && read.reverseCharge !== null) continue;
    proposed[f] = d[f];
  }
  if (!proposed.dueDate && proposed.billDate && t.memory.dueDays !== undefined) {
    const due = new Date(`${proposed.billDate}T00:00:00Z`);
    due.setUTCDate(due.getUTCDate() + t.memory.dueDays);
    proposed.dueDate = due.toISOString().slice(0, 10);
  }
}

export async function countBillRead(orgId: string, t: Template, data: Record<string, unknown> | null) {
  await patchData(orgId, t.id, { billsRead: Number(data?.billsRead ?? 0) + 1 });
}

/* ------------------------------------------------------------------ */
/* Learning                                                             */
/* ------------------------------------------------------------------ */

const blank = (v: unknown) => v === null || v === undefined || v === '';

function same(field: LearnedField, a: unknown, b: unknown): boolean {
  if (blank(a) && blank(b)) return true;
  if (field === 'tdsSection' && ((blank(a) && b === 'None') || (a === 'None' && blank(b)))) return true;
  if (typeof a === 'boolean' || typeof b === 'boolean') return Boolean(a) === Boolean(b);
  if (blank(a) || blank(b)) return false;
  const na = Number(a);
  const nb = Number(b);
  if (['taxableAmount', 'gstAmount', 'tdsRate'].includes(field) && Number.isFinite(na) && Number.isFinite(nb)) return Math.abs(na - nb) < 0.005;
  return String(a).trim() === String(b).trim();
}

async function display(orgId: string, field: LearnedField, v: unknown): Promise<string> {
  if (blank(v)) return '';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (field === 'vendor' || field === 'purchaseOrder') {
    const r = await rawRecord(orgId, field === 'vendor' ? 'Vendor' : 'PurchaseOrder', v);
    return r?.name ?? String(v);
  }
  return String(v);
}

function summary(m: TemplateMemory, vendorName: string): string {
  const lines: string[] = [];
  const d = m.defaults;
  const usual = [
    d.expenseHead ? `expense head ${d.expenseHead}` : '',
    d.tdsSection && d.tdsSection !== 'None' ? `TDS ${d.tdsSection}${d.tdsRate ? ` at ${d.tdsRate}%` : ''}` : d.tdsSection === 'None' ? 'no TDS' : '',
    d.itcEligible === false ? 'no input tax credit' : '',
    d.reverseCharge === true ? 'reverse charge' : '',
    m.dueDays !== undefined ? `due ${m.dueDays} days after the bill date` : '',
  ].filter(Boolean);
  if (usual.length) lines.push(`Bills from ${vendorName} are filled in with: ${usual.join(', ')}.`);
  if (m.aliases.length) lines.push(`Also recognised as: ${m.aliases.map((a) => [a.name, a.gstin].filter(Boolean).join(' / ')).join('; ')}.`);
  const fixes = m.corrections.filter((c) => !(VENDOR_DEFAULTS as readonly string[]).includes(c.field) && c.field !== 'vendor');
  if (fixes.length) {
    lines.push('Corrections it reads with:');
    for (const c of fixes.slice(-10)) lines.push(`• ${FIELD_LABELS[c.field]}: "${c.read || '(blank)'}" → "${c.correct || '(blank)'}" (${c.at})`);
  }
  return lines.join('\n') || 'Nothing learnt yet. Edit a bill read from a document and the corrections are learnt here.';
}

/**
 * After someone saves a bill that came from a document: learn the differences from what was read.
 * Re-saving the same bill replaces its earlier corrections, so a value put back is forgotten.
 */
export async function learnFromBill(cu: CU, billId: string, saved: Record<string, unknown>) {
  const orgId = cu.org.id;
  const doc = await rawRecord(orgId, 'CapturedDocument', saved.sourceDocument);
  const vendorId = saved.vendor;
  if (!doc || !isId(vendorId)) return;
  let snap: ReadSnapshot;
  try {
    snap = JSON.parse(String(doc.data.extracted || '')) as ReadSnapshot;
  } catch {
    return;
  }
  if (!snap?.proposed) return;
  const vendor = await rawRecord(orgId, 'Vendor', vendorId);
  const vendorName = vendor?.name ?? 'this vendor';

  let t = await templateFor(orgId, vendorId);
  if (!t) {
    const admin = (await adminContext(orgId)) ?? cu;
    const { id } = await saveRecord(admin, 'BillTemplate', null, { name: `${vendorName} bills`, vendor: vendorId, billsRead: 1 }, { quiet: true, skipDuplicateCheck: true });
    t = { id, vendor: vendorId, instructions: '', active: true, memory: emptyMemory() };
  }
  const m = t.memory;
  const today = isoDay();
  const kept = m.corrections.filter((c) => c.doc !== doc.id);
  const fresh: Correction[] = [];
  for (const f of LEARNED_FIELDS) {
    const was = snap.proposed[f];
    const now = saved[f];
    if (same(f, was, now)) continue;
    fresh.push({ doc: doc.id, field: f, read: await display(orgId, f, was), correct: await display(orgId, f, now), at: today });
  }
  m.corrections = [...kept, ...fresh].slice(-MAX_CORRECTIONS);
  for (const f of VENDOR_DEFAULTS) if (!blank(saved[f])) m.defaults[f] = saved[f];
  if (saved.billDate && saved.dueDate) {
    const days = Math.round((Date.parse(String(saved.dueDate)) - Date.parse(String(saved.billDate))) / 86_400_000);
    if (Number.isFinite(days) && days >= 0 && days <= 365) m.dueDays = days;
  }
  if (snap.proposed.vendor !== vendorId && (snap.read.vendorName || snap.read.vendorGstin)) {
    const alias = { name: snap.read.vendorName ?? undefined, gstin: snap.read.vendorGstin ?? undefined };
    if (!m.aliases.some((a) => a.name === alias.name && a.gstin === alias.gstin)) m.aliases = [...m.aliases, alias].slice(-20);
  }
  await patchData(orgId, t.id, {
    memory: JSON.stringify(m),
    learnt: summary(m, vendorName),
    correctionsLearnt: m.corrections.length,
    ...(fresh.length ? { lastLearntOn: today } : {}),
  });
  if (str(doc.data.vendor) !== vendorId) await patchData(orgId, doc.id, { vendor: vendorId });
}
