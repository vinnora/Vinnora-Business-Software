/**
 * What phones leave to the desktop version. Phones get the everyday work: look things up, call, log,
 * add and correct records. Building, arranging and analysing need a large screen, so those pages show
 * a short note on a phone instead. What counts as a phone is the `phone` variant in globals.css.
 *
 * Client-safe: no server imports.
 */

/** Pages of an app that open only on a larger screen. */
export const DESKTOP_PAGES = new Set(['analysis', 'audience', 'cheques', 'designer', 'forecast', 'journeys', 'mailings', 'manufacturing', 'payroll', 'planning', 'social', 'statements', 'surveys']);

/** Tabs of a page (?view=…) that open only on a larger screen: reports, boards, charts and set-up. `projects/*` is one project's page. */
const DESKTOP_VIEWS: Record<string, string[]> = {
  booking: ['links', 'analysis'],
  fleet: ['summary'],
  helpdesk: ['sla', 'agents', 'ratings'],
  hr: ['org', 'recruitment', 'appraisals', 'skills', 'trends'],
  inventory: ['forecast', 'allocation', 'valuation', 'aging', 'scrap', 'trace'],
  livechat: ['channels', 'stats', 'visitors'],
  projects: ['analysis'],
  'projects/*': ['gantt', 'calendar', 'board', 'kanban', 'analysis', 'dashboard', 'burndown'],
  timeoff: ['team', 'holidays'],
  timesheets: ['analysis', 'leaderboard', 'settings'],
  whatsapp: ['templates', 'accounts'],
};

/** Does this tab of the page at `pathname` open only on a larger screen? */
export function desktopOnlyView(pathname: string, view: string | null | undefined): boolean {
  const [, root, , page, sub] = pathname.split('/');
  return root === 'app' && Boolean(view) && (DESKTOP_VIEWS[sub ? `${page}/*` : page]?.includes(view!) ?? false);
}

/** The two everyday pages on each app's phone bar, first choices first; an app without these uses its first pages. */
export const PHONE_FIRST: Record<string, string[]> = {
  finance: ['Invoice', 'Payment'],
  operations: ['inventory', 'Product'],
  marketing: ['Enquiry', 'Contact'],
  people: ['myspace', 'timeoff'],
  fleet: ['FleetTrip', 'VehicleLog', 'Vehicle'],
};

/** Set-up and back-office records: left out of the phone's Menu and New. A link to one still opens. */
export const DESKTOP_OBJECTS = new Set([
  'Asset', 'BankConnection', 'BankStatement', 'BankStatementLine', 'BillOfMaterials', 'Budget', 'DeferralSchedule', 'Department', 'EmailCampaign', 'EmailTemplate', 'EmployeeContract',
  'JournalEntry', 'JournalLine', 'LedgerAccount', 'MailingList', 'MarketingJourney', 'PaymentAcquirer', 'PaymentBatch', 'PayrollRun', 'SalaryStructure', 'ServiceSchedule', 'SmsCampaign', 'Survey', 'Tax',
  'VehicleCrew', 'WhatsappCampaign', 'WhatsappTemplate',
]);

/** Settings are for the desktop, except the page that failure alerts link to. */
const PHONE_SETTINGS = ['/setup/service'];

/** Does this address open only on a larger screen? */
export function desktopOnlyPath(pathname: string): boolean {
  if (/^\/setup(\/|$)/.test(pathname)) return !PHONE_SETTINGS.includes(pathname);
  const [, root, , page, sub] = pathname.split('/');
  if (root !== 'app' || !page) return false;
  return DESKTOP_PAGES.has(page) || sub === 'duplicates' || sub === 'merge';
}

/** Can a phone's Menu offer this page or object? */
export const onPhoneMenu = (key: string) => !DESKTOP_PAGES.has(key) && !DESKTOP_OBJECTS.has(key);
