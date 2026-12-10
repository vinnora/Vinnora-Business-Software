/**
 * Ready-made automations and alert rules: the processes most Indian businesses follow, off until an
 * admin switches them on. Switching one on copies it into the workspace (automations / alert rules
 * tables, tagged with `templateKey`), where it can be customised like any other. Client-safe.
 *
 * `industries` marks templates as "Recommended" for those industries; without it a template suits
 * every business. Templates whose object doesn't exist in a workspace are simply not shown.
 */
import type { AutomationAction, FilterCondition } from '@/lib/db/schema';
import type { IndustryKey } from '@/lib/industries';
import { APP_ALERT_TEMPLATES, APP_AUTOMATION_TEMPLATES } from './app-templates';
import type { Trigger } from './catalog';

export interface AutomationTemplate {
  key: string;
  object: string;
  name: string;
  description: string;
  industries?: IndustryKey[];
  trigger: Trigger;
  conditions: FilterCondition[];
  onlyWhenNewlyMet: boolean;
  actions: AutomationAction[];
}

export interface AlertTemplate {
  key: string;
  object: string;
  name: string;
  description: string;
  industries?: IndustryKey[];
  messageType: 'error' | 'success';
  display: 'banner' | 'toast';
  formula: string;
  message: string;
  errorField?: string;
}

const SIGN_OFF = '\n\nRegards,\n{{ownerId}}';
const SUPPORT_SIGN_OFF = '\n\nRegards,\nCustomer Support';
const is = (field: string, value: string): FilterCondition => ({ field, operator: 'equals', value });
const email = (to: string[], subject: string, body: string, from: 'owner' | 'company' = 'company'): AutomationAction => ({ type: 'email', from, to, otherTo: '', subject, body });
const followUp = (subject: string, dueInDays: number, priority = 'Normal'): AutomationAction => ({ type: 'followUp', subject, dueInDays, assignTo: 'owner', priority });

const SERVICE_FIRST: IndustryKey[] = ['it', 'automobile', 'healthcare', 'hospitality', 'logistics', 'professional', 'insurance', 'banking', 'manufacturing'];
const SELLS_GOODS: IndustryKey[] = ['manufacturing', 'wholesale', 'retail', 'automobile'];

/* ------------------------------------------------------------------ */
/* Automations                                                         */
/* ------------------------------------------------------------------ */

const CRM_AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  /* Service */
  {
    key: 'ticket-acknowledge',
    object: 'Ticket',
    name: 'Acknowledge new service requests',
    description: 'Emails the customer the ticket number as soon as their request is logged, so they know it has been received.',
    industries: SERVICE_FIRST,
    trigger: 'created',
    conditions: [],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['contact.email', 'customer.email'],
        'We have received your request {{name}}',
        'Dear Customer,\n\nThank you for contacting us. Your request has been registered.\n\nTicket No.: {{name}}\nSubject: {{subject}}\nPriority: {{priority}}\n\nOur team will get back to you shortly. Please quote the ticket number in any communication with us.' +
          SUPPORT_SIGN_OFF,
      ),
    ],
  },
  {
    key: 'ticket-accepted',
    object: 'Ticket',
    name: 'Tell the customer their request was accepted',
    description: 'When a ticket’s status becomes Assigned, emails the customer that their request has been accepted and who is handling it.',
    industries: SERVICE_FIRST,
    trigger: 'updated',
    conditions: [is('status', 'Assigned')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['contact.email', 'customer.email'],
        'Your request {{name}} has been accepted',
        'Dear Customer,\n\nYour service request {{name}} (“{{subject}}”) has been accepted and assigned to {{ownerId}}, who will contact you shortly.\n\nWe will keep you updated on its progress.' +
          SUPPORT_SIGN_OFF,
      ),
    ],
  },
  {
    key: 'ticket-resolved',
    object: 'Ticket',
    name: 'Send the resolution and ask for a rating',
    description: 'When a ticket is Resolved, emails the customer what was done and asks them to rate the service.',
    industries: SERVICE_FIRST,
    trigger: 'updated',
    conditions: [is('status', 'Resolved')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['contact.email', 'customer.email'],
        'Your request {{name}} has been resolved',
        'Dear Customer,\n\nWe are glad to let you know that your request {{name}} (“{{subject}}”) has been resolved.\n\nResolution: {{resolution}}\n\nIf the issue is not fixed, simply reply to this email and we will reopen it. We would also love to hear how we did — please reply with a rating from 1 (very poor) to 5 (excellent).' +
          SUPPORT_SIGN_OFF,
      ),
    ],
  },
  {
    key: 'ticket-critical',
    object: 'Ticket',
    name: 'Escalate critical tickets',
    description: 'When a ticket is marked Critical, emails the owner and gives them a high-priority follow-up due today.',
    trigger: 'createdOrUpdated',
    conditions: [is('priority', 'Critical')],
    onlyWhenNewlyMet: true,
    actions: [
      email(['ownerId.email'], 'CRITICAL: {{name}} — {{subject}}', 'Ticket {{name}} for {{customer}} has been marked Critical.\n\nSubject: {{subject}}\nStatus: {{status}}\nResolution due: {{resolutionDue}}\n\nPlease act on it right away.'),
      followUp('Critical ticket {{name}}: call the customer', 0, 'High'),
    ],
  },
  {
    key: 'jobcard-scheduled',
    object: 'JobCard',
    name: 'Confirm technician visits',
    description: 'When a job card is Scheduled, emails the customer that a technician visit has been planned.',
    industries: ['manufacturing', 'automobile', 'it', 'realestate'],
    trigger: 'createdOrUpdated',
    conditions: [is('status', 'Scheduled')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['customer.email'],
        'Technician visit scheduled — {{name}}',
        'Dear Customer,\n\nA technician visit has been scheduled for “{{subject}}” (Job Card {{name}}, work type: {{workType}}).\n\nOur team will call you before arriving. Please keep the product and any warranty card handy.' + SUPPORT_SIGN_OFF,
      ),
    ],
  },
  {
    key: 'jobcard-completed',
    object: 'JobCard',
    name: 'Thank the customer when work is completed',
    description: 'When a job card is Completed, emails the customer a thank-you note with the job card number.',
    industries: ['manufacturing', 'automobile', 'it', 'realestate'],
    trigger: 'updated',
    conditions: [is('status', 'Completed')],
    onlyWhenNewlyMet: true,
    actions: [email(['customer.email'], 'Work completed — {{name}}', 'Dear Customer,\n\nThe work on “{{subject}}” (Job Card {{name}}) has been completed. Thank you for your patience.\n\nIf anything is not right, just reply to this email.' + SUPPORT_SIGN_OFF)],
  },
  {
    key: 'amc-activated',
    object: 'ServiceContract',
    name: 'Welcome customers to their AMC / warranty',
    description: 'When an AMC or warranty becomes Active, emails the customer its cover, dates and response time.',
    industries: ['manufacturing', 'automobile', 'it'],
    trigger: 'createdOrUpdated',
    conditions: [is('status', 'Active')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['customer.email'],
        'Your {{contractType}} {{name}} is now active',
        'Dear Customer,\n\nYour {{contractType}} {{name}} is now active.\n\nValid from: {{startDate}}\nValid until: {{endDate}}\nCoverage: {{coverage}}\nResponse time: {{responseHours}} hours\nPreventive visits included: {{visitsIncluded}}\n\nFor any service need, reply to this email or call us with the contract number.' +
          SUPPORT_SIGN_OFF,
      ),
    ],
  },

  /* Sales */
  {
    key: 'enquiry-thank-you',
    object: 'Enquiry',
    name: 'Thank new enquiries and plan a call',
    description: 'Emails every new enquiry a thank-you note and gives the owner a follow-up call due tomorrow.',
    trigger: 'created',
    conditions: [],
    onlyWhenNewlyMet: true,
    actions: [
      email(['email'], 'Thank you for your enquiry', 'Dear {{firstName}},\n\nThank you for your interest. We have received your enquiry about “{{requirement}}” and will contact you shortly.' + SIGN_OFF, 'owner'),
      followUp('Call {{name}} ({{company}}) about their enquiry', 1),
    ],
  },
  {
    key: 'enquiry-hot',
    object: 'Enquiry',
    name: 'Call hot enquiries the same day',
    description: 'When an enquiry is rated Hot, gives the owner a high-priority follow-up due today.',
    industries: ['realestate', 'automobile', 'education', 'insurance', 'banking'],
    trigger: 'createdOrUpdated',
    conditions: [is('rating', 'Hot')],
    onlyWhenNewlyMet: true,
    actions: [followUp('Hot enquiry: call {{name}} ({{mobile}}) today', 0, 'High')],
  },
  {
    key: 'quotation-sent',
    object: 'Quotation',
    name: 'Email quotations when they are sent',
    description: 'When a quotation’s status becomes Sent, emails the customer its number, value and validity.',
    industries: SELLS_GOODS,
    trigger: 'updated',
    conditions: [is('status', 'Sent')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['contact.email', 'customer.email'],
        'Quotation {{name}} from us',
        'Dear Customer,\n\nPlease find our quotation {{name}} for {{grandTotal}} (including GST).\n\nQuotation date: {{quoteDate}}\nValid until: {{validUntil}}\nPayment terms: {{paymentTerms}}\n\nDo let us know if you have any questions.' + SIGN_OFF,
        'owner',
      ),
      followUp('Follow up on quotation {{name}}', 3),
    ],
  },
  {
    key: 'deal-won',
    object: 'Deal',
    name: 'Thank the customer when a deal is won',
    description: 'When a deal is won (Won, PO Received or Onboarding), thanks the primary contact and reminds the owner to raise the sales order.',
    trigger: 'updated',
    conditions: [{ field: 'stage', operator: 'in', value: 'Won, PO Received, Onboarding' }],
    onlyWhenNewlyMet: true,
    actions: [
      email(['primaryContact.email'], 'Thank you for your order', 'Dear Customer,\n\nThank you for choosing us for “{{name}}”. We will share the order confirmation shortly.' + SIGN_OFF, 'owner'),
      followUp('Raise the sales order for {{name}}', 1, 'High'),
    ],
  },
  {
    key: 'order-confirmed',
    object: 'SalesOrder',
    name: 'Send order confirmations',
    description: 'When a sales order is Confirmed, emails the customer the order number, value and expected delivery.',
    industries: SELLS_GOODS,
    trigger: 'createdOrUpdated',
    conditions: [is('status', 'Confirmed')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['contact.email', 'customer.email'],
        'Order {{name}} confirmed',
        'Dear Customer,\n\nYour order {{name}} has been confirmed.\n\nOrder value: {{grandTotal}} (including GST)\nYour PO No.: {{customerPoNumber}}\nExpected delivery: {{expectedDelivery}}\n\nWe will let you know as soon as it is dispatched.' + SIGN_OFF,
        'owner',
      ),
    ],
  },
  {
    key: 'order-dispatched',
    object: 'SalesOrder',
    name: 'Tell customers their order is on the way',
    description: 'When a sales order is Dispatched, emails the customer that the goods are on the way.',
    industries: SELLS_GOODS,
    trigger: 'updated',
    conditions: [is('status', 'Dispatched')],
    onlyWhenNewlyMet: true,
    actions: [email(['contact.email', 'customer.email'], 'Order {{name}} has been dispatched', 'Dear Customer,\n\nGood news — your order {{name}} has been dispatched and is on its way to you.' + SIGN_OFF, 'owner')],
  },
  {
    key: 'invoice-issued',
    object: 'Invoice',
    name: 'Email invoices when issued',
    description: 'When an invoice is Issued, emails the customer the invoice number, amount and due date.',
    trigger: 'updated',
    conditions: [is('status', 'Issued')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['customer.email'],
        'Invoice {{name}} for {{grandTotal}}',
        'Dear Customer,\n\nPlease find invoice {{name}} dated {{invoiceDate}} for {{grandTotal}} (including GST).\n\nDue date: {{dueDate}}\n\nKindly arrange the payment by the due date and share the UTR / cheque number once paid.' + SIGN_OFF,
        'owner',
      ),
    ],
  },
  {
    key: 'invoice-overdue',
    object: 'Invoice',
    name: 'Remind customers about overdue invoices',
    description: 'When an invoice becomes Overdue, sends the customer a polite reminder and gives the owner a payment follow-up.',
    trigger: 'updated',
    conditions: [is('status', 'Overdue')],
    onlyWhenNewlyMet: true,
    actions: [
      email(['customer.email'], 'Payment reminder: invoice {{name}}', 'Dear Customer,\n\nThis is a gentle reminder that invoice {{name}} dated {{invoiceDate}} was due on {{dueDate}}. The balance due is {{balanceDue}}.\n\nIf you have already paid, please share the UTR / cheque number so we can update our records.' + SIGN_OFF, 'owner'),
      followUp('Payment follow-up: invoice {{name}}', 0, 'High'),
    ],
  },
  {
    key: 'payment-receipt',
    object: 'Payment',
    name: 'Send payment receipts',
    description: 'When a payment is recorded, emails the customer a receipt with the amount and the balance still due on the invoice.',
    trigger: 'created',
    conditions: [],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['customer.email'],
        'Payment received — receipt {{name}}',
        'Dear Customer,\n\nWe have received your payment of {{amount}} on {{paymentDate}} by {{mode}} (Ref: {{reference}}). Thank you!\n\nReceipt No.: {{name}}\nAgainst invoice: {{invoice}}\nBalance due on the invoice: {{invoice.balanceDue}}' + SIGN_OFF,
      ),
    ],
  },

  /* Marketing */
  {
    key: 'contact-welcome',
    object: 'Contact',
    name: 'Welcome new contacts',
    description: 'Emails every new contact a short welcome note from their account owner.',
    industries: ['retail', 'education', 'hospitality', 'healthcare', 'professional'],
    trigger: 'created',
    conditions: [],
    onlyWhenNewlyMet: true,
    actions: [email(['email'], 'Welcome!', 'Dear {{firstName}},\n\nIt is a pleasure to be in touch. I will be your point of contact — just reply to this email whenever you need anything.' + SIGN_OFF, 'owner')],
  },

  /* Banking & financial services (industry pack) */
  {
    key: 'bank-deposit-email',
    object: 'BankTransaction',
    name: 'Email deposit confirmations with the new balance',
    description: 'When money is deposited, emails the account holder the amount and the new available balance.',
    industries: ['banking'],
    trigger: 'created',
    conditions: [is('transactionType', 'Deposit')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['account.holderEmail'],
        '{{amount}} deposited in your account {{account.maskedNumber}}',
        'Dear {{account}},\n\nWe are pleased to confirm that {{amount}} has been deposited in your {{account.accountType}} account {{account.maskedNumber}} on {{transactionDate}} by {{mode}}.\n\nTransaction No.: {{name}}\nReference: {{reference}}\nYour new available balance is {{account.currentBalance}}.\n\nIf you did not make this deposit, please call your branch immediately.\n\nThis is a system-generated message. Please do not share your PIN, OTP or password with anyone.' +
          SUPPORT_SIGN_OFF,
      ),
    ],
  },
  {
    key: 'bank-withdrawal-email',
    object: 'BankTransaction',
    name: 'Email withdrawal alerts with the new balance',
    description: 'When money is withdrawn, emails the account holder the amount and the balance left.',
    industries: ['banking'],
    trigger: 'created',
    conditions: [is('transactionType', 'Withdrawal')],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['account.holderEmail'],
        '{{amount}} withdrawn from your account {{account.maskedNumber}}',
        'Dear {{account}},\n\n{{amount}} has been withdrawn from your {{account.accountType}} account {{account.maskedNumber}} on {{transactionDate}} by {{mode}}.\n\nTransaction No.: {{name}}\nReference: {{reference}}\nYour available balance is now {{account.currentBalance}}.\n\nIf you did not make this withdrawal, please call your branch immediately to block your account.\n\nThis is a system-generated message. Please do not share your PIN, OTP or password with anyone.' +
          SUPPORT_SIGN_OFF,
      ),
    ],
  },
  {
    key: 'bank-txn-whatsapp',
    object: 'BankTransaction',
    name: 'WhatsApp alert for every transaction',
    description: 'Sends the account holder a short WhatsApp message for every deposit and withdrawal, with the balance.',
    industries: ['banking'],
    trigger: 'created',
    conditions: [],
    onlyWhenNewlyMet: true,
    actions: [{ type: 'whatsapp', to: 'account.holderMobile', message: '{{transactionType}} of {{amount}} in A/c {{account.maskedNumber}} on {{transactionDate}}. Avl Bal: {{account.currentBalance}}. Not you? Call your branch now.' }],
  },
  {
    key: 'bank-high-cash',
    object: 'BankTransaction',
    name: 'Flag cash transactions of ₹10 lakh or more',
    description: 'Emails the branch owner and creates a follow-up for any cash transaction of ₹10 lakh or more, for cash transaction reporting.',
    industries: ['banking'],
    trigger: 'created',
    conditions: [is('mode', 'Cash'), { field: 'amount', operator: 'greaterThan', value: '999999.99' }],
    onlyWhenNewlyMet: true,
    actions: [
      email(['ownerId.email'], 'High-value cash transaction {{name}}', 'A cash {{transactionType}} of {{amount}} was posted to account {{account.maskedNumber}} ({{account}}) on {{transactionDate}}.\n\nPAN quoted: {{panQuoted}}\n\nPlease review it for cash transaction reporting.'),
      followUp('Review high-value cash transaction {{name}}', 0, 'High'),
    ],
  },
  {
    key: 'bank-account-welcome',
    object: 'BankAccount',
    name: 'Welcome new account holders',
    description: 'Emails the holder of every new account a welcome note with the account type and masked number.',
    industries: ['banking'],
    trigger: 'created',
    conditions: [],
    onlyWhenNewlyMet: true,
    actions: [
      email(
        ['holderEmail'],
        'Welcome! Your {{accountType}} account is ready',
        'Dear {{name}},\n\nWelcome aboard! Your {{accountType}} account {{maskedNumber}} at our {{branch}} branch (IFSC {{ifsc}}) is now open.\n\nYou will get an alert on this email for every transaction.\n\nPlease never share your PIN, OTP or password with anyone — our staff will never ask for them.' +
          SUPPORT_SIGN_OFF,
      ),
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Alert rules                                                         */
/* ------------------------------------------------------------------ */

const CRM_ALERT_TEMPLATES: AlertTemplate[] = [
  /* Service */
  {
    key: 'ticket-resolution-required',
    object: 'Ticket',
    name: 'Resolution needed before resolving',
    description: 'Stops a ticket being Resolved or Closed without describing what was done.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(OR(ISPICKVAL(status, "Resolved"), ISPICKVAL(status, "Closed")), ISBLANK(resolution))',
    message: 'Describe the resolution before resolving or closing the ticket.',
    errorField: 'resolution',
  },
  {
    key: 'ticket-customer-required',
    object: 'Ticket',
    name: 'Ticket needs a customer or contact',
    description: 'Stops a ticket being saved without anyone to reply to.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(ISBLANK(customer), ISBLANK(contact))',
    message: 'Link a customer or a contact so the team can reach them.',
    errorField: 'customer',
  },
  {
    key: 'amc-dates',
    object: 'ServiceContract',
    name: 'End date after start date',
    description: 'Stops an AMC / warranty ending before it starts.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(NOT(ISBLANK(startDate)), NOT(ISBLANK(endDate)), endDate < startDate)',
    message: 'The end date can’t be before the start date.',
    errorField: 'endDate',
  },

  /* Sales */
  {
    key: 'enquiry-reachable',
    object: 'Enquiry',
    name: 'Enquiry needs a mobile or email',
    description: 'Stops an enquiry being saved with no way to follow up.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(ISBLANK(mobile), ISBLANK(email))',
    message: 'Enter a mobile number or an email so you can follow up.',
    errorField: 'mobile',
  },
  {
    key: 'contact-reachable',
    object: 'Contact',
    name: 'Contact needs a phone or email',
    description: 'Stops a contact being saved with no phone, mobile or email.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(ISBLANK(mobile), ISBLANK(phone), ISBLANK(email))',
    message: 'Enter a mobile, phone or email for this contact.',
    errorField: 'mobile',
  },
  {
    key: 'customer-gstin-regular',
    object: 'Customer',
    name: 'GSTIN for regular GST customers',
    description: 'Customers registered under regular GST need their GSTIN for tax invoices.',
    industries: ['manufacturing', 'wholesale', 'it', 'professional', 'logistics'],
    messageType: 'error',
    display: 'banner',
    formula: 'AND(ISPICKVAL(gstRegistration, "Regular"), ISBLANK(gstin))',
    message: 'Customers with Regular GST registration need a GSTIN.',
    errorField: 'gstin',
  },
  {
    key: 'deal-loss-reason',
    object: 'Deal',
    name: 'Loss reason for lost deals',
    description: 'Asks for a loss reason when a deal is marked Lost, so you learn why deals slip away.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(ISPICKVAL(stage, "Lost"), ISBLANK(lossReason))',
    message: 'Choose a loss reason when marking a deal Lost.',
    errorField: 'lossReason',
  },
  {
    key: 'deal-won-celebrate',
    object: 'Deal',
    name: 'Celebrate won deals',
    description: 'Shows a congratulations message when a deal moves to Won.',
    messageType: 'success',
    display: 'toast',
    formula: 'AND(ISCHANGED(stage), OR(ISPICKVAL(stage, "Won"), ISPICKVAL(stage, "PO Received"), ISPICKVAL(stage, "Onboarding")))',
    message: 'Congratulations on winning this deal! 🎉',
  },
  {
    key: 'quotation-validity',
    object: 'Quotation',
    name: 'Valid Until after the quotation date',
    description: 'Stops a quotation expiring before it is issued.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(NOT(ISBLANK(validUntil)), validUntil < quoteDate)',
    message: 'Valid Until can’t be before the quotation date.',
    errorField: 'validUntil',
  },
  {
    key: 'order-delivery-date',
    object: 'SalesOrder',
    name: 'Delivery date after the order date',
    description: 'Stops an expected delivery date earlier than the order date.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(NOT(ISBLANK(expectedDelivery)), expectedDelivery < orderDate)',
    message: 'Expected delivery can’t be before the order date.',
    errorField: 'expectedDelivery',
  },
  {
    key: 'invoice-due-date',
    object: 'Invoice',
    name: 'Due date after the invoice date',
    description: 'Stops an invoice falling due before it is raised.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(NOT(ISBLANK(dueDate)), dueDate < invoiceDate)',
    message: 'The due date can’t be before the invoice date.',
    errorField: 'dueDate',
  },
  {
    key: 'payment-positive',
    object: 'Payment',
    name: 'Payment amount above zero',
    description: 'Stops payments of zero or less being recorded.',
    messageType: 'error',
    display: 'banner',
    formula: 'amount <= 0',
    message: 'The payment amount must be more than zero.',
    errorField: 'amount',
  },
  {
    key: 'payment-reference',
    object: 'Payment',
    name: 'UTR / cheque number for non-cash payments',
    description: 'Asks for the UTR or cheque number for every payment that isn’t cash, so it can be reconciled with the bank.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(NOT(ISPICKVAL(mode, "Cash")), ISBLANK(reference))',
    message: 'Enter the UTR / cheque number for non-cash payments.',
    errorField: 'reference',
  },
  {
    key: 'payment-cash-limit',
    object: 'Payment',
    name: 'Block cash receipts of ₹2 lakh or more',
    description: 'Income-tax Section 269ST does not allow receiving ₹2 lakh or more in cash for one transaction.',
    messageType: 'error',
    display: 'banner',
    formula: 'AND(ISPICKVAL(mode, "Cash"), amount >= 200000)',
    message: 'Cash receipts of ₹2 lakh or more are not allowed (Income-tax Section 269ST). Ask for a bank transfer instead.',
    errorField: 'amount',
  },

  /* Banking & financial services (industry pack) */
  {
    key: 'bank-txn-positive',
    object: 'BankTransaction',
    name: 'Transaction amount above zero',
    description: 'Stops deposits or withdrawals of zero or less.',
    industries: ['banking'],
    messageType: 'error',
    display: 'banner',
    formula: 'amount <= 0',
    message: 'The amount must be more than zero.',
    errorField: 'amount',
  },
  {
    key: 'bank-pan-cash',
    object: 'BankTransaction',
    name: 'PAN for cash deposits of ₹50,000 or more',
    description: 'Income-tax Rule 114B requires the depositor’s PAN for cash deposits of ₹50,000 or more.',
    industries: ['banking'],
    messageType: 'error',
    display: 'banner',
    formula: 'AND(ISPICKVAL(transactionType, "Deposit"), ISPICKVAL(mode, "Cash"), amount >= 50000, ISBLANK(panQuoted))',
    message: 'Cash deposits of ₹50,000 or more need the depositor’s PAN (Income-tax Rule 114B).',
    errorField: 'panQuoted',
  },
  {
    key: 'bank-txn-reference',
    object: 'BankTransaction',
    name: 'UTR / cheque number for non-cash transactions',
    description: 'Asks for the UTR or cheque number for every transaction that isn’t cash or an internal transfer.',
    industries: ['banking'],
    messageType: 'error',
    display: 'banner',
    formula: 'AND(NOT(ISPICKVAL(mode, "Cash")), NOT(ISPICKVAL(mode, "Internal Transfer")), ISBLANK(reference))',
    message: 'Enter the UTR / cheque number for this transaction.',
    errorField: 'reference',
  },
  {
    key: 'bank-txn-locked',
    object: 'BankTransaction',
    name: 'Posted transactions can’t be changed',
    description: 'Stops the amount, type or account of a posted transaction being edited. Reverse it and post a new one instead.',
    industries: ['banking'],
    messageType: 'error',
    display: 'banner',
    formula: 'AND(NOT(ISNEW()), OR(ISCHANGED(amount), ISCHANGED(transactionType), ISCHANGED(account)))',
    message: 'A posted transaction can’t be changed. Mark it Reversed and post a new transaction instead.',
  },
  {
    key: 'bank-ifsc-format',
    object: 'BankAccount',
    name: 'Valid IFSC code',
    description: 'Checks the IFSC is 11 characters: 4 letters, a zero, then 6 letters or digits.',
    industries: ['banking'],
    messageType: 'error',
    display: 'banner',
    formula: 'AND(NOT(ISBLANK(ifsc)), NOT(REGEX(UPPER(ifsc), "[A-Z]{4}0[A-Z0-9]{6}")))',
    message: 'Enter a valid IFSC, e.g. SBIN0001234.',
    errorField: 'ifsc',
  },
];

/** Every ready-made automation and alert rule: the CRM's, then the other apps' (app-templates.ts). */
export const AUTOMATION_TEMPLATES: AutomationTemplate[] = [...CRM_AUTOMATION_TEMPLATES, ...APP_AUTOMATION_TEMPLATES];
export const ALERT_TEMPLATES: AlertTemplate[] = [...CRM_ALERT_TEMPLATES, ...APP_ALERT_TEMPLATES];

export const automationTemplate = (key: string) => AUTOMATION_TEMPLATES.find((t) => t.key === key) ?? null;
export const alertTemplate = (key: string) => ALERT_TEMPLATES.find((t) => t.key === key) ?? null;

/** Templates for one object, the ones recommended for the industry first. */
export function templatesFor<T extends { object: string; industries?: readonly string[] }>(list: T[], objectApi: string, industry: string | null | undefined): (T & { recommended: boolean })[] {
  return list
    .filter((t) => t.object === objectApi)
    .map((t) => ({ ...t, recommended: Boolean(industry && t.industries?.includes(industry)) }))
    .sort((a, b) => Number(b.recommended) - Number(a.recommended));
}
