/**
 * Standard objects shipped with every workspace, grouped by cloud. They are seeded into the metadata
 * tables on sign-up, so admins customise them exactly like their own objects (add fields, change
 * dropdown values, layouts, rules…). Locked fields are the ones the built-in features rely on.
 *
 * Naming: plain Indian business English (Enquiry, Customer, Deal, Quotation, Ticket, Job Card…).
 * API names are camelCase; custom objects/fields the admin creates get a `c_` prefix.
 */
import type { FieldSettings, PicklistValue } from '@/lib/db/schema';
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

const vals = (...v: string[]): PicklistValue[] => v.map((value) => ({ value }));
const withDefault = (def: string, ...v: string[]): PicklistValue[] => v.map((value) => ({ value, ...(value === def ? { isDefault: true } : {}) }));

const text = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'text', ...o });
const area = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'longtext', ...o });
const email = (apiName: string, label = 'Email', o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'email', ...o });
const phone = (apiName: string, label = 'Phone', o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'phone', ...o });
const url = (apiName: string, label = 'Website', o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'url', ...o });
/** Social media profiles. */
const social = (): StdField[] => [url('linkedin', 'LinkedIn'), url('instagram', 'Instagram'), url('facebook', 'Facebook')];
const num = (apiName: string, label: string, scale = 0, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'number', settings: { precision: 18, scale }, ...o });
const money = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'currency', settings: { precision: 18, scale: 2 }, ...o });
const pct = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'percent', settings: { precision: 5, scale: 2 }, ...o });
const check = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'checkbox', settings: { defaultValue: false }, ...o });
const date = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'date', ...o });
const dt = (apiName: string, label: string, o: Partial<StdField> = {}): StdField => ({ apiName, label, type: 'datetime', ...o });
const pick = (apiName: string, label: string, values: PicklistValue[], o: Partial<StdField> = {}): StdField => ({
  apiName,
  label,
  type: 'picklist',
  ...o,
  settings: { values, ...(o.settings || {}) },
});
const multi = (apiName: string, label: string, values: PicklistValue[], o: Partial<StdField> = {}): StdField => ({
  apiName,
  label,
  type: 'multipicklist',
  ...o,
  settings: { values, ...(o.settings || {}) },
});
const link = (apiName: string, label: string, referenceTo: string, o: Partial<StdField> & { relationshipLabel?: string } = {}): StdField => {
  const { relationshipLabel, ...rest } = o;
  return { apiName, label, type: 'lookup', ...rest, settings: { referenceTo, relationshipLabel, ...(rest.settings || {}) } };
};
const parent = (apiName: string, label: string, referenceTo: string, relationshipLabel?: string): StdField => ({
  apiName,
  label,
  type: 'masterdetail',
  required: true,
  locked: true,
  settings: { referenceTo, relationshipLabel },
});
const formula = (apiName: string, label: string, expr: string, returnType: string, o: Partial<StdField> = {}): StdField => ({
  apiName,
  label,
  type: 'formula',
  ...o,
  settings: { formula: expr, returnType, scale: returnType === 'currency' ? 2 : undefined, ...(o.settings || {}) },
});
const rollup = (
  apiName: string,
  label: string,
  childObject: string,
  relationshipField: string,
  operation: 'count' | 'sum' | 'min' | 'max',
  field?: string,
  returnType = 'currency',
): StdField => ({ apiName, label, type: 'rollup', locked: true, settings: { rollup: { childObject, relationshipField, operation, field }, returnType } });

const gstin = (apiName = 'gstin', label = 'GSTIN'): StdField => ({ apiName, label, type: 'gstin' });
const pan = (apiName = 'pan', label = 'PAN'): StdField => ({ apiName, label, type: 'pan' });
const pin = (apiName: string, label = 'PIN Code'): StdField => ({ apiName, label, type: 'pincode' });
/** Indian states and UTs, shown with their GST state code: "33 - Tamil Nadu". The stored value is the name. */
const STATE_VALUES: PicklistValue[] = STATES.map((st) => ({ value: st.name, label: `${st.code} - ${st.name}` }));
const state = (apiName: string, label = 'State'): StdField => pick(apiName, label, STATE_VALUES, { settings: { restricted: true } });

/** Billing / shipping style address block. */
const address = (prefix: string, label: string): StdField[] => [
  area(`${prefix}Street`, `${label} Street / Building`, { type: 'textarea' }),
  text(`${prefix}Locality`, `${label} Area / Locality`),
  text(`${prefix}City`, `${label} City`),
  { ...state(`${prefix}State`, `${label} State`) },
  pin(`${prefix}Pincode`, `${label} PIN Code`),
  text(`${prefix}Country`, `${label} Country`, { settings: { defaultValue: 'India' } }),
];

const GST_RATE = pick('gstRate', 'GST Rate (%)', withDefault('18', '0', '0.25', '3', '5', '12', '18', '28'), {
  settings: { restricted: true },
});
/** Ready-made terms; admins can edit the lists in Object Manager. */
export const PAYMENT_TERMS = withDefault('50% Advance, 50% on Delivery', '100% Advance', '50% Advance, 50% on Delivery', 'Against Delivery', 'Net 15 Days', 'Net 30 Days', 'Net 45 Days', 'Net 60 Days');
export const DELIVERY_TERMS = withDefault('Ex-Works', 'Ex-Works', 'FOR Destination', 'Door Delivery (Freight Included)', 'Freight Extra at Actuals', 'Courier Charges Extra');

export const CALL_OUTCOMES = vals('Answered', 'Busy', 'No Answer', 'Call Back Later', 'Switched Off', 'Wrong Number');

const UNITS = vals('Nos', 'Pcs', 'Kg', 'Gram', 'Litre', 'Metre', 'Box', 'Set', 'Pair', 'Dozen', 'Hour', 'Day', 'Month', 'Service');

/** Shared line-item fields for quotations, orders, invoices and deals. */
const lineItemFields = (parentObj: string, parentLabel: string, relLabel: string): StdField[] => [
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

/** Header totals + GST split (intra-state CGST/SGST, inter-state IGST) for a document with lines. */
const documentTotals = (lineObject: string, relField: string): StdField[] => [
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

/* ------------------------------------------------------------------ */
/* Shared (all clouds)                                                 */
/* ------------------------------------------------------------------ */

const shared: StdObject[] = [
  {
    apiName: 'Customer',
    label: 'Customer',
    pluralLabel: 'Customers',
    element: 'core',
    icon: 'building',
    description: 'Companies and individuals you do business with: buyers, dealers, distributors and partners.',
    nameFieldLabel: 'Customer Name',
    fields: [
      pick('customerType', 'Customer Type', vals('Prospect', 'Customer', 'Dealer', 'Distributor', 'Partner', 'Competitor', 'Other')),
      pick('industry', 'Industry', vals('Manufacturing', 'Retail', 'Wholesale & Distribution', 'IT & Software', 'Healthcare', 'Education', 'Real Estate & Construction', 'Banking & Finance', 'Hospitality', 'Logistics', 'Agriculture', 'Textiles', 'Automobile', 'Pharma', 'FMCG', 'Government', 'Other')),
      link('parentCustomer', 'Parent Customer', 'Customer', { relationshipLabel: 'Branches & Subsidiaries' }),
      phone('phone'),
      email('email'),
      url('website'),
      ...social(),
      gstin(),
      pan(),
      text('udyam', 'MSME / Udyam No.', { helpText: 'Udyam Registration Number, e.g. UDYAM-TN-02-0012345.' }),
      pick('gstRegistration', 'GST Status', [
        { value: 'Regular', label: 'Registered', isDefault: true },
        { value: 'Composition', label: 'Composition' },
        { value: 'Unregistered', label: 'Unregistered' },
        { value: 'Consumer', label: 'Consumer (B2C)' },
        { value: 'Overseas', label: 'Overseas' },
        { value: 'SEZ', label: 'SEZ' },
      ]),
      ...address('billing', 'Billing'),
      ...address('shipping', 'Shipping'),
      money('annualTurnover', 'Annual Turnover'),
      num('employees', 'Employees'),
      pick('rating', 'Rating', vals('Hot', 'Warm', 'Cold')),
      num('creditDays', 'Credit Period (Days)'),
      money('creditLimit', 'Credit Limit'),
      pick('source', 'Source', vals('Website', 'Referral', 'Trade Show', 'IndiaMART', 'JustDial', 'TradeIndia', 'Cold Call', 'WhatsApp', 'Social Media', 'Partner', 'Other')),
      area('description', 'Description'),
    ],
    listColumns: ['name', 'customerType', 'billingCity', 'billingState', 'phone', 'ownerId'],
    highlights: ['customerType', 'phone', 'billingCity', 'gstin'],
  },
  {
    apiName: 'Contact',
    label: 'Contact',
    pluralLabel: 'Contacts',
    element: 'core',
    icon: 'user',
    description: 'People at your customers: decision makers, buyers, accounts and site contacts.',
    nameFieldLabel: 'Full Name',
    fields: [
      pick('salutation', 'Salutation', vals('Mr.', 'Ms.', 'Mrs.', 'Dr.', 'Prof.')),
      text('firstName', 'First Name'),
      text('lastName', 'Last Name', { required: true }),
      link('customer', 'Customer', 'Customer', { relationshipLabel: 'Contacts' }),
      text('designation', 'Designation'),
      text('department', 'Department'),
      phone('mobile', 'Mobile'),
      check('whatsappSameAsMobile', 'Mobile is on WhatsApp', { settings: { defaultValue: true } }),
      phone('whatsapp', 'WhatsApp Number', { helpText: 'Only when it is different from the mobile number.' }),
      phone('phone', 'Office Phone'),
      check('whatsappOptIn', 'WhatsApp Opt-in'),
      email('email'),
      check('emailOptOut', 'Email Opt-out'),
      ...social(),
      link('reportsTo', 'Reports To', 'Contact', { relationshipLabel: 'Direct Reports' }),
      date('birthday', 'Birthday'),
      date('anniversary', 'Anniversary'),
      pick('preferredLanguage', 'Preferred Language', vals('English', 'Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Marathi', 'Gujarati', 'Bengali', 'Punjabi', 'Odia')),
      ...address('mailing', 'Mailing'),
      area('description', 'Description'),
    ],
    listColumns: ['name', 'customer', 'designation', 'mobile', 'email', 'ownerId'],
    highlights: ['customer', 'designation', 'mobile', 'email'],
  },
  {
    apiName: 'Product',
    label: 'Product',
    pluralLabel: 'Products',
    element: 'core',
    icon: 'package',
    description: 'Goods and services you sell or make, with HSN/SAC codes and GST rates.',
    nameFieldLabel: 'Product Name',
    defaultSharing: 'read',
    fields: [
      text('sku', 'Item Code / SKU', { unique: true }),
      pick('productType', 'Type', withDefault('Goods', 'Goods', 'Service')),
      pick('category', 'Category', vals('Finished Goods', 'Raw Material', 'Spare Part', 'Consumable', 'Service', 'Subscription', 'AMC')),
      text('brand', 'Brand'),
      text('hsnCode', 'HSN/SAC Code', { helpText: 'HSN for goods, SAC for services. Printed on GST invoices.' }),
      GST_RATE,
      pick('unit', 'Unit', UNITS),
      money('mrp', 'MRP'),
      money('listPrice', 'Standard Price'),
      money('costPrice', 'Cost Price'),
      check('isActive', 'Active', { settings: { defaultValue: true } }),
      num('stockOnHand', 'Stock on Hand', 2),
      num('reorderLevel', 'Reorder Level', 2),
      num('warrantyMonths', 'Warranty (Months)'),
      area('description', 'Description'),
    ],
    listColumns: ['name', 'sku', 'category', 'hsnCode', 'gstRate', 'listPrice', 'isActive'],
    highlights: ['sku', 'listPrice', 'gstRate', 'stockOnHand'],
  },
  {
    apiName: 'PriceList',
    label: 'Price List',
    pluralLabel: 'Price Lists',
    element: 'core',
    icon: 'tag',
    description: 'Separate prices for channels and regions: dealer, distributor, retail, export.',
    nameFieldLabel: 'Price List Name',
    defaultSharing: 'read',
    fields: [
      check('isStandard', 'Standard Price List'),
      check('isActive', 'Active', { settings: { defaultValue: true } }),
      pick('channel', 'Channel', vals('Retail', 'Dealer', 'Distributor', 'Online', 'Export', 'Institutional')),
      date('validFrom', 'Valid From'),
      date('validTo', 'Valid To'),
      area('description', 'Description'),
    ],
    listColumns: ['name', 'channel', 'isActive', 'validFrom', 'validTo'],
    highlights: ['channel', 'isActive', 'validFrom', 'validTo'],
  },
  {
    apiName: 'PriceListItem',
    label: 'Price List Item',
    pluralLabel: 'Price List Items',
    element: 'core',
    icon: 'tag',
    description: 'The price of one product in one price list.',
    nameFieldLabel: 'Item',
    autoNumber: 'PLI-{00000}',
    defaultSharing: 'read',
    fields: [
      parent('priceList', 'Price List', 'PriceList', 'Prices'),
      link('product', 'Product', 'Product', { required: true, relationshipLabel: 'Price List Entries' }),
      money('unitPrice', 'Price', { required: true }),
      num('minQuantity', 'Minimum Quantity', 2),
      check('isActive', 'Active', { settings: { defaultValue: true } }),
    ],
    listColumns: ['name', 'priceList', 'product', 'unitPrice', 'isActive'],
    highlights: ['priceList', 'product', 'unitPrice'],
  },
  {
    apiName: 'FollowUp',
    label: 'Follow-up',
    pluralLabel: 'Follow-ups',
    element: 'core',
    icon: 'check',
    description: 'To-dos and calls to make: what needs doing, by whom and by when.',
    nameFieldLabel: 'Subject',
    defaultSharing: 'private',
    fields: [
      pick('type', 'Type', withDefault('Call', 'Call', 'Email', 'WhatsApp', 'Visit', 'To-do', 'Payment Follow-up')),
      pick('callOutcome', 'Call Outcome', CALL_OUTCOMES),
      pick('status', 'Status', withDefault('Open', 'Open', 'In Progress', 'Completed', 'Cancelled'), { required: true, locked: true }),
      pick('priority', 'Priority', withDefault('Normal', 'High', 'Normal', 'Low')),
      date('dueDate', 'Due Date'),
      dt('reminderAt', 'Reminder'),
      text('relatedObject', 'Related To (Object)', { locked: true }),
      text('relatedId', 'Related To (Record)', { locked: true }),
      link('contact', 'Contact', 'Contact', { relationshipLabel: 'Follow-ups' }),
      area('comments', 'Comments'),
    ],
    listColumns: ['name', 'type', 'status', 'priority', 'dueDate', 'ownerId'],
    highlights: ['status', 'priority', 'dueDate'],
  },
  {
    apiName: 'Meeting',
    label: 'Meeting',
    pluralLabel: 'Meetings',
    element: 'core',
    icon: 'calendar',
    description: 'Meetings, demos and site visits on the calendar.',
    nameFieldLabel: 'Subject',
    defaultSharing: 'private',
    fields: [
      dt('startAt', 'Start', { required: true }),
      dt('endAt', 'End', { required: true }),
      check('allDay', 'All Day'),
      pick('mode', 'Mode', vals('In Person', 'Video Call', 'Phone')),
      text('location', 'Location'),
      text('relatedObject', 'Related To (Object)', { locked: true }),
      text('relatedId', 'Related To (Record)', { locked: true }),
      link('contact', 'Contact', 'Contact', { relationshipLabel: 'Meetings' }),
      area('agenda', 'Agenda'),
      area('minutes', 'Minutes of Meeting'),
    ],
    listColumns: ['name', 'startAt', 'endAt', 'mode', 'location', 'ownerId'],
    highlights: ['startAt', 'endAt', 'mode', 'location'],
  },
];

/* ------------------------------------------------------------------ */
/* Sales (Fire)                                                        */
/* ------------------------------------------------------------------ */

const sales: StdObject[] = [
  {
    apiName: 'Enquiry',
    label: 'Enquiry',
    pluralLabel: 'Enquiries',
    element: 'fire',
    icon: 'spark',
    description: 'New interest from a prospective buyer, before it is qualified.',
    nameFieldLabel: 'Full Name',
    fields: [
      pick('salutation', 'Salutation', vals('Mr.', 'Ms.', 'Mrs.', 'Dr.', 'Prof.')),
      text('firstName', 'First Name'),
      text('lastName', 'Last Name', { required: true }),
      text('company', 'Company', { required: true }),
      text('designation', 'Designation'),
      phone('mobile', 'Mobile'),
      check('whatsappSameAsMobile', 'Mobile is on WhatsApp', { settings: { defaultValue: true } }),
      phone('whatsapp', 'WhatsApp Number', { helpText: 'Only when it is different from the mobile number.' }),
      email('email'),
      url('linkedin', 'LinkedIn'),
      check('whatsappOptIn', 'WhatsApp Opt-in'),
      check('emailOptOut', 'Email Opt-out'),
      pick('status', 'Status', withDefault('New', 'New', 'Contacted', 'Qualified', 'Not Interested', 'Converted'), { required: true, locked: true }),
      pick('source', 'Enquiry Source', vals('Website', 'Referral', 'Walk-in', 'Trade Show', 'IndiaMART', 'JustDial', 'TradeIndia', 'Cold Call', 'WhatsApp', 'Social Media', 'Campaign', 'Partner', 'Other')),
      pick('rating', 'Rating', vals('Hot', 'Warm', 'Cold')),
      num('score', 'Lead Score', 0, { locked: true, helpText: 'Worked out automatically from 0 to 100: contact details, source, expected value and follow-ups done. Sets the rating when lead scoring is on.' }),
      pick('industry', 'Industry', vals('Manufacturing', 'Retail', 'Wholesale & Distribution', 'IT & Software', 'Healthcare', 'Education', 'Real Estate & Construction', 'Banking & Finance', 'Hospitality', 'Logistics', 'Agriculture', 'Other')),
      text('requirement', 'Requirement'),
      money('expectedValue', 'Expected Value'),
      text('city', 'City'),
      state('state'),
      pin('pincode'),
      gstin(),
      check('isConverted', 'Converted', { locked: true }),
      link('convertedCustomer', 'Converted Customer', 'Customer', { locked: true, relationshipLabel: 'Converted Enquiries' }),
      link('convertedContact', 'Converted Contact', 'Contact', { locked: true, relationshipLabel: 'Converted Enquiries' }),
      link('convertedDeal', 'Converted Deal', 'Deal', { locked: true, relationshipLabel: 'Converted Enquiries' }),
      area('description', 'Notes'),
    ],
    listColumns: ['name', 'company', 'mobile', 'status', 'score', 'source', 'city', 'ownerId'],
    highlights: ['company', 'status', 'score', 'mobile'],
  },
  {
    apiName: 'Deal',
    label: 'Deal',
    pluralLabel: 'Deals',
    element: 'fire',
    icon: 'handshake',
    description: 'A potential sale you are working to win, tracked stage by stage.',
    nameFieldLabel: 'Deal Name',
    fields: [
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'Deals' }),
      link('primaryContact', 'Primary Contact', 'Contact', { relationshipLabel: 'Deals' }),
      pick('stage', 'Stage', withDefault('New Enquiry', 'New Enquiry', 'Follow-up', 'Quote Sent', 'Negotiation', 'Won', 'Lost'), {
        required: true,
        locked: true,
      }),
      pct('probability', 'Probability (%)'),
      money('amount', 'Amount'),
      date('closeDate', 'Expected Closing Date', { required: true }),
      pick('dealType', 'Deal Type', vals('New Business', 'Repeat Order', 'Upsell', 'Renewal', 'AMC')),
      pick('forecastCategory', 'Forecast Category', withDefault('Pipeline', 'Pipeline', 'Best Case', 'Commit', 'Closed', 'Omitted')),
      pick('source', 'Source', vals('Website', 'Referral', 'Walk-in', 'Trade Show', 'IndiaMART', 'JustDial', 'Cold Call', 'WhatsApp', 'Campaign', 'Partner', 'Other')),
      link('priceList', 'Price List', 'PriceList'),
      text('competitor', 'Main Competitor'),
      pick('lossReason', 'Loss Reason', vals('Price', 'Competitor', 'No Budget', 'No Decision', 'Product Fit', 'Timing', 'Other')),
      text('nextStep', 'Next Step'),
      rollup('productTotal', 'Products Total', 'DealProduct', 'deal', 'sum', 'lineTotal'),
      area('description', 'Description'),
    ],
    listColumns: ['name', 'customer', 'stage', 'amount', 'closeDate', 'ownerId'],
    highlights: ['customer', 'stage', 'amount', 'closeDate'],
  },
  {
    apiName: 'DealProduct',
    label: 'Deal Product',
    pluralLabel: 'Deal Products',
    element: 'fire',
    icon: 'package',
    description: 'Products and quantities on a deal.',
    nameFieldLabel: 'Line',
    autoNumber: 'DP-{000000}',
    fields: lineItemFields('Deal', 'Deal', 'Products'),
    listColumns: ['name', 'deal', 'product', 'quantity', 'unitPrice', 'lineTotal'],
    highlights: ['product', 'quantity', 'lineTotal'],
  },
  {
    apiName: 'Quotation',
    label: 'Quotation',
    pluralLabel: 'Quotations',
    element: 'fire',
    icon: 'file',
    description: 'A priced offer with GST, sent to the customer for approval.',
    nameFieldLabel: 'Quotation No.',
    autoNumber: 'QTN-{00000}',
    fields: [
      text('subject', 'Subject'),
      link('deal', 'Deal', 'Deal', { relationshipLabel: 'Quotations' }),
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'Quotations' }),
      link('contact', 'Contact', 'Contact', { relationshipLabel: 'Quotations' }),
      pick('status', 'Status', withDefault('Draft', 'Draft', 'Sent', 'Accepted', 'Rejected', 'Expired'), { required: true, locked: true }),
      date('quoteDate', 'Quotation Date', { required: true }),
      date('validUntil', 'Valid Until'),
      link('priceList', 'Price List', 'PriceList'),
      ...documentTotals('QuotationLine', 'quotation'),
      pick('paymentTerms', 'Payment Terms', PAYMENT_TERMS),
      pick('deliveryTerms', 'Delivery / Freight', DELIVERY_TERMS),
      area('termsAndConditions', 'Terms & Conditions', { helpText: 'Filled in from Settings → Quotation Terms on new quotations.' }),
      ...address('billing', 'Bill To'),
      ...address('shipping', 'Ship To'),
    ],
    listColumns: ['name', 'customer', 'status', 'quoteDate', 'grandTotal', 'ownerId'],
    highlights: ['customer', 'status', 'grandTotal', 'validUntil'],
  },
  {
    apiName: 'QuotationLine',
    label: 'Quotation Line',
    pluralLabel: 'Quotation Lines',
    element: 'fire',
    icon: 'package',
    description: 'A product line on a quotation.',
    nameFieldLabel: 'Line',
    autoNumber: 'QL-{000000}',
    fields: lineItemFields('Quotation', 'Quotation', 'Line Items'),
    listColumns: ['name', 'quotation', 'product', 'quantity', 'unitPrice', 'lineTotal'],
    highlights: ['product', 'quantity', 'lineTotal'],
  },
  {
    apiName: 'SalesOrder',
    label: 'Sales Order',
    pluralLabel: 'Sales Orders',
    element: 'fire',
    icon: 'cart',
    description: 'A confirmed order to deliver, from a won deal, a quotation or the online store.',
    nameFieldLabel: 'Order No.',
    autoNumber: 'SO-{00000}',
    fields: [
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'Sales Orders' }),
      link('contact', 'Contact', 'Contact', { relationshipLabel: 'Sales Orders' }),
      link('deal', 'Deal', 'Deal', { relationshipLabel: 'Sales Orders' }),
      link('quotation', 'Quotation', 'Quotation', { relationshipLabel: 'Sales Orders' }),
      link('agreement', 'Agreement', 'Agreement', { relationshipLabel: 'Sales Orders' }),
      text('customerPoNumber', 'Customer PO No.'),
      date('customerPoDate', 'Customer PO Date'),
      date('orderDate', 'Order Date', { required: true }),
      date('expectedDelivery', 'Expected Delivery'),
      pick('status', 'Status', withDefault('Draft', 'Draft', 'Confirmed', 'In Production', 'Ready to Dispatch', 'Partially Dispatched', 'Dispatched', 'Delivered', 'Cancelled'), {
        required: true,
        locked: true,
      }),
      pick('channel', 'Channel', withDefault('Direct', 'Direct', 'Dealer', 'Online Store', 'Marketplace', 'Phone', 'WhatsApp')),
      ...documentTotals('SalesOrderLine', 'salesOrder'),
      pick('paymentStatus', 'Payment Status', withDefault('Unpaid', 'Unpaid', 'Partially Paid', 'Paid', 'Refunded')),
      ...address('billing', 'Bill To'),
      ...address('shipping', 'Ship To'),
      area('notes', 'Notes'),
    ],
    listColumns: ['name', 'customer', 'status', 'orderDate', 'grandTotal', 'paymentStatus'],
    highlights: ['customer', 'status', 'grandTotal', 'paymentStatus'],
  },
  {
    apiName: 'SalesOrderLine',
    label: 'Sales Order Line',
    pluralLabel: 'Sales Order Lines',
    element: 'fire',
    icon: 'package',
    description: 'A product line on a sales order.',
    nameFieldLabel: 'Line',
    autoNumber: 'SOL-{000000}',
    fields: [...lineItemFields('SalesOrder', 'Sales Order', 'Line Items'), num('dispatchedQty', 'Dispatched Qty', 2)],
    listColumns: ['name', 'salesOrder', 'product', 'quantity', 'dispatchedQty', 'lineTotal'],
    highlights: ['product', 'quantity', 'lineTotal'],
  },
  {
    apiName: 'Invoice',
    label: 'Invoice',
    pluralLabel: 'Invoices',
    element: 'fire',
    icon: 'receipt',
    description: 'GST tax invoice raised against an order.',
    nameFieldLabel: 'Invoice No.',
    autoNumber: 'INV-{00000}',
    fields: [
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'Invoices' }),
      link('salesOrder', 'Sales Order', 'SalesOrder', { relationshipLabel: 'Invoices' }),
      link('quotation', 'Quotation', 'Quotation', { relationshipLabel: 'Invoices' }),
      date('invoiceDate', 'Invoice Date', { required: true }),
      date('dueDate', 'Due Date'),
      pick('invoiceType', 'Invoice Type', withDefault('Tax Invoice', 'Tax Invoice', 'Bill of Supply', 'Export Invoice', 'Proforma')),
      pick('status', 'Status', withDefault('Draft', 'Draft', 'Issued', 'Partially Paid', 'Paid', 'Overdue', 'Cancelled'), { required: true, locked: true }),
      gstin('customerGstin', 'Customer GSTIN'),
      check('reverseCharge', 'Reverse Charge'),
      text('eWayBillNo', 'E-way Bill No.'),
      text('irn', 'IRN (e-Invoice)'),
      ...documentTotals('InvoiceLine', 'invoice'),
      rollup('amountReceived', 'Amount Received', 'Payment', 'invoice', 'sum', 'amount'),
      rollup('tdsDeducted', 'TDS Deducted', 'Payment', 'invoice', 'sum', 'tdsDeducted'),
      formula('balanceDue', 'Balance Due', 'grandTotal - BLANKVALUE(amountReceived, 0) - BLANKVALUE(tdsDeducted, 0)', 'currency', {
        helpText: 'Grand total less payments received and TDS deducted by the customer.',
      }),
      formula('paymentStatus', 'Payment Status', 'IF(BLANKVALUE(amountReceived, 0) + BLANKVALUE(tdsDeducted, 0) >= grandTotal, "Paid", IF(BLANKVALUE(amountReceived, 0) + BLANKVALUE(tdsDeducted, 0) > 0, "Partially Paid", "Unpaid"))', 'text'),
      ...address('billing', 'Bill To'),
      ...address('shipping', 'Ship To'),
    ],
    listColumns: ['name', 'customer', 'invoiceDate', 'status', 'grandTotal', 'balanceDue', 'paymentStatus'],
    highlights: ['customer', 'status', 'grandTotal', 'paymentStatus'],
  },
  {
    apiName: 'InvoiceLine',
    label: 'Invoice Line',
    pluralLabel: 'Invoice Lines',
    element: 'fire',
    icon: 'package',
    description: 'A product line on an invoice.',
    nameFieldLabel: 'Line',
    autoNumber: 'IL-{000000}',
    fields: lineItemFields('Invoice', 'Invoice', 'Line Items'),
    listColumns: ['name', 'invoice', 'product', 'quantity', 'unitPrice', 'lineTotal'],
    highlights: ['product', 'quantity', 'lineTotal'],
  },
  {
    apiName: 'Payment',
    label: 'Payment',
    pluralLabel: 'Payments',
    element: 'fire',
    icon: 'wallet',
    description: 'Money received from a customer against an invoice.',
    nameFieldLabel: 'Receipt No.',
    autoNumber: 'RCPT-{00000}',
    fields: [
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'Payments' }),
      link('invoice', 'Invoice', 'Invoice', { relationshipLabel: 'Payments' }),
      date('paymentDate', 'Payment Date', { required: true }),
      money('amount', 'Amount', { required: true }),
      pick('mode', 'Payment Mode', withDefault('UPI', 'UPI', 'NEFT / RTGS', 'IMPS', 'Cheque', 'Cash', 'Card', 'Payment Gateway', 'Demand Draft')),
      text('reference', 'UTR / Cheque No.'),
      money('tdsDeducted', 'TDS Deducted', { helpText: 'Tax the customer deducted at source (often 2% or 10% for services). It counts towards the invoice, so it is not shown as pending.' }),
      pick('status', 'Status', withDefault('Received', 'Received', 'Cleared', 'Bounced', 'Refunded')),
      area('notes', 'Notes'),
    ],
    listColumns: ['name', 'customer', 'invoice', 'paymentDate', 'amount', 'mode'],
    highlights: ['customer', 'amount', 'mode', 'paymentDate'],
  },
  {
    apiName: 'Agreement',
    label: 'Agreement',
    pluralLabel: 'Agreements',
    element: 'fire',
    icon: 'scroll',
    description: 'Contracts and rate agreements with a customer: start, end, value and renewal.',
    nameFieldLabel: 'Agreement No.',
    autoNumber: 'AGR-{00000}',
    fields: [
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'Agreements' }),
      pick('agreementType', 'Type', vals('Rate Contract', 'Supply Agreement', 'Service Agreement', 'NDA', 'Dealer Agreement', 'Other')),
      pick('status', 'Status', withDefault('Draft', 'Draft', 'In Approval', 'Active', 'Expired', 'Terminated'), { required: true, locked: true }),
      date('startDate', 'Start Date', { required: true }),
      num('termMonths', 'Term (Months)'),
      formula('endDate', 'End Date', 'ADDMONTHS(startDate, termMonths)', 'date'),
      money('contractValue', 'Contract Value'),
      num('renewalReminderDays', 'Remind Before Expiry (Days)'),
      area('specialTerms', 'Special Terms'),
    ],
    listColumns: ['name', 'customer', 'agreementType', 'status', 'startDate', 'endDate'],
    highlights: ['customer', 'status', 'startDate', 'endDate'],
  },
  {
    apiName: 'SalesTarget',
    label: 'Sales Target',
    pluralLabel: 'Sales Targets',
    element: 'fire',
    icon: 'target',
    description: 'Monthly / quarterly targets for each salesperson, compared with won deals.',
    nameFieldLabel: 'Target',
    autoNumber: 'TGT-{0000}',
    fields: [
      link('salesperson', 'Salesperson', 'User', { required: true }),
      pick('period', 'Period', withDefault('Monthly', 'Monthly', 'Quarterly', 'Half-yearly', 'Yearly')),
      date('periodStart', 'Period Start', { required: true }),
      date('periodEnd', 'Period End', { required: true }),
      money('targetAmount', 'Target Amount', { required: true }),
      num('targetUnits', 'Target Units'),
    ],
    listColumns: ['name', 'salesperson', 'period', 'periodStart', 'targetAmount'],
    highlights: ['salesperson', 'period', 'targetAmount'],
  },
];

/* ------------------------------------------------------------------ */
/* Service (Water)                                                       */
/* ------------------------------------------------------------------ */

const service: StdObject[] = [
  {
    apiName: 'Ticket',
    label: 'Ticket',
    pluralLabel: 'Tickets',
    element: 'fire',
    icon: 'lifebuoy',
    description: 'A customer complaint, question or service request, tracked until resolved.',
    nameFieldLabel: 'Ticket No.',
    autoNumber: 'TKT-{000000}',
    fields: [
      text('subject', 'Subject', { required: true }),
      link('customer', 'Customer', 'Customer', { relationshipLabel: 'Tickets' }),
      link('contact', 'Contact', 'Contact', { relationshipLabel: 'Tickets' }),
      link('installedProduct', 'Installed Product', 'InstalledProduct', { relationshipLabel: 'Tickets' }),
      link('serviceContract', 'AMC / Warranty', 'ServiceContract', { relationshipLabel: 'Tickets' }),
      pick('status', 'Status', withDefault('New', 'New', 'Assigned', 'In Progress', 'Waiting on Customer', 'Escalated', 'Resolved', 'Closed'), {
        required: true,
        locked: true,
      }),
      pick('priority', 'Priority', withDefault('Medium', 'Low', 'Medium', 'High', 'Critical'), { required: true }),
      pick('ticketType', 'Type', vals('Complaint', 'Query', 'Service Request', 'Installation', 'Breakdown', 'Return / Replacement', 'Feedback')),
      pick('channel', 'Channel', withDefault('Phone', 'Phone', 'Email', 'WhatsApp', 'Web Form', 'Walk-in', 'Chat', 'Social Media')),
      pick('reason', 'Reason', vals('Product Defect', 'Installation Issue', 'Usage Help', 'Delivery Delay', 'Billing', 'Damaged in Transit', 'Other')),
      area('description', 'Description', { type: 'longtext' }),
      dt('firstResponseDue', 'First Response Due', { locked: true }),
      dt('resolutionDue', 'Resolution Due', { locked: true }),
      check('slaBreached', 'SLA Breached', { locked: true }),
      dt('resolvedAt', 'Resolved On'),
      area('resolution', 'Resolution'),
      pick('satisfaction', 'Customer Rating', vals('5 - Excellent', '4 - Good', '3 - Average', '2 - Poor', '1 - Very Poor')),
      link('parentTicket', 'Parent Ticket', 'Ticket', { relationshipLabel: 'Related Tickets' }),
    ],
    listColumns: ['name', 'subject', 'customer', 'status', 'priority', 'ownerId'],
    highlights: ['status', 'priority', 'customer', 'resolutionDue'],
  },
  {
    apiName: 'HelpArticle',
    label: 'Help Article',
    pluralLabel: 'Help Articles',
    element: 'fire',
    icon: 'book',
    description: 'Answers and how-tos for agents and customers.',
    nameFieldLabel: 'Title',
    defaultSharing: 'read',
    fields: [
      pick('category', 'Category', vals('Installation', 'Troubleshooting', 'Usage', 'Warranty', 'Billing', 'FAQ')),
      pick('status', 'Status', withDefault('Draft', 'Draft', 'Published', 'Archived'), { locked: true }),
      check('isPublic', 'Visible to Customers'),
      text('summary', 'Summary'),
      { apiName: 'body', label: 'Article', type: 'richtext' },
      pick('language', 'Language', withDefault('English', 'English', 'Hindi', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Marathi', 'Gujarati', 'Bengali')),
      num('helpfulCount', 'Marked Helpful'),
    ],
    listColumns: ['name', 'category', 'status', 'isPublic', 'updatedAt'],
    highlights: ['category', 'status', 'isPublic'],
  },
  {
    apiName: 'InstalledProduct',
    label: 'Installed Product',
    pluralLabel: 'Installed Products',
    element: 'fire',
    icon: 'cpu',
    description: 'A product unit at a customer site, with serial number and warranty.',
    nameFieldLabel: 'Installed Product',
    fields: [
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'Installed Products' }),
      link('product', 'Product', 'Product', { required: true, relationshipLabel: 'Installed Units' }),
      link('contact', 'Site Contact', 'Contact'),
      text('serialNumber', 'Serial Number', { unique: true }),
      date('purchaseDate', 'Purchase Date'),
      date('installationDate', 'Installation Date'),
      date('warrantyEnd', 'Warranty Ends'),
      pick('status', 'Status', withDefault('Installed', 'Shipped', 'Installed', 'Under Repair', 'Replaced', 'Scrapped')),
      area('siteAddress', 'Site Address', { type: 'textarea' }),
      { apiName: 'location', label: 'Site Location', type: 'geolocation' },
    ],
    listColumns: ['name', 'customer', 'product', 'serialNumber', 'warrantyEnd', 'status'],
    highlights: ['customer', 'product', 'serialNumber', 'warrantyEnd'],
  },
  {
    apiName: 'ServiceContract',
    label: 'AMC / Warranty',
    pluralLabel: 'AMCs & Warranties',
    element: 'fire',
    icon: 'shield',
    description: 'Annual maintenance contracts and warranties: what is covered and the response times promised.',
    nameFieldLabel: 'Contract No.',
    autoNumber: 'AMC-{00000}',
    fields: [
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'AMCs & Warranties' }),
      pick('contractType', 'Type', withDefault('AMC', 'Warranty', 'Extended Warranty', 'AMC', 'Comprehensive AMC', 'Non-comprehensive AMC')),
      date('startDate', 'Start Date', { required: true }),
      date('endDate', 'End Date', { required: true }),
      money('contractValue', 'Contract Value'),
      num('visitsIncluded', 'Preventive Visits Included'),
      num('responseHours', 'Response Time (Hours)'),
      num('resolutionHours', 'Resolution Time (Hours)'),
      pick('coverage', 'Coverage', vals('Business Hours (Mon–Sat)', '24x7', 'Business Hours (Mon–Fri)')),
      pick('status', 'Status', withDefault('Active', 'Draft', 'Active', 'Expired', 'Cancelled'), { locked: true }),
      area('coverageNotes', 'What is Covered'),
    ],
    listColumns: ['name', 'customer', 'contractType', 'startDate', 'endDate', 'status'],
    highlights: ['customer', 'contractType', 'endDate', 'status'],
  },
  {
    apiName: 'JobCard',
    label: 'Job Card',
    pluralLabel: 'Job Cards',
    element: 'fire',
    icon: 'wrench',
    description: 'Field or workshop work to fix, install or maintain a product.',
    nameFieldLabel: 'Job Card No.',
    autoNumber: 'JC-{00000}',
    fields: [
      text('subject', 'Subject', { required: true }),
      link('ticket', 'Ticket', 'Ticket', { relationshipLabel: 'Job Cards' }),
      link('customer', 'Customer', 'Customer', { required: true, relationshipLabel: 'Job Cards' }),
      link('installedProduct', 'Installed Product', 'InstalledProduct', { relationshipLabel: 'Job Cards' }),
      pick('workType', 'Work Type', vals('Installation', 'Repair', 'Preventive Maintenance', 'Inspection', 'Replacement', 'Demo')),
      pick('status', 'Status', withDefault('New', 'New', 'Scheduled', 'In Progress', 'On Hold', 'Completed', 'Cancelled'), { locked: true }),
      pick('priority', 'Priority', withDefault('Medium', 'Low', 'Medium', 'High', 'Critical')),
      check('chargeable', 'Chargeable'),
      money('serviceCharge', 'Service Charge'),
      money('partsCost', 'Parts Cost'),
      area('workDone', 'Work Done'),
      area('siteAddress', 'Site Address', { type: 'textarea' }),
      pin('sitePincode', 'Site PIN Code'),
    ],
    listColumns: ['name', 'subject', 'customer', 'workType', 'status', 'ownerId'],
    highlights: ['customer', 'workType', 'status', 'priority'],
  },
  {
    apiName: 'Visit',
    label: 'Visit',
    pluralLabel: 'Visits',
    element: 'fire',
    icon: 'map-pin',
    description: 'A scheduled appointment for a technician at the customer site.',
    nameFieldLabel: 'Visit No.',
    autoNumber: 'VST-{00000}',
    fields: [
      link('jobCard', 'Job Card', 'JobCard', { required: true, relationshipLabel: 'Visits' }),
      link('technician', 'Technician', 'Technician', { relationshipLabel: 'Visits' }),
      dt('scheduledStart', 'Scheduled Start', { required: true }),
      dt('scheduledEnd', 'Scheduled End'),
      dt('checkInAt', 'Checked In'),
      dt('checkOutAt', 'Checked Out'),
      pick('status', 'Status', withDefault('Scheduled', 'Scheduled', 'Travelling', 'On Site', 'Completed', 'Cannot Complete', 'Cancelled'), { locked: true }),
      { apiName: 'checkInLocation', label: 'Check-in Location', type: 'geolocation' },
      text('customerSignature', 'Customer Signed By'),
      area('notes', 'Notes'),
    ],
    listColumns: ['name', 'jobCard', 'technician', 'scheduledStart', 'status'],
    highlights: ['technician', 'scheduledStart', 'status'],
  },
  {
    apiName: 'Technician',
    label: 'Technician',
    pluralLabel: 'Technicians',
    element: 'fire',
    icon: 'hard-hat',
    description: 'Field engineers and service partners who can be sent on visits.',
    nameFieldLabel: 'Technician Name',
    fields: [
      link('user', 'User', 'User'),
      phone('mobile', 'Mobile'),
      multi('skills', 'Skills', vals('Installation', 'Electrical', 'Mechanical', 'Electronics', 'Plumbing', 'HVAC', 'Software', 'Civil')),
      multi('serviceAreas', 'Service Areas (PIN Codes / Cities)', []),
      check('isActive', 'Active', { settings: { defaultValue: true } }),
      check('isPartner', 'Service Partner (not employee)'),
      { apiName: 'baseLocation', label: 'Base Location', type: 'geolocation' },
    ],
    listColumns: ['name', 'mobile', 'skills', 'isActive', 'isPartner'],
    highlights: ['mobile', 'skills', 'isActive'],
  },
  {
    apiName: 'SlaPolicy',
    label: 'SLA Policy',
    pluralLabel: 'SLA Policies',
    element: 'fire',
    icon: 'clock',
    description: 'Response and resolution times by ticket priority.',
    nameFieldLabel: 'Policy Name',
    defaultSharing: 'read',
    fields: [
      pick('priority', 'Applies to Priority', vals('Low', 'Medium', 'High', 'Critical'), { required: true }),
      num('firstResponseHours', 'First Response (Hours)', 1, { required: true }),
      num('resolutionHours', 'Resolution (Hours)', 1, { required: true }),
      check('businessHoursOnly', 'Count Business Hours Only', { settings: { defaultValue: true } }),
      check('isActive', 'Active', { settings: { defaultValue: true } }),
    ],
    listColumns: ['name', 'priority', 'firstResponseHours', 'resolutionHours', 'isActive'],
    highlights: ['priority', 'firstResponseHours', 'resolutionHours'],
  },
];

export const STANDARD_OBJECTS: StdObject[] = [...shared, ...sales, ...service];

/** Object api names by area, for profile permissions. */
export const SHARED_OBJECTS = shared.map((o) => o.apiName);
export const SALES_OBJECTS = sales.map((o) => o.apiName);
export const SERVICE_OBJECTS = service.map((o) => o.apiName);

/** The one app: Vinnora CRM, in the Fire theme. */
export const CRM_APP = 'crm';
export const STANDARD_APPS: { apiName: string; label: string; element: ElementKey; description: string; navItems: string[] }[] = [
  {
    apiName: CRM_APP,
    label: 'Vinnora CRM',
    element: 'fire',
    description: 'Enquiry to cash and every service request after it: deals, GST quotations, orders, invoices, payments, tickets with SLAs, AMCs and field service.',
    navItems: ['home', 'Enquiry', 'Customer', 'Contact', 'Deal', 'Quotation', 'SalesOrder', 'Invoice', 'Payment', 'Ticket', 'ServiceContract', 'JobCard', 'Visit', 'InstalledProduct', 'Product', 'FollowUp', 'forecast', 'reports'],
  },
];

/** Fields every object has; stored as columns on `records`, not in `data`. */
export const SYSTEM_FIELDS: StdField[] = [
  { apiName: 'ownerId', label: 'Owner', type: 'lookup', settings: { referenceTo: 'User' }, locked: true },
  { apiName: 'createdById', label: 'Created By', type: 'lookup', settings: { referenceTo: 'User' }, locked: true },
  { apiName: 'createdAt', label: 'Created On', type: 'datetime', locked: true },
  { apiName: 'updatedById', label: 'Last Modified By', type: 'lookup', settings: { referenceTo: 'User' }, locked: true },
  { apiName: 'updatedAt', label: 'Last Modified On', type: 'datetime', locked: true },
];

export const SYSTEM_FIELD_NAMES = new Set(['name', 'recordTypeId', ...SYSTEM_FIELDS.map((f) => f.apiName)]);
