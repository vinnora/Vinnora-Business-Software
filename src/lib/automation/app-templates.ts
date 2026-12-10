/**
 * Ready-made automations and alert rules for the services, Finance, Operations, Marketing and People
 * objects. Like the CRM ones in templates.ts, they are off until an admin switches them on. Client-safe.
 */
import type { AutomationAction, FilterCondition } from '@/lib/db/schema';
import type { IndustryKey } from '@/lib/industries';
import type { AlertTemplate, AutomationTemplate } from './templates';

const SIGN_OFF = '\n\nRegards,\n{{ownerId}}';
const HR_SIGN_OFF = '\n\nRegards,\nHR Team';
const is = (field: string, value: string): FilterCondition => ({ field, operator: 'equals', value });
const filled = (field: string): FilterCondition => ({ field, operator: 'isNotBlank', value: '' });
const below = (field: string, value: string): FilterCondition => ({ field, operator: 'lessThan', value });
const email = (to: string[], subject: string, body: string, from: 'owner' | 'company' = 'company'): AutomationAction => ({ type: 'email', from, to, otherTo: '', subject, body });
const whatsapp = (to: string, message: string): AutomationAction => ({ type: 'whatsapp', to, message });
const followUp = (subject: string, dueInDays: number, priority = 'Normal'): AutomationAction => ({ type: 'followUp', subject, dueInDays, assignTo: 'owner', priority });
const setValue = (field: string, value: string, target = 'this'): AutomationAction => ({ type: 'updateField', target, field, mode: 'value', value });
const setToday = (field: string, target = 'this'): AutomationAction => ({ type: 'updateField', target, field, mode: 'today', days: 0 });

/** Shorthand for "when <field> becomes <value>" automations. */
const when = (
  key: string,
  object: string,
  name: string,
  description: string,
  conditions: FilterCondition[],
  actions: AutomationAction[],
  o: { trigger?: AutomationTemplate['trigger']; industries?: IndustryKey[] } = {},
): AutomationTemplate => ({ key, object, name, description, trigger: o.trigger ?? 'createdOrUpdated', conditions, onlyWhenNewlyMet: true, actions, ...(o.industries ? { industries: o.industries } : {}) });

const MAKERS: IndustryKey[] = ['manufacturing', 'automobile'];
const PROJECT_FIRMS: IndustryKey[] = ['it', 'professional', 'realestate'];
const BOOKINGS: IndustryKey[] = ['healthcare', 'hospitality', 'education', 'automobile', 'professional'];

/* ------------------------------------------------------------------ */
/* Automations                                                         */
/* ------------------------------------------------------------------ */

export const APP_AUTOMATION_TEMPLATES: AutomationTemplate[] = [
  /* CRM: services */
  when(
    'appointment-confirm',
    'Appointment',
    'Confirm bookings on email and WhatsApp',
    'When an appointment is booked, sends the customer the date, time and booking number by email and WhatsApp.',
    [],
    [
      email(['email', 'contact.email'], 'Your appointment is booked — {{name}}', 'Dear {{bookedBy}},\n\nThank you for booking {{appointmentType}}.\n\nBooking No.: {{name}}\nWhen: {{startAt}}\n\nIf you need to change the time, just reply to this email.' + SIGN_OFF),
      whatsapp('mobile', 'Hi {{bookedBy}}, your {{appointmentType}} is booked for {{startAt}}. Booking No. {{name}}. Reply here to reschedule.'),
    ],
    { trigger: 'created', industries: BOOKINGS },
  ),
  when('appointment-no-show', 'Appointment', 'Reschedule no-shows', 'When an appointment is marked No-show, gives the owner a follow-up tomorrow to offer a new slot.', [is('status', 'No-show')], [followUp('Offer {{bookedBy}} a new slot (missed {{name}})', 1)], {
    industries: BOOKINGS,
  }),
  when('chat-missed', 'ChatConversation', 'Call back missed chats', 'When a live chat is Missed, gives the owner a high-priority follow-up to call the visitor back today.', [is('status', 'Missed')], [followUp('Call back {{visitorName}} ({{mobile}}): missed {{channel}}', 0, 'High')]),
  when(
    'project-kickoff',
    'Project',
    'Tell the customer their project has started',
    'When a project moves to In Progress, emails the customer the project name, manager and deadline.',
    [is('status', 'In Progress')],
    [email(['customer.email'], 'Your project {{name}} has started', 'Dear Customer,\n\nWe have started work on {{name}}.\n\nProject manager: {{projectManager}}\nTarget completion: {{endDate}}\n\nWe will keep you updated at every milestone.' + SIGN_OFF, 'owner')],
    { industries: PROJECT_FIRMS },
  ),
  when(
    'project-completed',
    'Project',
    'Bill completed projects',
    'When a project is Completed, emails the customer and gives the owner a follow-up to raise the final invoice.',
    [is('status', 'Completed')],
    [
      email(['customer.email'], '{{name}} is complete', 'Dear Customer,\n\nWe are happy to let you know that {{name}} is complete. Thank you for working with us.\n\nPlease reply to this email if anything needs attention.' + SIGN_OFF, 'owner'),
      followUp('Raise the final invoice for {{name}} ({{billableValue}} billable)', 1),
    ],
    { industries: PROJECT_FIRMS },
  ),
  when('task-assigned', 'ProjectTask', 'Email people their new tasks', 'When a task is assigned to someone, emails them the task, project and due date.', [filled('assignedTo')], [
    email(['assignedTo.email'], 'New task: {{name}}', 'You have been assigned a task on {{project}}.\n\nTask: {{name}}\nPriority: {{priority}}\nDue: {{dueDate}}\n\n{{description}}', 'owner'),
  ]),
  when('timesheet-rejected', 'Timesheet', 'Tell people when a timesheet is sent back', 'When a timesheet is Rejected, emails the employee to correct it.', [is('status', 'Rejected')], [
    email(['employee.workEmail'], 'Please correct timesheet {{name}}', 'Your timesheet {{name}} for {{workDate}} ({{hours}} hours on {{project}}) was sent back. Please correct it and submit again.', 'owner'),
  ]),
  when('shift-published', 'Shift', 'Send people their shifts', 'When a shift is Published, emails and WhatsApps the employee when and where they work.', [is('status', 'Published')], [
    email(['employee.workEmail'], 'Your shift: {{startAt}}', 'Hi {{employee}},\n\nYou are on the {{role}} shift from {{startAt}} to {{endAt}} at {{location}}.\n\nPlease confirm, or ask for a swap if you can’t make it.', 'owner'),
    whatsapp('employee.mobile', 'Hi {{employee}}, your {{role}} shift: {{startAt}} to {{endAt}} at {{location}}.'),
  ]),

  /* Finance */
  when('vendor-bill-approved', 'VendorBill', 'Schedule payment of approved bills', 'When a vendor bill is Approved, gives the owner a follow-up on its due date to pay the vendor (net of TDS).', [is('status', 'Approved')], [
    followUp('Pay {{vendor}} {{netPayable}} against {{vendorInvoiceNo}} (due {{dueDate}})', 2),
  ]),
  when(
    'expense-claim-submitted',
    'ExpenseClaim',
    'Ask the approver to review expense claims',
    'When an expense claim is Submitted, records the date and emails the approver.',
    [is('status', 'Submitted')],
    [setToday('submittedOn'), email(['approver.email'], 'Expense claim {{name}} needs your approval', '{{employee}} has submitted expense claim {{name}} for {{totalAmount}}.\n\nPurpose: {{purpose}}\n\nPlease approve or reject it in Vinnora.', 'owner')],
  ),
  when(
    'expense-claim-approved',
    'ExpenseClaim',
    'Reimburse approved expense claims',
    'When an expense claim is Approved, records the date, tells the employee, and gives the owner a follow-up to pay it.',
    [is('status', 'Approved')],
    [
      setToday('approvedOn'),
      email(['employee.workEmail'], 'Your expense claim {{name}} is approved', 'Your expense claim {{name}} ({{purpose}}) has been approved. {{toReimburse}} will be paid to your salary account.'),
      followUp('Reimburse {{employee}}: {{toReimburse}} for {{name}}', 2),
    ],
  ),
  when('expense-claim-rejected', 'ExpenseClaim', 'Tell employees when a claim is rejected', 'When an expense claim is Rejected, emails the employee with the approver’s comments.', [is('status', 'Rejected')], [
    email(['employee.workEmail'], 'Your expense claim {{name}} was not approved', 'Your expense claim {{name}} ({{purpose}}) was not approved.\n\nComments: {{approverComments}}'),
  ]),
  when(
    'sign-request-sent',
    'SignRequest',
    'Send documents for signature',
    'When a sign request is Sent, records the date and emails the customer the document link.',
    [is('status', 'Sent')],
    [setToday('sentOn'), email(['customer.email'], 'Please sign: {{name}}', 'Dear Customer,\n\nPlease review and sign {{name}}:\n{{documentUrl}}\n\n{{message}}\n\nThe link is valid until {{expiresOn}}.' + SIGN_OFF, 'owner')],
  ),
  when('sign-request-signed', 'SignRequest', 'Close out signed documents', 'When a sign request is Signed, records the completion date and emails the owner.', [is('status', 'Signed')], [
    setToday('completedOn'),
    email(['ownerId.email'], 'Signed: {{name}}', '{{name}} has been signed by everyone ({{signedCount}} signatures).'),
  ]),

  /* Operations */
  when('po-sent', 'PurchaseOrder', 'Email purchase orders to the vendor', 'When a purchase order is Sent, emails the vendor the PO number, value and expected delivery date.', [is('status', 'Sent')], [
    email(['vendor.email'], 'Purchase Order {{name}}', 'Dear {{vendor}},\n\nPlease find our Purchase Order {{name}} dated {{orderDate}} for {{grandTotal}} (incl. GST).\n\nExpected delivery: {{expectedDate}}\nPayment terms: {{paymentTerms}}\n\nKindly confirm acceptance and the dispatch date.' + SIGN_OFF, 'owner'),
  ]),
  when('po-received', 'PurchaseOrder', 'Match the vendor bill after goods are received', 'When a purchase order is Received, gives the owner a follow-up to book the vendor bill.', [is('status', 'Received')], [followUp('Book the vendor bill for {{name}} ({{vendor}})', 1)]),
  when('work-order-done', 'WorkOrder', 'Record when work orders finish', 'When a work order is Done, records today as the finish date.', [is('status', 'Done')], [setToday('actualEnd')], { industries: MAKERS }),
  when(
    'maintenance-breakdown',
    'MaintenanceRequest',
    'Escalate breakdowns',
    'When a breakdown is reported, marks the equipment Broken Down, emails the technician and gives the owner an urgent follow-up.',
    [is('maintenanceType', 'Corrective (Breakdown)')],
    [
      setValue('status', 'Broken Down', 'equipment'),
      email(['technician.email'], 'Breakdown: {{equipment}}', 'A breakdown has been reported on {{equipment}}.\n\n{{name}}\nPriority: {{priority}}\n\n{{description}}'),
      followUp('Get {{equipment}} running again', 0, 'High'),
    ],
    { trigger: 'created', industries: MAKERS },
  ),
  when('maintenance-started', 'MaintenanceRequest', 'Show equipment as under maintenance', 'When a maintenance request is In Progress, marks the equipment Under Maintenance.', [is('stage', 'In Progress')], [
    setValue('status', 'Under Maintenance', 'equipment'),
  ]),
  when(
    'maintenance-repaired',
    'MaintenanceRequest',
    'Put repaired equipment back in service',
    'When a request is Repaired, marks the equipment Running and sets its last maintenance date to today, which moves the next preventive maintenance date on.',
    [is('stage', 'Repaired')],
    [setValue('status', 'Running', 'equipment'), setToday('lastMaintenance', 'equipment')],
  ),
  when('quality-check-failed', 'QualityCheck', 'Follow up failed quality checks', 'When a quality check Fails, emails the owner and gives them an urgent follow-up to raise a quality alert.', [is('result', 'Fail')], [
    email(['ownerId.email'], 'QC failed: {{product}} ({{name}})', 'Quality check {{name}} ({{checkType}}) on {{product}}, batch {{batchNo}}, has failed with a defect rate of {{defectRate}}.\n\nPlease hold the batch and raise a quality alert.'),
    followUp('Raise a quality alert for {{product}} batch {{batchNo}}', 0, 'High'),
  ], { industries: MAKERS }),
  when('quality-alert-critical', 'QualityAlert', 'Escalate critical quality alerts', 'When a quality alert is Critical, emails the person it is assigned to and gives the owner a follow-up today.', [is('severity', 'Critical')], [
    email(['assignedTo.email', 'ownerId.email'], 'CRITICAL quality alert: {{name}}', 'A critical quality alert has been raised on {{product}}.\n\n{{description}}\n\nPlease start the investigation today.'),
    followUp('Critical quality alert: {{name}}', 0, 'High'),
  ]),
  when('eco-approved', 'EngineeringChange', 'Tell the requester when a change is approved', 'When an engineering change is Approved, emails the person who asked for it.', [is('stage', 'Approved')], [
    email(['requestedBy.email'], 'Engineering change approved: {{name}}', '{{name}} ({{ecoNumber}}) for {{product}} has been approved.\n\nRevision {{fromRevision}} → {{toRevision}}, effective {{effectiveDate}}.'),
  ], { industries: MAKERS }),

  /* Marketing */
  when('campaign-completed', 'Campaign', 'Review campaign results', 'When a campaign is Completed, gives the owner a follow-up to review its enquiries, cost per enquiry and conversions.', [is('status', 'Completed')], [
    followUp('Review results of {{name}}: {{enquiryCount}} enquiries at {{costPerEnquiry}} each', 1),
  ]),
  when('survey-thank-you', 'SurveyResponse', 'Thank people for survey responses', 'When a survey response comes in with an email address, thanks the respondent.', [filled('email')], [
    email(['email'], 'Thank you for your feedback', 'Dear {{respondentName}},\n\nThank you for taking the time to answer our survey. Your feedback helps us serve you better.' + SIGN_OFF),
  ], { trigger: 'created' }),
  when(
    'survey-detractor',
    'SurveyResponse',
    'Call back unhappy customers',
    'When someone scores 6 or less, marks the response for follow-up and gives the owner a high-priority call for today.',
    [below('score', '7')],
    [setValue('needsFollowUp', 'true'), followUp('Call {{respondentName}} ({{mobile}}): scored {{score}}/10', 0, 'High')],
    { trigger: 'created' },
  ),

  /* People */
  when(
    'employee-welcome',
    'Employee',
    'Welcome new joiners',
    'When an employee is added, emails them a welcome and gives the owner a follow-up to set up their laptop, email and ID card.',
    [],
    [
      email(['workEmail', 'personalEmail'], 'Welcome to the team, {{name}}!', 'Dear {{name}},\n\nWelcome aboard! We are delighted to have you join us as {{designation}} on {{dateOfJoining}}.\n\nYour manager, {{manager}}, will take you through your first week.' + HR_SIGN_OFF),
      followUp('Onboard {{name}}: laptop, email, ID card, PF and bank details', 0),
    ],
    { trigger: 'created' },
  ),
  when('leave-submitted', 'LeaveRequest', 'Ask the approver to review leave', 'When a leave request is Submitted, emails the approver.', [is('status', 'Submitted')], [
    email(['approver.email'], 'Leave request from {{employee}}', '{{employee}} has asked for {{leaveType}} from {{fromDate}} to {{toDate}} ({{days}} days).\n\nReason: {{reason}}\n\nPlease approve or reject it in Vinnora.'),
  ]),
  when('leave-approved', 'LeaveRequest', 'Confirm approved leave', 'When leave is Approved, records the date and emails the employee.', [is('status', 'Approved')], [
    setToday('decidedOn'),
    email(['employee.workEmail'], 'Your leave is approved', 'Your {{leaveType}} from {{fromDate}} to {{toDate}} ({{days}} days) has been approved.' + HR_SIGN_OFF),
  ]),
  when('leave-rejected', 'LeaveRequest', 'Tell employees when leave is rejected', 'When leave is Rejected, records the date and emails the employee the approver’s comments.', [is('status', 'Rejected')], [
    setToday('decidedOn'),
    email(['employee.workEmail'], 'Your leave request was not approved', 'Your {{leaveType}} request from {{fromDate}} to {{toDate}} was not approved.\n\nComments: {{approverComments}}' + HR_SIGN_OFF),
  ]),
  when('applicant-received', 'Applicant', 'Acknowledge job applications', 'When an applicant is added, emails them that their application has been received.', [], [
    email(['email'], 'We have received your application — {{jobOpening}}', 'Dear {{name}},\n\nThank you for applying for {{jobOpening}}. Our team is reviewing your profile and will be in touch if it is a good match.' + HR_SIGN_OFF),
  ], { trigger: 'created' }),
  when('applicant-interview', 'Applicant', 'Send interview invitations', 'When an applicant moves to Interview, emails them the interview date and time.', [is('stage', 'Interview')], [
    email(['email'], 'Interview for {{jobOpening}}', 'Dear {{name}},\n\nWe would like to invite you for an interview for {{jobOpening}} on {{interviewAt}}.\n\nPlease reply to confirm.' + HR_SIGN_OFF),
  ]),
  when('applicant-offer', 'Applicant', 'Prepare offer letters', 'When an applicant reaches Offer Made, gives the owner a follow-up to send the offer letter for e-signature.', [is('stage', 'Offer Made')], [
    followUp('Send the offer letter to {{name}} ({{offeredCtc}}) for signature', 0, 'High'),
  ]),
  when('applicant-rejected', 'Applicant', 'Close applications politely', 'When an applicant is Rejected, thanks them and lets them know.', [is('stage', 'Rejected')], [
    email(['email'], 'Your application for {{jobOpening}}', 'Dear {{name}},\n\nThank you for your interest in {{jobOpening}} and for the time you gave us. After careful consideration we will not be moving ahead at this time. We will keep your profile for future openings.' + HR_SIGN_OFF),
  ]),
  when('appraisal-self-review', 'Appraisal', 'Invite self reviews', 'When an appraisal moves to Self Review, emails the employee to fill in their goals and achievements.', [is('status', 'Self Review')], [
    email(['employee.workEmail'], 'Your {{reviewPeriod}} appraisal: self review', 'Dear {{employee}},\n\nYour {{appraisalType}} appraisal for {{reviewPeriod}} is open. Please complete your self review by {{dueDate}}.' + HR_SIGN_OFF),
  ]),
  when('appraisal-completed', 'Appraisal', 'Share completed appraisals', 'When an appraisal is Completed, emails the employee their final rating.', [is('status', 'Completed')], [
    email(['employee.workEmail'], 'Your {{reviewPeriod}} appraisal', 'Dear {{employee}},\n\nYour appraisal for {{reviewPeriod}} is complete. Final rating: {{finalRating}}.\n\nYour reviewer will discuss the details with you.' + HR_SIGN_OFF),
  ]),
  when('payslip-paid', 'Payslip', 'Tell employees their salary is paid', 'When a payslip is Paid, records the date and emails the employee their net pay.', [is('status', 'Paid')], [
    setToday('paidOn'),
    email(['employee.workEmail'], 'Your salary has been credited', 'Dear {{employee}},\n\nYour salary for {{payrollRun}} has been credited.\n\nGross: {{gross}}\nDeductions: {{totalDeductions}}\nNet pay: {{netPay}}' + HR_SIGN_OFF),
  ]),

  /* Finance: accounting and payments */
  when('invoice-from-sales-order', 'SalesOrder', 'Invoice delivered orders', 'When a sales order is Delivered, creates a draft invoice with its lines for finance to check and issue.', [is('status', 'Delivered')], [
    { type: 'draftInvoice', issue: false },
  ]),
  when(
    'invoice-from-delivery',
    'StockMove',
    'Invoice each delivery',
    'When a delivery is Done, creates a draft invoice for the delivered quantity at the sales order price (for orders delivered in parts).',
    [is('moveType', 'Delivery'), is('status', 'Done'), filled('salesOrder')],
    [{ type: 'draftInvoice', issue: false }],
    { industries: MAKERS },
  ),
  when(
    'invoice-from-timesheets',
    'Project',
    'Invoice hours when a project is completed',
    'When a Time & Material project is Completed, creates a draft invoice for its billable hours not invoiced yet.',
    [is('status', 'Completed'), is('billing', 'Time & Material')],
    [{ type: 'draftInvoice', issue: false }],
    { industries: PROJECT_FIRMS },
  ),
  when('online-payment-check', 'OnlinePayment', 'Confirm payments customers report', 'When a customer reports a UPI or bank payment from the pay page, gives the owner a follow-up to check it reached the bank and mark it Success.', [is('status', 'Pending'), filled('utr')], [
    followUp('Check UTR {{utr}} for {{amount}} ({{invoice}}) and mark the online payment Success', 0, 'High'),
  ], { trigger: 'created' }),
  when('online-payment-thanks', 'OnlinePayment', 'Thank customers for online payments', 'When an online payment succeeds, thanks the customer by email.', [is('status', 'Success')], [
    email(['customer.email'], 'Payment received: {{amount}} for {{invoice}}', 'Dear {{customer}},\n\nThank you. We have received {{amount}} against invoice {{invoice}} (reference {{utr}}).' + SIGN_OFF),
  ]),
  when('credit-note-issued', 'CreditNote', 'Send customers their credit note', 'When a customer credit note is Issued, emails the customer the details.', [is('noteType', 'Customer Credit Note'), is('status', 'Issued')], [
    email(['customer.email'], 'Credit note {{name}} for {{total}}', 'Dear {{customer}},\n\nWe have issued credit note {{name}} for {{total}} against invoice {{invoice}} ({{reason}}). It will be {{settlement}}.' + SIGN_OFF),
  ]),
  when('refund-due', 'CreditNote', 'Refund credit notes', 'When a credit note to be settled by refund is Issued, gives the owner a follow-up to pay the refund.', [is('settlement', 'Refund'), is('status', 'Issued')], [
    followUp('Refund {{total}} to {{customer}}{{vendor}} for credit note {{name}}', 2, 'High'),
  ]),
  when('vendor-payment-advice', 'VendorPayment', 'Send payment advice to vendors', 'When a vendor payment is Paid, emails the vendor the amount, bill and reference.', [is('status', 'Paid')], [
    email(['vendor.email'], 'Payment advice: {{amount}} for {{vendorBill}}', 'Dear {{vendor}},\n\nWe have paid {{amount}} by {{mode}} against {{vendorBill}} on {{paymentDate}}. Reference: {{reference}}{{chequeNo}}.\n\nTDS, if any, has been deducted as per the bill.' + SIGN_OFF),
  ]),
  when('mandate-active', 'Mandate', 'Confirm direct debit mandates', 'When a mandate becomes Active, confirms the limit and frequency to the customer.', [is('status', 'Active')], [
    email(['customer.email'], 'Your {{mandateType}} mandate is active', 'Dear {{customer}},\n\nYour {{mandateType}} mandate {{name}} is now active, for up to {{maxAmount}} {{frequency}}. We will notify you before each debit.' + SIGN_OFF),
  ]),
  when('subscription-welcome', 'Subscription', 'Welcome new subscribers', 'When a subscription becomes Active, emails the customer the plan, amount and first billing date.', [is('status', 'Active')], [
    email(['customer.email'], 'Your subscription {{name}} is active', 'Dear {{customer}},\n\nYour {{billingPeriod}} subscription to {{product}} is active: {{recurringAmount}} plus GST per period, first billed on {{nextInvoiceDate}}.' + SIGN_OFF),
  ]),
  when('period-closing', 'FiscalPeriod', 'Work through the closing checklist', 'When a period moves to Closing, gives the owner a follow-up to finish the checklist and close it.', [is('status', 'Closing')], [
    followUp('Close {{name}}: reconcile banks, post depreciation and deferrals, review statements', 3),
  ]),
  when('asset-disposed', 'Asset', 'Book asset disposals', 'When an asset is Disposed or Sold, gives the owner a follow-up to post the disposal and any profit or loss.', [is('status', 'Disposed')], [
    followUp('Post the disposal of {{name}} (book value {{bookValue}}, sale value {{saleValue}})', 1),
  ]),
  when('bank-connection-expired', 'BankConnection', 'Renew bank feed consent', 'When a bank connection expires or fails, gives the owner a follow-up to renew the consent.', [is('status', 'Expired')], [
    followUp('Renew the bank feed consent for {{name}}', 1, 'High'),
  ]),
];

/* ------------------------------------------------------------------ */
/* Alert rules                                                         */
/* ------------------------------------------------------------------ */

const rule = (key: string, object: string, name: string, description: string, formula: string, message: string, errorField?: string, industries?: IndustryKey[]): AlertTemplate => ({
  key,
  object,
  name,
  description,
  messageType: 'error',
  display: 'banner',
  formula,
  message,
  ...(errorField ? { errorField } : {}),
  ...(industries ? { industries } : {}),
});
const endBeforeStart = (start: string, end: string) => `AND(NOT(ISBLANK(${start})), NOT(ISBLANK(${end})), ${end} < ${start})`;

export const APP_ALERT_TEMPLATES: AlertTemplate[] = [
  rule('appointment-end', 'Appointment', 'Appointment ends after it starts', 'Stops an appointment ending before it begins.', endBeforeStart('startAt', 'endAt'), 'The appointment must end after it starts.', 'endAt'),
  rule('project-dates', 'Project', 'Deadline after the start date', 'Stops a project deadline before its start date.', endBeforeStart('startDate', 'endDate'), 'The deadline can’t be before the start date.', 'endDate'),
  rule('timesheet-hours', 'Timesheet', 'Hours between 0 and 24', 'Stops timesheets of zero hours or more than a day.', 'OR(hours <= 0, hours > 24)', 'Enter between 0 and 24 hours.', 'hours'),
  rule('timesheet-where', 'Timesheet', 'Say what the time was spent on', 'Asks for a project, task or ticket on every timesheet.', 'AND(ISBLANK(project), ISBLANK(task), ISBLANK(ticket))', 'Choose the project, task or ticket this time was spent on.', 'project'),
  rule('shift-end', 'Shift', 'Shift ends after it starts', 'Stops a shift ending before it begins.', 'endAt <= startAt', 'The shift must end after it starts.', 'endAt'),

  rule('journal-one-side', 'JournalLine', 'Debit or credit, not both', 'Each journal line must have either a debit or a credit.', 'OR(AND(BLANKVALUE(debit, 0) > 0, BLANKVALUE(credit, 0) > 0), AND(BLANKVALUE(debit, 0) <= 0, BLANKVALUE(credit, 0) <= 0))', 'Enter either a debit or a credit on this line, not both.', 'debit'),
  rule('vendor-bill-tds', 'VendorBill', 'TDS rate for TDS sections', 'Asks for the TDS rate when a TDS section is chosen.', 'AND(NOT(ISBLANK(tdsSection)), NOT(ISPICKVAL(tdsSection, "None")), BLANKVALUE(tdsRate, 0) = 0)', 'Enter the TDS rate for this section.', 'tdsRate'),
  rule('vendor-bill-due', 'VendorBill', 'Due date on or after the bill date', 'Stops a vendor bill falling due before its bill date.', endBeforeStart('billDate', 'dueDate'), 'The due date can’t be before the bill date.', 'dueDate'),
  rule('vendor-bill-overpaid', 'VendorBill', 'No overpayment', 'Stops the amount paid going above the net payable.', 'BLANKVALUE(amountPaid, 0) > netPayable', 'The amount paid is more than the net payable.', 'amountPaid'),
  rule('expense-positive', 'Expense', 'Expense amount above zero', 'Stops expenses of zero or less.', 'amount <= 0', 'The amount must be more than zero.', 'amount'),
  rule('expense-bill', 'Expense', 'Bill number for ₹2,000 and above', 'Asks for the bill or receipt number on expenses of ₹2,000 or more.', 'AND(amount >= 2000, ISBLANK(billNumber))', 'Expenses of ₹2,000 or more need a bill or receipt number.', 'billNumber'),
  rule('sign-request-expiry', 'SignRequest', 'Expiry after sending', 'Stops a sign request expiring before it was sent.', endBeforeStart('sentOn', 'expiresOn'), 'The expiry date can’t be before the date it was sent.', 'expiresOn'),
  rule('esg-period', 'EsgRecord', 'Period end after start', 'Stops ESG records whose period ends before it starts.', endBeforeStart('periodStart', 'periodEnd'), 'The period must end after it starts.', 'periodEnd'),

  rule('vendor-gstin-regular', 'Vendor', 'GSTIN for registered vendors', 'Asks for the GSTIN of vendors with Regular GST registration, so input tax credit can be claimed.', 'AND(ISPICKVAL(gstRegistration, "Regular"), ISBLANK(gstin))', 'Enter the GSTIN for a registered vendor.', 'gstin'),
  rule('po-expected-date', 'PurchaseOrder', 'Delivery on or after the order date', 'Stops an expected delivery date before the order date.', endBeforeStart('orderDate', 'expectedDate'), 'Expected delivery can’t be before the order date.', 'expectedDate'),
  rule('stock-move-qty', 'StockMove', 'Quantity above zero', 'Stops stock movements of zero or less; the movement type says which way the stock goes.', 'quantity <= 0', 'Enter a quantity above zero. Choose the movement type for stock going out.', 'quantity'),
  rule('stock-move-done-locked', 'StockMove', 'Done movements can’t be changed', 'Stops the product, warehouse, type or quantity of a Done movement being edited. Cancel it and make a new one instead.', 'AND(NOT(ISNEW()), ISPICKVAL(PRIORVALUE(status), "Done"), OR(ISCHANGED(quantity), ISCHANGED(product), ISCHANGED(warehouse), ISCHANGED(moveType)))', 'This movement is Done. Cancel it and record a new movement instead.'),
  rule('work-order-made', 'WorkOrder', 'Can’t make more than ordered', 'Stops the quantity made going above the quantity to make.', 'BLANKVALUE(producedQty, 0) > quantity', 'The quantity made is more than the quantity to make.', 'producedQty', MAKERS),
  rule('qc-fail-defects', 'QualityCheck', 'Defects for failed checks', 'Asks for the number of defects when a check fails.', 'AND(ISPICKVAL(result, "Fail"), BLANKVALUE(defectsFound, 0) = 0)', 'Enter the number of defects found.', 'defectsFound'),
  rule('qc-defects-sample', 'QualityCheck', 'Defects within the sample', 'Stops more defects than the sample size.', 'AND(BLANKVALUE(sampleSize, 0) > 0, BLANKVALUE(defectsFound, 0) > sampleSize)', 'Defects found can’t be more than the sample size.', 'defectsFound'),
  rule('quality-alert-capa', 'QualityAlert', 'Corrective action before closing', 'Asks for the root cause and corrective action before a quality alert is closed.', 'AND(ISPICKVAL(stage, "Closed"), OR(ISBLANK(rootCause), ISBLANK(correctiveAction)))', 'Enter the root cause and corrective action before closing.', 'correctiveAction'),
  rule('eco-reason', 'EngineeringChange', 'Reason before review', 'Asks why the change is needed before it goes for review.', 'AND(NOT(ISPICKVAL(stage, "Draft")), ISBLANK(reason))', 'Enter the reason for the change before sending it for review.', 'reason', MAKERS),

  rule('campaign-dates', 'Campaign', 'End date after start date', 'Stops a campaign ending before it starts.', endBeforeStart('startDate', 'endDate'), 'The end date can’t be before the start date.', 'endDate'),
  rule('whatsapp-opt-in', 'WhatsappCampaign', 'Marketing only to opted-in contacts', 'WhatsApp marketing messages may only go to people who opted in.', 'AND(ISPICKVAL(templateCategory, "Marketing"), NOT(optedInOnly))', 'Marketing messages on WhatsApp can only be sent to people who opted in.', 'optedInOnly'),
  rule('sms-length', 'SmsCampaign', 'One SMS (160 characters)', 'Keeps SMS campaigns to a single 160-character message.', 'LEN(message) > 160', 'Keep the message to 160 characters so it goes as one SMS.', 'message'),
  rule('survey-score', 'SurveyResponse', 'Score from 0 to 10', 'Stops scores outside 0–10.', 'AND(NOT(ISBLANK(score)), OR(score < 0, score > 10))', 'The score must be from 0 to 10.', 'score'),

  rule('leave-dates', 'LeaveRequest', 'Leave ends on or after it starts', 'Stops leave that ends before it starts.', 'toDate < fromDate', 'The leave can’t end before it starts.', 'toDate'),
  rule('leave-half-day', 'LeaveRequest', 'Half day is one date', 'A half day must start and end on the same date.', 'AND(halfDay, toDate <> fromDate)', 'For a half day, use the same From and To date.', 'toDate'),
  rule('employee-exit-date', 'Employee', 'Last working day for leavers', 'Asks for the last working day when an employee resigns or is terminated.', 'AND(OR(ISPICKVAL(status, "Resigned"), ISPICKVAL(status, "On Notice"), ISPICKVAL(status, "Terminated")), ISBLANK(lastWorkingDay))', 'Enter the last working day.', 'lastWorkingDay'),
  rule('employee-uan-format', 'Employee', 'Valid UAN', 'Checks the UAN is 12 digits.', 'AND(NOT(ISBLANK(uan)), NOT(REGEX(uan, "[0-9]{12}")))', 'The UAN must be 12 digits.', 'uan'),
  rule('payslip-days', 'Payslip', 'Paid days within working days', 'Stops paid days going above working days.', 'paidDays > workingDays', 'Paid days can’t be more than working days.', 'paidDays'),
  rule('applicant-offer-ctc', 'Applicant', 'Offered CTC for offers', 'Asks for the offered CTC when an offer is made.', 'AND(OR(ISPICKVAL(stage, "Offer Made"), ISPICKVAL(stage, "Hired")), ISBLANK(offeredCtc))', 'Enter the offered CTC.', 'offeredCtc'),
  rule('applicant-joining', 'Applicant', 'Joining date for hires', 'Asks for the joining date when an applicant is hired.', 'AND(ISPICKVAL(stage, "Hired"), ISBLANK(joiningDate))', 'Enter the joining date.', 'joiningDate'),
  rule('appraisal-final-rating', 'Appraisal', 'Final rating before completing', 'Asks for the final rating before an appraisal is completed.', 'AND(ISPICKVAL(status, "Completed"), ISBLANK(finalRating))', 'Choose the final rating before completing the appraisal.', 'finalRating'),
  rule('appraisal-ratings', 'Appraisal', 'Ratings from 1 to 5', 'Keeps self and manager ratings between 1 and 5.', 'OR(AND(NOT(ISBLANK(selfRating)), OR(selfRating < 1, selfRating > 5)), AND(NOT(ISBLANK(managerRating)), OR(managerRating < 1, managerRating > 5)))', 'Ratings must be from 1 to 5.'),
  rule('vehicle-log-amount', 'VehicleLog', 'Amount above zero', 'Stops vehicle logs of zero or less.', 'amount <= 0', 'The amount must be more than zero.', 'amount'),

  rule('credit-note-customer', 'CreditNote', 'Customer on customer credit notes', 'Asks for the customer on a customer credit note.', 'AND(ISPICKVAL(noteType, "Customer Credit Note"), ISBLANK(customer))', 'Choose the customer this credit note is for.', 'customer'),
  rule('credit-note-vendor', 'CreditNote', 'Vendor on vendor debit notes', 'Asks for the vendor on a vendor debit note.', 'AND(ISPICKVAL(noteType, "Vendor Debit Note"), ISBLANK(vendor))', 'Choose the vendor this debit note is for.', 'vendor'),
  rule('credit-note-amount', 'CreditNote', 'Credit note above zero', 'Stops credit notes of zero or less.', 'taxableAmount <= 0', 'The taxable value must be more than zero.', 'taxableAmount'),
  rule('statement-balanced', 'BankStatement', 'Statement balances before validating', 'Stops a statement being validated while its lines don’t add up to the ending balance.', 'AND(ISPICKVAL(status, "Validated"), ABS(difference) > 0.009)', 'The lines don’t add up to the ending balance yet. Check for missing or duplicate lines.', 'endingBalance'),
  rule('statement-line-one-side', 'BankStatementLine', 'Deposit or withdrawal, not both', 'Each statement line must be money in or money out.', 'AND(BLANKVALUE(deposit, 0) > 0, BLANKVALUE(withdrawal, 0) > 0)', 'Enter either a deposit or a withdrawal on this line, not both.', 'deposit'),
  rule('distribution-100', 'AnalyticDistributionModel', 'Shares add up to 100%', 'Stops a distribution template whose percentages don’t total 100.', 'ABS(totalPercent - 100) > 0.001', 'The shares must add up to 100%.', 'percent1'),
  rule('asset-life', 'Asset', 'Useful life above zero', 'Stops assets without a useful life.', 'usefulLifeMonths <= 0', 'Enter the useful life in months.', 'usefulLifeMonths'),
  rule('asset-salvage', 'Asset', 'Salvage below cost', 'Stops a salvage value at or above the cost.', 'BLANKVALUE(salvageValue, 0) >= cost', 'The salvage value must be less than the cost.', 'salvageValue'),
  rule('asset-wdv-rate', 'Asset', 'WDV rate for written down value', 'Asks for the rate when an asset is depreciated by written down value.', 'AND(ISPICKVAL(method, "Written Down Value (WDV)"), BLANKVALUE(wdvRate, 0) <= 0)', 'Enter the WDV rate (e.g. 15% for plant and machinery, 40% for computers).', 'wdvRate'),
  rule('deferral-months', 'DeferralSchedule', 'Spread over at least a month', 'Stops deferrals without a number of months.', 'months <= 0', 'Enter how many months to spread it over.', 'months'),
  rule('period-dates', 'FiscalPeriod', 'Period ends after it starts', 'Stops periods ending before they start.', endBeforeStart('startDate', 'endDate'), 'The period must end after it starts.', 'endDate'),
  rule('subscription-dates', 'Subscription', 'End date after the start', 'Stops a subscription ending before it starts.', endBeforeStart('startDate', 'endDate'), 'The end date can’t be before the start date.', 'endDate'),
  rule('vendor-payment-cheque', 'VendorPayment', 'Cheque number for cheques', 'Asks for the cheque number on cheque payments once they are paid.', 'AND(ISPICKVAL(mode, "Cheque"), NOT(ISPICKVAL(status, "Draft")), ISBLANK(chequeNo))', 'Enter the cheque number.', 'chequeNo'),
  rule('online-payment-amount', 'OnlinePayment', 'Payment above zero', 'Stops online payments of zero or less.', 'amount <= 0', 'The amount must be more than zero.', 'amount'),
  rule('currency-code', 'Currency', 'Three-letter currency code', 'Checks the currency code is three capital letters (ISO 4217).', 'NOT(REGEX(code, "[A-Z]{3}"))', 'Use the three-letter ISO code, e.g. USD.', 'code'),
  rule('mandate-dates', 'Mandate', 'Mandate valid until after it starts', 'Stops a mandate expiring before it starts.', endBeforeStart('startDate', 'endDate'), 'The end date can’t be before the start date.', 'endDate'),
];
