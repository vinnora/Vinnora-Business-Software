/**
 * Building blocks for standard objects: field shapes, helpers and shared groups such as addresses,
 * GST line items and document totals. Used by standard-objects.ts and app-objects.ts.
 */
import { GST_RATE_CHOICES } from '@/lib/gst-rates';
import type { FieldSettings, FilterCondition, PicklistValue } from '@/lib/db/schema';
import type { ElementKey } from '@/lib/elements';
import { STATES } from '@/lib/india';
import type { FieldType } from './field-types';

export interface StdField {
  apiName: string;
  label: string;
  type: FieldType;
  required?: boolean;
  unique?: boolean;
  locked?: boolean;
  settings?: FieldSettings;
  helpText?: string;
}

export interface StdObject {
  apiName: string;
  label: string;
  pluralLabel: string;
  element: ElementKey;
  icon: string;
  description: string;
  nameFieldLabel: string;
  /** Auto-numbered name, e.g. "QTN-{00000}". */
  autoNumber?: string;
  defaultSharing?: 'private' | 'read' | 'readwrite';
  fields: StdField[];
  /** Columns of the default "All" list view. */
  listColumns: string[];
  /** Fields in the record header. */
  highlights: string[];
}

/* ------------------------------------------------------------------ */
/* Field helpers                                                       */
/* ------------------------------------------------------------------ */

export const vals = (...v: string[]): PicklistValue[] => v.map((value) => ({ value }));
export const withDefault = (def: string, ...v: string[]): PicklistValue[] => v.map((value) => ({ value, ...(value === def ? { isDefault: true } : {}) }));

export const text = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'text', ...o });
export const area = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'longtext', ...o });
export const email = (apiName: string, label = 'Email', o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'email', ...o });
export const phone = (apiName: string, label = 'Phone', o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'phone', ...o });
export const url = (apiName: string, label = 'Website', o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'url', ...o });
/** Social media profiles. */
export const social = (): StdField[] => [url('linkedin', 'LinkedIn'), url('instagram', 'Instagram'), url('facebook', 'Facebook')];
export const num = (apiName: string, label: string, scale = 0, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'number', settings: { precision: 18, scale }, ...o });
export const money = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'currency', settings: { precision: 18, scale: 2 }, ...o });
export const pct = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'percent', settings: { precision: 5, scale: 2 }, ...o });
export const check = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'checkbox', settings: { defaultValue: false }, ...o });
export const date = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'date', ...o });
export const dt = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'datetime', ...o });
export const pick = (apiName: string, label: string, values: PicklistValue[], o: Partial<StdField> = {}): StdField => ({
  apiName,
  label,
  type: 'picklist',
  ...o,
  settings: { values, ...(o.settings || {}) },
});
export const multi = (apiName: string, label: string, values: PicklistValue[], o: Partial<StdField> = {}): StdField => ({
  apiName,
  label,
  type: 'multipicklist',
  ...o,
  settings: { values, ...(o.settings || {}) },
});
export const link = (apiName: string, label: string, referenceTo: string, o: Partial<StdField> & { relationshipLabel?: string } = {}): StdField => {
  const { relationshipLabel, ...rest } = o;
  return { apiName, label, type: 'lookup', ...rest, settings: { referenceTo, relationshipLabel, ...(rest.settings || {}) } };
};
export const parent = (apiName: string, label: string, referenceTo: string, relationshipLabel?: string): StdField => ({
  apiName,
  label,
  type: 'masterdetail',
  required: true,
  locked: true,
  settings: { referenceTo, relationshipLabel },
});
export const formula = (apiName: string, label: string, expr: string, returnType: string, o: Partial<StdField> = {}): StdField => ({
  apiName,
  label,
  type: 'formula',
  ...o,
  settings: { formula: expr, returnType, scale: returnType === 'currency' ? 2 : undefined, ...(o.settings || {}) },
});
export const rollup = (
  apiName: string,
  label: string,
  childObject: string,
  relationshipField: string,
  operation: 'count' | 'sum' | 'min' | 'max',
  field?: string,
  returnType = 'currency',
  filters?: FilterCondition[],
): StdField => ({ apiName, label, type: 'rollup', locked: true, settings: { rollup: { childObject, relationshipField, operation, field, ...(filters?.length ? { filters } : {}) }, returnType } });
/** Roll-up filter: only child records whose `field` equals / doesn't equal `value`. */
export const where = (field: string, value: string, operator: FilterCondition['operator'] = 'equals'): FilterCondition => ({ field, operator, value });

export const gstin = (apiName = 'gstin', label = 'GSTIN'): StdField => ({ apiName, label, type: 'gstin' });
export const pan = (apiName = 'pan', label = 'PAN'): StdField => ({ apiName, label, type: 'pan' });
export const pin = (apiName: string, label = 'PIN Code'): StdField => ({ apiName, label, type: 'pincode' });
/** Indian states and UTs, shown with their GST state code: "33 - Tamil Nadu". The stored value is the name. */
export const STATE_VALUES: PicklistValue[] = STATES.map((st) => ({ value: st.name, label: `${st.code} - ${st.name}` }));
export const state = (apiName: string, label = 'State'): StdField => pick(apiName, label, STATE_VALUES, { settings: { restricted: true } });

/** Billing / shipping style address block. */
export const address = (prefix: string, label: string): StdField[] => {
  const l = (part: string) => `${label} ${part}`.trim();
  return [
    area(`${prefix}Street`, l('Street / Building'), { type: 'textarea' }),
    text(`${prefix}Locality`, l('Area / Locality')),
    text(`${prefix}City`, l('City')),
    { ...state(`${prefix}State`, l('State')) },
    pin(`${prefix}Pincode`, l('PIN Code')),
    text(`${prefix}Country`, l('Country'), { settings: { defaultValue: 'India' } }),
  ];
};

export const GST_RATE = pick('gstRate', 'GST Rate (%)', GST_RATE_CHOICES, {
  settings: { restricted: true },
});
/** Ready-made terms; admins can edit the lists in Object Manager. */
export const PAYMENT_TERMS = withDefault('50% Advance, 50% on Delivery', '100% Advance', '50% Advance, 50% on Delivery', 'Against Delivery', 'Net 15 Days', 'Net 30 Days', 'Net 45 Days', 'Net 60 Days');
export const DELIVERY_TERMS = withDefault('Ex-Works', 'Ex-Works', 'FOR Destination', 'Door Delivery (Freight Included)', 'Freight Extra at Actuals', 'Courier Charges Extra');

export const CALL_OUTCOMES = vals('Answered', 'Busy', 'No Answer', 'Call Back Later', 'Switched Off', 'Wrong Number');

export const UNITS = vals('Nos', 'Pcs', 'Kg', 'Gram', 'Litre', 'Metre', 'Box', 'Set', 'Pair', 'Dozen', 'Hour', 'Day', 'Month', 'Service');

/** Shared line-item fields for quotations, orders, invoices and deals. */
export const lineItemFields = (parentObj: string, parentLabel: string, relLabel: string): StdField[] => [
  parent(parentObj === 'Deal' ? 'deal' : parentObj.charAt(0).toLowerCase() + parentObj.slice(1), parentLabel, parentObj, relLabel),
  link('product', 'Product', 'Product', { required: true }),
  text('hsnCode', 'HSN/SAC'),
  num('quantity', 'Quantity', 2, { required: true, settings: { precision: 18, scale: 2, defaultValue: 1 } }),
  pick('unit', 'Unit', UNITS),
  money('unitPrice', 'Rate', { required: true }),
  pct('discount', 'Discount (%)'),
  formula('taxableValue', 'Taxable Value', 'ROUND(quantity * unitPrice * (1 - BLANKVALUE(discount, 0) / 100), 2)', 'currency'),
  GST_RATE,
  formula('taxAmount', 'GST Amount', 'ROUND(taxableValue * VALUE(gstRate) / 100, 2)', 'currency'),
  formula('lineTotal', 'Line Total', 'taxableValue + taxAmount', 'currency'),
  text('description', 'Line Description'),
];

/** Header totals + GST split (intra-state CGST/SGST, inter-state IGST) for a purchase order. Sales documents: saleTotals. */
export const documentTotals = (lineObject: string, relField: string): StdField[] => [
  state('placeOfSupply', 'Place of Supply'),
  rollup('subtotal', 'Taxable Total', lineObject, relField, 'sum', 'taxableValue'),
  rollup('totalTax', 'Total GST', lineObject, relField, 'sum', 'taxAmount'),
  formula('cgst', 'CGST', 'IF(placeOfSupply = $Org.State, ROUND(totalTax / 2, 2), 0)', 'currency'),
  formula('sgst', 'SGST / UTGST', 'IF(placeOfSupply = $Org.State, totalTax - ROUND(totalTax / 2, 2), 0)', 'currency'),
  formula('igst', 'IGST', 'IF(placeOfSupply = $Org.State, 0, totalTax)', 'currency'),
  money('shippingCharges', 'Freight / Other Charges'),
  formula('grandTotal', 'Grand Total', 'subtotal + totalTax + BLANKVALUE(shippingCharges, 0)', 'currency'),
  rollup('lineCount', 'Line Items', lineObject, relField, 'count', undefined, 'number'),
];

/**
 * The GST of a sale. CGST and SGST when the place of supply is our own state, or not known yet on a
 * quotation or order; IGST otherwise, and always for a SEZ or export (igstOnly). Freight is taxed like
 * the goods it goes with: at the average rate of the lines.
 */
const SALE_TAX = '(totalTax + freightTax)';
export const LOCAL_SALE = 'AND(NOT(igstOnly), OR(ISBLANK(placeOfSupply), placeOfSupply = $Org.State))';
export const LOCAL_INVOICE = 'AND(NOT(igstOnly), placeOfSupply = $Org.State)';
export const saleTax = (local: string): Record<string, string> => ({
  cgst: `IF(${local}, ROUND(${SALE_TAX} / 2, 2), 0)`,
  sgst: `IF(${local}, ${SALE_TAX} - ROUND(${SALE_TAX} / 2, 2), 0)`,
  igst: `IF(${local}, 0, ${SALE_TAX})`,
  grandTotal: 'subtotal + totalTax + freightTax + BLANKVALUE(shippingCharges, 0)',
});
export const saleTotals = (lineObject: string, relField: string, formulas: Record<string, string>): StdField[] =>
  documentTotals(lineObject, relField).map((f) => (formulas[f.apiName] ? { ...f, settings: { ...f.settings, formula: formulas[f.apiName] } } : f));

/** Added to quotations, sales orders and invoices. Documents made before have no tick, so their totals stay as they were. */
export const SALE_TAX_FIELDS: StdField[] = [
  check('igstOnly', 'IGST Applies', { locked: true, helpText: 'Set by Vinnora for SEZ customers and exports: IGST is charged even within your state.' }),
  check('freightTaxed', 'GST on Freight', { settings: { defaultValue: true }, helpText: 'Freight charged with goods is taxed at the rate of the goods. Untick only when it is billed as a pure reimbursement.' }),
  formula('freightTax', 'GST on Freight (₹)', 'IF(AND(freightTaxed, subtotal > 0), ROUND(BLANKVALUE(shippingCharges, 0) * totalTax / subtotal, 2), 0)', 'currency', { locked: true }),
];
