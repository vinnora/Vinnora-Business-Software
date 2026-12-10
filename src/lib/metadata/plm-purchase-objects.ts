/**
 * Product lifecycle (change types with milestones and approvals, BOM and routing versions, rebase and
 * revert), quality teams and worksheets, and purchasing depth (calls for tenders, RfQ messages,
 * vendor scores, vendor codes and priorities, product lead times, channels and accounts) for the
 * Operations app. The rules that use them are in src/lib/manufacturing/plm.ts, quality.ts and
 * src/lib/purchase.
 */
import { area, check, date, dt, link, money, num, parent, pct, pick, rollup, text, UNITS, vals, where, withDefault, type StdField, type StdObject } from './field-helpers';

const ACTIVE = () => check('isActive', 'Active', { settings: { defaultValue: true } });
const notes = (label = 'Notes') => area('notes', label);

export const ECO_SOURCES = ['Manual', 'Shop Floor', 'Worksheet Suggestion', 'Email', 'Quality Alert'];
export const APPROVAL_STATUSES = ['Not Needed', 'Pending', 'Approved', 'Rejected'];
export const TENDER_STATUSES = ['Draft', 'Bids Invited', 'Bid Selected', 'Cancelled'];
/** Quality check types; Take a Picture needs a photo attached, Worksheet needs its questions answered. */
export const TEST_TYPES = ['Pass / Fail', 'Measure', 'Take a Picture', 'Instructions', 'Worksheet'];

export const PLM_PURCHASE_OBJECTS: StdObject[] = [
  {
    apiName: 'EcoType',
    label: 'Change Type',
    pluralLabel: 'Change Types',
    element: 'stone',
    icon: 'workflow',
    description: 'A kind of engineering change with its own milestones, approver and collaborators.',
    nameFieldLabel: 'Change Type',
    defaultSharing: 'read',
    fields: [
      area('milestones', 'Milestones', {
        settings: { defaultValue: 'New\nDesign Review *\nTrial Production\nReady to Release *' },
        helpText: 'One milestone per line, in order. End a line with * when it needs the approver’s approval before moving on.',
      }),
      link('approver', 'Approver', 'User'),
      area('collaborators', 'Collaborators', { helpText: 'People from other teams to involve; follow a change to be kept updated.' }),
      rollup('openChanges', 'Open Changes', 'EngineeringChange', 'ecoType', 'count', undefined, 'number', [where('stage', 'Released', 'notEquals'), where('stage', 'Rejected', 'notEquals'), where('stage', 'Merged', 'notEquals')]),
      ACTIVE(),
      area('description', 'Description'),
    ],
    listColumns: ['name', 'approver', 'openChanges', 'isActive'],
    highlights: ['approver', 'openChanges'],
  },
  {
    apiName: 'QualityTeam',
    label: 'Quality Team',
    pluralLabel: 'Quality Teams',
    element: 'stone',
    icon: 'users',
    description: 'A team that owns quality checks and alerts for some products or operations.',
    nameFieldLabel: 'Team',
    defaultSharing: 'read',
    fields: [
      link('leader', 'Team Leader', 'User'),
      text('email', 'Team Email'),
      pick('productCategory', 'Product Category', vals('Finished Goods', 'Raw Material', 'Spare Part', 'Consumable')),
      area('members', 'Members'),
      rollup('openChecks', 'Checks to Do', 'QualityCheck', 'team', 'count', undefined, 'number', [where('result', 'Pending')]),
      rollup('openAlerts', 'Open Alerts', 'QualityAlert', 'team', 'count', undefined, 'number', [where('stage', 'Closed', 'notEquals')]),
      ACTIVE(),
      notes(),
    ],
    listColumns: ['name', 'leader', 'openChecks', 'openAlerts'],
    highlights: ['leader', 'openChecks', 'openAlerts'],
  },
  {
    apiName: 'PurchaseTender',
    label: 'Call for Tenders',
    pluralLabel: 'Calls for Tenders',
    element: 'stone',
    icon: 'handshake',
    description: 'One requirement sent to several vendors as requests for quotation; their offers are compared and the best is ordered.',
    nameFieldLabel: 'Tender',
    autoNumber: 'CFT-{00000}',
    fields: [
      text('title', 'Title'),
      date('deadline', 'Bids Due By'),
      date('neededBy', 'Needed By'),
      link('warehouse', 'Deliver To', 'Warehouse', { relationshipLabel: 'Calls for Tenders' }),
      link('buyer', 'Buyer', 'User'),
      pick('status', 'Status', withDefault('Draft', ...TENDER_STATUSES), { required: true, locked: true }),
      link('chosenOrder', 'Chosen Offer', 'PurchaseOrder', { locked: true, relationshipLabel: 'Won Tenders' }),
      rollup('bidCount', 'Requests Sent', 'PurchaseOrder', 'purchaseTender', 'count', undefined, 'number'),
      area('terms', 'Terms for Vendors'),
      notes(),
    ],
    listColumns: ['name', 'title', 'deadline', 'bidCount', 'status'],
    highlights: ['deadline', 'bidCount', 'status', 'chosenOrder'],
  },
  {
    apiName: 'PurchaseTenderLine',
    label: 'Tender Line',
    pluralLabel: 'Tender Lines',
    element: 'stone',
    icon: 'package',
    description: 'A product and quantity asked for in a call for tenders.',
    nameFieldLabel: 'Line',
    autoNumber: 'CFTL-{000000}',
    fields: [
      parent('purchaseTender', 'Call for Tenders', 'PurchaseTender', 'Products Wanted'),
      link('product', 'Product', 'Product', { required: true, relationshipLabel: 'Tender Lines' }),
      num('quantity', 'Quantity', 2, { required: true }),
      pick('unit', 'Unit', UNITS),
      money('targetPrice', 'Target Price'),
      text('specification', 'Specification'),
    ],
    listColumns: ['name', 'purchaseTender', 'product', 'quantity', 'targetPrice'],
    highlights: ['product', 'quantity', 'targetPrice'],
  },
];

export const PLM_PURCHASE_FIELD_ADDITIONS: Record<string, StdField[]> = {
  EngineeringChange: [
    link('ecoType', 'Change Type', 'EcoType', { relationshipLabel: 'Engineering Changes' }),
    text('milestone', 'Milestone', { locked: true }),
    pick('approvalStatus', 'Approval', withDefault('Not Needed', ...APPROVAL_STATUSES), { locked: true }),
    link('approvedBy', 'Approved By', 'User', { locked: true }),
    dt('approvedOn', 'Approved On', { locked: true }),
    pick('source', 'Raised From', withDefault('Manual', ...ECO_SOURCES)),
    link('operation', 'Suggested at Operation', 'MfgOperation', { relationshipLabel: 'Change Suggestions' }),
    link('workCenter', 'Work Center', 'WorkCenter', { relationshipLabel: 'Change Suggestions' }),
    link('qualityAlert', 'From Quality Alert', 'QualityAlert', { relationshipLabel: 'Engineering Changes' }),
    link('newRouting', 'New Routing Version', 'Routing', { locked: true, relationshipLabel: 'Engineering Changes (New Version)' }),
    area('baseSnapshot', 'Production BOM When Started', { locked: true, helpText: 'Used to rebase the change when the production BOM changes meanwhile.' }),
    dt('rebasedOn', 'Rebased On', { locked: true }),
    dt('revertedOn', 'Reverted On', { locked: true }),
    num('draftOrdersUpdated', 'Draft Work Orders Moved to New BOM', 0, { locked: true }),
  ],
  BillOfMaterials: [
    dt('effectiveFrom', 'In Production From', { locked: true }),
    dt('effectiveTo', 'In Production Until', { locked: true }),
  ],
  Routing: [
    num('version', 'Version', 0, { locked: true, settings: { precision: 18, scale: 0, defaultValue: 1 } }),
    link('previousVersion', 'Previous Version', 'Routing', { locked: true, relationshipLabel: 'Later Versions' }),
  ],
  QualityPoint: [
    link('team', 'Quality Team', 'QualityTeam', { relationshipLabel: 'Control Points' }),
    area('worksheet', 'Worksheet Questions', {
      helpText: 'For the Worksheet test, one question per line, e.g. “Surface free of scratches? [yes/no]”, “Torque in Nm [number 40-45]”, “Remarks [text]”.',
    }),
  ],
  QualityCheck: [
    link('team', 'Quality Team', 'QualityTeam', { relationshipLabel: 'Quality Checks' }),
    pick('testType', 'Test', withDefault('Pass / Fail', ...TEST_TYPES)),
    area('worksheet', 'Worksheet Questions', { locked: true }),
    area('worksheetAnswers', 'Worksheet Answers', { locked: true }),
  ],
  QualityAlert: [link('team', 'Quality Team', 'QualityTeam', { relationshipLabel: 'Quality Alerts' })],
  Equipment: [
    num('maintenanceEveryUnits', 'Preventive Maintenance Every (Units Made)', 0, { helpText: 'Units come from the quantities recorded at its work center.' }),
    num('unitsSinceMaintenance', 'Units Made Since Maintenance', 2, { locked: true }),
    pct('maintenanceBelowOee', 'Preventive Maintenance When OEE (7 Days) Below (%)', { helpText: 'Checked every night from the time logged at its work center.' }),
  ],
  PurchaseOrder: [
    link('purchaseTender', 'Call for Tenders', 'PurchaseTender', { relationshipLabel: 'Offers (RfQs)' }),
    area('vendorMessage', 'Message to Vendor', { helpText: 'Shown on the request for quotation / order sent to the vendor.' }),
    dt('rfqSentOn', 'Sent to Vendor On', { locked: true }),
  ],
  VendorBill: [link('expenseLedger', 'Expense Ledger', 'LedgerAccount', { relationshipLabel: 'Vendor Bills (Expense)', helpText: 'Blank: the Purchases ledger.' })],
  PurchaseOrderLine: [text('vendorCode', 'Vendor’s Product Code', { helpText: 'Filled from the vendor’s price list.' })],
  VendorPrice: [num('priority', 'Priority', 0, { helpText: '1 is tried first. Blank: by price.' })],
  Vendor: [
    check('autoSendRfq', 'Email RfQs Automatically', { helpText: 'Requests raised by reordering rules are emailed to the vendor at once.' }),
    pct('onTimeRate', 'On-time Delivery (%)', { locked: true }),
    pct('fillRate', 'Quantity Delivered (%)', { locked: true }),
    pct('qualityRate', 'Quality Passed (%)', { locked: true }),
    num('vendorScore', 'Vendor Score (0–100)', 0, { locked: true }),
    date('scoreUpdated', 'Score Updated', { locked: true }),
  ],
  Product: [
    num('customerLeadDays', 'Customer Lead Time (Days)', 0, { helpText: 'Days promised to customers from order to delivery.' }),
    num('mfgLeadDays', 'Manufacturing Lead Time (Days)', 0),
    check('availableInPos', 'Sold at the Counter (POS)'),
    text('posCategory', 'POS Category'),
    check('publishedOnWebsite', 'Published on Website'),
    area('websiteDescription', 'Website Description'),
    link('incomeLedger', 'Income Ledger', 'LedgerAccount', { relationshipLabel: 'Products (Income)', helpText: 'Blank: the Sales ledger.' }),
    link('expenseLedger', 'Expense Ledger', 'LedgerAccount', { relationshipLabel: 'Products (Expense)', helpText: 'Used for vendor bills drafted from purchase orders.' }),
  ],
};

export const PLM_PURCHASE_PICKLIST_ADDITIONS: { object: string; field: string; values: string[] }[] = [
  { object: 'EngineeringChange', field: 'stage', values: ['Reverted'] },
  { object: 'QualityPoint', field: 'testType', values: ['Worksheet'] },
];
