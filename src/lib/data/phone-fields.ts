/**
 * The few fields a phone's form starts with; the rest wait under "More details". Client-safe.
 */
interface Field {
  apiName: string;
  type: string;
  required: boolean;
  editable: boolean;
  settings: { controllingField?: string; defaultValue?: string };
}

const split = (s: string) => s.split(' ');
/** What people fill in on the move, for the records made most often on a phone. */
const QUICK: Record<string, string[]> = {
  Attendance: split('employee checkIn checkOut'),
  Contact: split('firstName lastName customer mobile email'),
  Customer: split('name phone email gstin billingCity billingState'),
  Deal: split('name customer amount closeDate stage'),
  Employee: split('firstName lastName designation department mobile'),
  Enquiry: split('firstName lastName mobile company source requirement'),
  Expense: split('expenseDate category amount merchant billCopy'),
  ExpenseClaim: split('employee purpose'),
  FleetTrip: split('vehicle tripDate driver route openingOdometer'),
  Invoice: split('customer invoiceDate dueDate'),
  JobCard: split('subject customer priority siteAddress'),
  LeaveRequest: split('employee leaveType fromDate toDate reason'),
  Payment: split('customer invoice amount mode reference'),
  Product: split('name sku listPrice gstRate unit'),
  PurchaseOrder: split('vendor expectedDate deliverTo'),
  QualityCheck: split('product checkType result defectsFound'),
  Quotation: split('customer subject validUntil'),
  SalesOrder: split('customer orderDate expectedDelivery'),
  StockMove: split('product warehouse moveType quantity'),
  Ticket: split('subject customer priority description'),
  Vehicle: split('name vehicleType make model driver'),
  VehicleLog: split('vehicle logType odometer litres amount'),
  Vendor: split('name phone email gstin'),
  Warehouse: split('name code addressCity addressState'),
  WorkOrder: split('product quantity warehouse plannedStart'),
};
/** Objects without a list of their own start with their first simple fields, up to this many. */
const FALLBACK = 5;
const NOT_SIMPLE = new Set(['checkbox', 'textarea', 'longtext', 'richtext', 'multipicklist', 'geolocation', 'encrypted', 'spacer']);

const filled = (v: unknown) => v !== undefined && v !== null && v !== '' && v !== false && !(Array.isArray(v) && !v.length);

/**
 * Of `fields` (in reading order), the ones to show first: required ones that don't fill themselves in,
 * the object's quick ones, and those that already have a value. A dropdown another one depends on comes along.
 */
export function phoneFields(object: string, fields: Field[], values: Record<string, unknown>): Set<string> {
  const by = new Map(fields.map((f) => [f.apiName, f]));
  const can = fields.filter((f) => f.editable && f.type !== 'spacer');
  const show = new Set<string>();
  for (const f of can) if ((f.required && !f.settings.defaultValue) || (f.apiName !== 'ownerId' && filled(values[f.apiName]))) show.add(f.apiName);
  const quick = QUICK[object];
  if (quick) for (const f of can) if (quick.includes(f.apiName)) show.add(f.apiName);
  if (!quick) for (const f of can) if (show.size < FALLBACK && f.apiName !== 'ownerId' && !NOT_SIMPLE.has(f.type)) show.add(f.apiName);
  for (const name of [...show]) {
    for (let c = by.get(name)?.settings.controllingField; c && !show.has(c) && by.get(c)?.editable; c = by.get(c)?.settings.controllingField) show.add(c);
  }
  return show;
}
