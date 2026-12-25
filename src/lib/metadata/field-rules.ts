/**
 * Rules shared by the record form (browser) and the record service (server):
 *
 * - Person names. An object with both a First Name and a Last Name field is a person object (contacts,
 *   enquiries, employees, candidates…, and any custom object given those two fields). Last Name is
 *   required, First Name optional, and the record's name is the two joined: "First Last". Forms and
 *   record pages show First Name and Last Name side by side; lists show the full name.
 * - Copy boxes. A ticked "Mobile is on WhatsApp" copies the mobile number to the WhatsApp number, and
 *   a ticked "Shipping same as Billing" copies the billing address to the shipping address. Unticked,
 *   the target fields are left as they are.
 */
import type { LayoutDefinition } from '@/lib/db/schema';

export const FIRST_NAME = 'firstName';
export const LAST_NAME = 'lastName';
export const SALUTATION = 'salutation';
/** An empty cell beside Salutation, so First Name and Last Name share the row below it. */
export const GAP = '__gap';

/** Standard objects that hold people's names (for system inserts that don't load the metadata). */
export const PERSON_OBJECTS = new Set(['Contact', 'Enquiry', 'Employee', 'Applicant', 'Technician', 'Signer', 'MailingContact']);

/** Whether an object with these field API names is a person object. */
export const isPersonObject = (has: (apiName: string) => boolean) => has(FIRST_NAME) && has(LAST_NAME);

const clean = (v: unknown) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());

/** "First Last", without gaps when First Name is empty. */
export const fullName = (first: unknown, last: unknown) => [clean(first), clean(last)].filter(Boolean).join(' ');

/** A name typed as one piece split into first and last: the last word is the last name. */
export function splitName(full: unknown): { firstName: string; lastName: string } {
  const parts = clean(full).split(' ').filter(Boolean);
  if (!parts.length) return { firstName: '', lastName: '' };
  const lastName = parts.pop()!;
  return { firstName: parts.join(' '), lastName };
}

/**
 * Fills First Name and Last Name from `name` when only a single name was given (imports, web forms,
 * conversions, older records), then makes the name "First Last". `values` is changed in place.
 */
export function applyPersonName(values: Record<string, unknown>, splitFromName: boolean) {
  if (splitFromName && clean(values.name)) {
    const s = splitName(values.name);
    values[FIRST_NAME] = s.firstName || null;
    values[LAST_NAME] = s.lastName;
  }
  if (clean(values[LAST_NAME])) values.name = fullName(values[FIRST_NAME], values[LAST_NAME]);
}

/**
 * The layout as person objects show it: Salutation (when the object has one) on its own row, then First
 * Name and Last Name side by side, at the top of the first two-column section (one is added when there
 * is none). The full name, which is worked out from them, is left off. Renderers add the empty cell
 * beside Salutation with withGap.
 */
export function personLayout(layout: LayoutDefinition): LayoutDefinition {
  const lead = layout.sections.some((s) => s.fields.flat().includes(SALUTATION)) ? [SALUTATION, FIRST_NAME] : [FIRST_NAME];
  const drop = new Set(['name', SALUTATION, FIRST_NAME, LAST_NAME]);
  const sections = layout.sections.map((s) => ({ ...s, fields: s.fields.map((col) => col.filter((api) => !drop.has(api))) }));
  const at = sections.findIndex((s) => s.columns === 2 && s.id !== 'system');
  if (at >= 0) {
    const s = sections[at];
    const cols = s.fields.length >= 2 ? s.fields : [s.fields[0] || [], []];
    sections[at] = { ...s, fields: cols.map((col, i) => (i === 0 ? [...lead, ...col] : i === 1 ? [LAST_NAME, ...col] : col)) };
  } else {
    sections.unshift({ id: 'person-name', label: 'Name', columns: 2, fields: [lead, [LAST_NAME]] });
  }
  return { ...layout, sections };
}

/**
 * Columns of a person section, fields resolved: when Salutation sits above First Name, an empty cell
 * goes beside it so First Name and Last Name line up on the next row.
 */
export function withGap<T extends { apiName: string }>(cols: T[][], gap: T): T[][] {
  if (cols.length < 2 || cols[0][0]?.apiName !== SALUTATION || cols[0][1]?.apiName !== FIRST_NAME || cols[1][0]?.apiName !== LAST_NAME) return cols;
  return [cols[0], [gap, ...cols[1]], ...cols.slice(2)];
}

export const ADDRESS_PARTS = ['Street', 'Locality', 'City', 'State', 'Pincode', 'Country'] as const;

/** A checkbox that, while ticked, keeps target fields equal to source fields. */
export interface CopyRule {
  when: string;
  pairs: [source: string, target: string][];
}

export const COPY_RULES: CopyRule[] = [
  { when: 'whatsappSameAsMobile', pairs: [['mobile', 'whatsapp']] },
  { when: 'shippingSameAsBilling', pairs: ADDRESS_PARTS.map((p): [string, string] => [`billing${p}`, `shipping${p}`]) },
];

/** Server side: copies the values of every ticked copy box. `values` is changed in place. */
export function applyCopyRules(values: Record<string, unknown>, has: (apiName: string) => boolean) {
  for (const r of COPY_RULES) {
    if (!has(r.when) || values[r.when] !== true) continue;
    for (const [src, target] of r.pairs) if (has(src) && has(target)) values[target] = values[src] ?? null;
  }
}
