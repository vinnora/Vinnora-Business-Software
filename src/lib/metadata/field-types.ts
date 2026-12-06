/** Field data types. Client-safe. */

export type FieldType =
  | 'text'
  | 'textarea'
  | 'longtext'
  | 'richtext'
  | 'email'
  | 'phone'
  | 'url'
  | 'number'
  | 'currency'
  | 'percent'
  | 'checkbox'
  | 'date'
  | 'datetime'
  | 'time'
  | 'picklist'
  | 'multipicklist'
  | 'lookup'
  | 'masterdetail'
  | 'autonumber'
  | 'formula'
  | 'rollup'
  | 'geolocation'
  | 'encrypted'
  | 'gstin'
  | 'pan'
  | 'pincode';

export interface FieldTypeInfo {
  type: FieldType;
  label: string;
  description: string;
  group: 'Text' | 'Number' | 'Date & Time' | 'Choice' | 'Relationship' | 'Calculated' | 'India' | 'Other';
  /** Value computed by the system; never typed by users. */
  computed?: boolean;
}

export const FIELD_TYPES: FieldTypeInfo[] = [
  { type: 'text', label: 'Text', description: 'Letters and numbers, up to 255 characters.', group: 'Text' },
  { type: 'textarea', label: 'Text Area', description: 'Up to 255 characters over several lines.', group: 'Text' },
  { type: 'longtext', label: 'Long Text Area', description: 'Up to 1,31,072 characters over several lines.', group: 'Text' },
  { type: 'richtext', label: 'Rich Text Area', description: 'Formatted text with bold, lists and links.', group: 'Text' },
  { type: 'email', label: 'Email', description: 'An email address, checked for a valid format.', group: 'Text' },
  { type: 'phone', label: 'Phone', description: 'A phone number; Indian mobiles are formatted automatically.', group: 'Text' },
  { type: 'url', label: 'Website (URL)', description: 'A web address that opens in a new tab.', group: 'Text' },
  { type: 'encrypted', label: 'Encrypted Text', description: 'Stored encrypted and shown masked, e.g. bank account numbers.', group: 'Text' },
  { type: 'number', label: 'Number', description: 'A number with optional decimal places.', group: 'Number' },
  { type: 'currency', label: 'Currency (₹)', description: 'An amount in rupees, shown in lakh/crore grouping.', group: 'Number' },
  { type: 'percent', label: 'Percent', description: 'A percentage, such as a discount or GST rate.', group: 'Number' },
  { type: 'date', label: 'Date', description: 'A calendar date (DD/MM/YYYY).', group: 'Date & Time' },
  { type: 'datetime', label: 'Date/Time', description: 'A date and time of day (IST).', group: 'Date & Time' },
  { type: 'time', label: 'Time', description: 'A time of day.', group: 'Date & Time' },
  { type: 'checkbox', label: 'Checkbox', description: 'Yes or no.', group: 'Choice' },
  { type: 'picklist', label: 'Dropdown', description: 'Choose one value from a list.', group: 'Choice' },
  { type: 'multipicklist', label: 'Multi-select Dropdown', description: 'Choose several values from a list.', group: 'Choice' },
  { type: 'lookup', label: 'Link', description: 'Links this record to a record of another object.', group: 'Relationship' },
  { type: 'masterdetail', label: 'Parent Link', description: 'Child record that belongs to a parent: always required, deleted with the parent, and can be totalled.', group: 'Relationship' },
  { type: 'autonumber', label: 'Auto Number', description: 'A running number assigned on save, e.g. INV-{0000}.', group: 'Calculated', computed: true },
  { type: 'formula', label: 'Formula', description: 'Calculated from other fields every time the record is shown.', group: 'Calculated', computed: true },
  { type: 'rollup', label: 'Total of Child Records', description: 'Count, sum, minimum or maximum of child records on a Parent Link.', group: 'Calculated', computed: true },
  { type: 'geolocation', label: 'Location', description: 'Latitude and longitude, e.g. a customer site.', group: 'Other' },
  { type: 'gstin', label: 'GSTIN', description: '15-character GST number, validated including the check digit.', group: 'India' },
  { type: 'pan', label: 'PAN', description: '10-character Permanent Account Number.', group: 'India' },
  { type: 'pincode', label: 'PIN Code', description: '6-digit Indian postal code.', group: 'India' },
];

export const FIELD_TYPE_MAP = Object.fromEntries(FIELD_TYPES.map((t) => [t.type, t])) as Record<FieldType, FieldTypeInfo>;

export const isComputed = (type: string) => Boolean(FIELD_TYPE_MAP[type as FieldType]?.computed);
export const isRelationship = (type: string) => type === 'lookup' || type === 'masterdetail';
export const isNumeric = (type: string) => type === 'number' || type === 'currency' || type === 'percent';

/** Types that can be changed straight from a list cell, a board or bulk edit. */
export const INLINE_EDIT_TYPES = new Set([
  'text',
  'textarea',
  'longtext',
  'email',
  'phone',
  'url',
  'number',
  'currency',
  'percent',
  'checkbox',
  'date',
  'datetime',
  'time',
  'picklist',
  'multipicklist',
  'lookup',
  'masterdetail',
  'gstin',
  'pan',
  'pincode',
]);
