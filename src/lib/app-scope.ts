/**
 * Which objects, pages and settings each app shows. Records are shared by every app, but an app
 * only exposes what its users need: its own objects (those of its element), the objects common to
 * every app, and the objects of other apps that its records connect to. A Contact is in every app;
 * a Product is in the CRM, Finance and Operations but not in People.
 *
 * Client-safe: no server imports.
 */

/** Standard apps by api name. */
export type StdAppName = 'crm' | 'finance' | 'operations' | 'marketing' | 'people';

/** In every app: people you deal with and the activities logged against any record. */
export const COMMON_OBJECTS = ['Contact', 'FollowUp', 'Meeting', 'RecordFollow', 'EmailTemplate'];

/**
 * Objects of other apps that an app's records connect to, so they can be opened, searched and
 * reported on there. Each app's own objects (same element) are always included.
 */
export const RELATED_OBJECTS: Record<StdAppName, string[]> = {
  // Sales and service: customers, what they buy, how they pay, returns and repairs after the sale.
  crm: [
    'Customer',
    'CustomerAddress',
    'Product',
    'PriceList',
    'PriceListItem',
    'Company',
    'Currency',
    'Tax',
    'PaymentTerm',
    'FiscalPosition',
    'CreditNote',
    'Subscription',
    'SubscriptionOption',
    'OnlinePayment',
    'Mandate',
    'Deposit',
    'SignRequest',
    'Signer',
    'Campaign',
    'SurveyResponse',
    'ReturnOrder',
    'ReturnLine',
    'RepairOrder',
    'RepairLine',
    'RentalOrder',
    // Deliveries of sales orders and the lots on returns, repairs and rentals.
    'StockMove',
    'Warehouse',
    'StockLot',
    // Who logged time or worked a shift.
    'Employee',
    // Satisfaction surveys sent after tickets.
    'Survey',
  ],
  // Accounting: who is billed or paid, what was sold or bought, and the documents behind entries.
  finance: [
    'Customer',
    'CustomerAddress',
    'Vendor',
    'VendorPrice',
    'Product',
    'ProductUnit',
    'Invoice',
    'InvoiceLine',
    'Payment',
    'Quotation',
    'QuotationLine',
    'SalesOrder',
    'SalesOrderLine',
    'Agreement',
    'PurchaseOrder',
    'PurchaseOrderLine',
    'ReturnOrder',
    'ReturnLine',
    'LandedCost',
    'Project',
    'Employee',
    'Department',
    'Payslip',
    'PayrollRun',
  ],
  // Supply chain: products and their units, who orders and supplies them, and what was sold or billed.
  operations: [
    'Product',
    'ProductUnit',
    'PriceList',
    'PriceListItem',
    'Customer',
    'CustomerAddress',
    'SalesOrder',
    'SalesOrderLine',
    'Invoice',
    'InvoiceLine',
    'VendorBill',
    'CreditNote',
    'DeliveryMethod',
    'InstalledProduct',
    'Ticket',
    'Currency',
    'Tax',
    'PaymentTerm',
    'Company',
  ],
  // Campaigns: the audience they reach, website visits, and the enquiries, deals and chats they bring in.
  marketing: ['Customer', 'Enquiry', 'Deal', 'DealProduct', 'WebVisit', 'ChatConversation', 'Ticket'],
  // HR: time and shifts worked, expense claims with scanned receipts, documents employees sign,
  // fleet vendors and equipment handed to employees.
  people: ['Timesheet', 'Shift', 'ShiftTemplate', 'Project', 'ProjectTask', 'ExpenseClaim', 'Expense', 'CapturedDocument', 'SignRequest', 'Signer', 'Vendor', 'Equipment'],
};

/** Pages (non-object tabs) each app can show. Home and Reports are in every app. */
export const APP_PAGES: Record<StdAppName, string[]> = {
  crm: ['helpdesk', 'livechat', 'booking', 'projects', 'timesheets', 'planning', 'calls', 'forecast', 'analysis'],
  finance: ['statements', 'scan', 'expenses'],
  operations: ['inventory', 'barcode', 'manufacturing', 'shopfloor'],
  marketing: ['mailings', 'audience', 'social', 'whatsapp'],
  people: ['myspace', 'hr', 'timeoff', 'payroll', 'expenses', 'timesheets', 'planning'],
};
export const COMMON_PAGES = ['home', 'reports'];

/**
 * Pages that summarise one object's records. The app shows one tab for the pair: it opens the summary,
 * and a switch above both views moves between "Overview" and the list. Reports and tools that aren't a
 * summary of one list (Forecast, Sales Analysis, Call Queue, Scan Bills, Statements) keep their own tabs.
 */
export const PAGE_RECORDS: Record<string, string> = {
  helpdesk: 'Ticket',
  livechat: 'ChatConversation',
  booking: 'Appointment',
  projects: 'Project',
  timesheets: 'Timesheet',
  planning: 'Shift',
  inventory: 'StockMove',
  manufacturing: 'WorkOrder',
  shopfloor: 'MfgOperation',
  mailings: 'EmailCampaign',
  audience: 'MailingList',
  social: 'SocialPost',
  whatsapp: 'WhatsappCampaign',
  hr: 'Employee',
  timeoff: 'LeaveRequest',
  payroll: 'PayrollRun',
  expenses: 'Expense',
};

/** Labels of the pages, for the navigation editor. */
export const PAGE_LABELS: Record<string, string> = {
  home: 'Home',
  reports: 'Reports',
  helpdesk: 'Helpdesk',
  livechat: 'Live Chat',
  booking: 'Booking',
  projects: 'Projects board',
  timesheets: 'Timesheets board',
  planning: 'Planning',
  calls: 'Call Queue',
  forecast: 'Forecast',
  analysis: 'Sales Analysis',
  statements: 'Financial Statements',
  scan: 'Scan Bills',
  expenses: 'Expense Review',
  inventory: 'Inventory Overview',
  barcode: 'Barcode',
  manufacturing: 'Manufacturing',
  shopfloor: 'Shop Floor',
  mailings: 'Marketing dashboard',
  audience: 'Audience',
  social: 'Social',
  whatsapp: 'WhatsApp',
  myspace: 'My Space',
  hr: 'People',
  timeoff: 'Time Off',
  payroll: 'Payroll',
};

/** Element of each standard app. */
const APP_ELEMENT: Record<StdAppName, string> = { crm: 'fire', finance: 'tide', operations: 'stone', marketing: 'breeze', people: 'horizon' };

export const isStdApp = (apiName: string): apiName is StdAppName => apiName in APP_ELEMENT;

interface AppLike {
  apiName: string;
  navItems: string[];
  isStandard?: boolean;
}
interface ObjLike {
  apiName: string;
  element: string;
  isCustom?: boolean;
}

/**
 * Whether an app exposes an object. Custom objects and the admin's own apps are not restricted:
 * the admin decides where they appear. A tab the admin put in an app is always in it.
 */
export function objectInApp(app: AppLike, obj: ObjLike): boolean {
  if (!isStdApp(app.apiName) || obj.isCustom) return true;
  if (COMMON_OBJECTS.includes(obj.apiName) || app.navItems.includes(obj.apiName)) return true;
  if (obj.element === APP_ELEMENT[app.apiName]) return true;
  // Industry-pack and other non-standard objects without an app of their own.
  if (obj.element === 'core' && !KNOWN_CORE.has(obj.apiName)) return true;
  return RELATED_OBJECTS[app.apiName].includes(obj.apiName);
}

/**
 * Whether an object's settings (fields, layouts, automations…) are set up from an app. Narrower than
 * objectInApp: another app's objects that this app only links to (CRM's timesheets use Employee) are
 * set up in their own app, so People settings never show in CRM or Operations. Shared objects with the
 * neutral element (Product, Customer) and tabs the admin put in the app stay.
 */
export function objectSettingsInApp(app: AppLike, obj: ObjLike): boolean {
  if (!isStdApp(app.apiName) || obj.isCustom) return true;
  if (COMMON_OBJECTS.includes(obj.apiName) || app.navItems.includes(obj.apiName) || obj.element === APP_ELEMENT[app.apiName]) return true;
  return obj.element === 'core' && objectInApp(app, obj);
}

/** The app whose settings hold an object: the app of its element, else the first that sets it up. */
export function settingsHomeFor<A extends AppLike>(apps: A[], obj: ObjLike): A | undefined {
  return apps.find((a) => isStdApp(a.apiName) && APP_ELEMENT[a.apiName] === obj.element) ?? apps.find((a) => objectSettingsInApp(a, obj));
}

/** Standard objects with the neutral element that still belong to particular apps (see RELATED_OBJECTS). */
const KNOWN_CORE = new Set(['Customer', 'CustomerAddress', 'Product', 'PriceList', 'PriceListItem', ...COMMON_OBJECTS]);

/** Whether an app can show a page tab. */
export function pageInApp(app: AppLike, key: string): boolean {
  if (COMMON_PAGES.includes(key) || !isStdApp(app.apiName) || app.navItems.includes(key)) return true;
  return APP_PAGES[app.apiName].includes(key);
}

/**
 * The app to open an object in when the current one doesn't show it: the first app the user can
 * use whose tabs include it, else the first that exposes it.
 */
export function homeAppFor<A extends AppLike>(apps: A[], obj: ObjLike): A | undefined {
  return apps.find((a) => a.navItems.includes(obj.apiName)) ?? apps.find((a) => isStdApp(a.apiName) && objectInApp(a, obj)) ?? apps.find((a) => objectInApp(a, obj));
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/** Which apps a Settings page belongs to; pages not listed are common to all apps. */
export const SETTINGS_APPS: Record<string, StdAppName[]> = {
  '/setup/business-type': ['crm', 'operations'],
  '/setup/leads': ['crm', 'marketing'],
  '/setup/sales': ['crm'],
  '/setup/web-form': ['crm', 'marketing'],
  '/setup/quote-terms': ['crm'],
  '/setup/marketing': ['marketing'],
  '/setup/inventory': ['operations'],
  '/setup/people': ['people'],
  '/setup/finance': ['finance'],
  // Printed document templates belong to one app each (src/lib/templates/documents.ts).
  '/setup/objects/Quotation/templates': ['crm'],
  '/setup/objects/Invoice/templates': ['finance'],
  '/setup/objects/PurchaseOrder/templates': ['operations'],
};

/** Cookie with the app the user is working in; Settings show that app's settings (set in proxy.ts). */
export const SETUP_APP_COOKIE = 'vinnora_current_app';
