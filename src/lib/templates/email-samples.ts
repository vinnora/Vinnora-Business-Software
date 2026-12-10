/**
 * Ready-made email templates, per object. Email templates are common to every app: each object's
 * Templates tab offers its own, whichever app's settings it is opened from. Adding one copies it into
 * the workspace's Email Templates, where it can be changed. Client-safe.
 */

export interface EmailSample {
  key: string;
  name: string;
  subject: string;
  body: string;
  /** EmailTemplate.sendTo */
  sendTo: 'Record Contact' | 'Customer' | 'Record Owner' | 'Fixed Address';
  /** Copy the record owner, so they see what went out. */
  ccOwner?: boolean;
}

const SIGN = '\n\nRegards,\n{{ownerId.name}}';

export const EMAIL_SAMPLES: Record<string, EmailSample[]> = {
  Enquiry: [
    { key: 'enquiry-thanks', name: 'Thank you for your enquiry', sendTo: 'Record Contact', subject: 'Thank you for your enquiry', body: `Dear {{firstName}},\n\nThank you for getting in touch. I will call you shortly to understand your requirement and share the right options.${SIGN}` },
    { key: 'enquiry-followup', name: 'Follow-up after a call', sendTo: 'Record Contact', subject: 'Good speaking with you', body: `Dear {{firstName}},\n\nThank you for your time today. As discussed, I am sharing the details. Do let me know a convenient time for the next step.${SIGN}` },
  ],
  Deal: [{ key: 'deal-proposal', name: 'Proposal follow-up', sendTo: 'Record Contact', ccOwner: true, subject: 'Following up on our proposal: {{name}}', body: `Hello,\n\nI wanted to check whether you had a chance to review our proposal for {{name}}. Happy to answer any questions or adjust it to your needs.${SIGN}` }],
  Quotation: [
    { key: 'quote-send', name: 'Your quotation', sendTo: 'Record Contact', ccOwner: true, subject: 'Quotation {{name}} from {{ownerId.name}}', body: `Dear Sir/Madam,\n\nPlease find our quotation {{name}} for a total of ₹{{grandTotal}}, valid until {{validUntil}}.\n\nWe look forward to your order.${SIGN}` },
    { key: 'quote-reminder', name: 'Quotation expiring', sendTo: 'Record Contact', subject: 'Reminder: quotation {{name}} is valid until {{validUntil}}', body: `Dear Sir/Madam,\n\nA gentle reminder that our quotation {{name}} is valid until {{validUntil}}. Confirm before then to lock in these prices.${SIGN}` },
  ],
  SalesOrder: [{ key: 'order-confirmed', name: 'Order confirmed', sendTo: 'Record Contact', subject: 'Order {{name}} confirmed', body: `Dear Sir/Madam,\n\nThank you for your order. We have confirmed {{name}} and will keep you posted on dispatch.${SIGN}` }],
  Invoice: [
    { key: 'invoice-send', name: 'Invoice', sendTo: 'Record Contact', subject: 'Invoice {{name}} from us', body: `Dear Sir/Madam,\n\nPlease find invoice {{name}} for ₹{{grandTotal}}, due on {{dueDate}}.\n\nThank you for your business.${SIGN}` },
    { key: 'invoice-reminder', name: 'Payment reminder', sendTo: 'Record Contact', ccOwner: true, subject: 'Payment reminder: invoice {{name}}', body: `Dear Sir/Madam,\n\nThis is a reminder that ₹{{balanceDue}} on invoice {{name}} was due on {{dueDate}}. If you have already paid, please ignore this email and share the payment reference.${SIGN}` },
  ],
  Payment: [{ key: 'payment-thanks', name: 'Payment received', sendTo: 'Customer', subject: 'Payment received, thank you', body: `Dear Sir/Madam,\n\nWe have received your payment of ₹{{amount}} on {{paymentDate}}. Thank you.${SIGN}` }],
  CreditNote: [{ key: 'credit-note', name: 'Credit note issued', sendTo: 'Customer', subject: 'Credit note {{name}}', body: `Dear Sir/Madam,\n\nWe have issued credit note {{name}} to your account.${SIGN}` }],
  Ticket: [
    { key: 'ticket-received', name: 'We received your request', sendTo: 'Record Contact', subject: '[{{name}}] We have received your request', body: `Hello,\n\nThank you for writing in. Your request "{{subject}}" is logged as {{name}}. Our team will get back to you soon.${SIGN}` },
    { key: 'ticket-resolved', name: 'Request resolved', sendTo: 'Record Contact', subject: '[{{name}}] Resolved', body: `Hello,\n\nWe have resolved your request "{{subject}}". If anything is still not right, just reply to this email.${SIGN}` },
  ],
  Appointment: [{ key: 'appointment-confirmed', name: 'Appointment confirmed', sendTo: 'Record Contact', subject: 'Your appointment is confirmed', body: `Hello,\n\nYour appointment {{name}} is confirmed for {{startAt}}. See you then.${SIGN}` }],
  PurchaseOrder: [{ key: 'po-send', name: 'Purchase order to vendor', sendTo: 'Fixed Address', subject: 'Purchase order {{name}}', body: `Dear Sir/Madam,\n\nPlease find our purchase order {{name}}. Kindly confirm the delivery date.${SIGN}` }],
  Employee: [{ key: 'employee-welcome', name: 'Welcome aboard', sendTo: 'Record Contact', subject: 'Welcome to the team, {{name}}', body: `Dear {{name}},\n\nWelcome aboard! We are glad to have you with us. Your onboarding plan and first-week schedule will follow.${SIGN}` }],
  Applicant: [
    { key: 'applicant-received', name: 'Application received', sendTo: 'Record Contact', subject: 'We have received your application', body: `Dear {{name}},\n\nThank you for applying. Our team is reviewing your profile and will contact you about next steps.${SIGN}` },
    { key: 'applicant-interview', name: 'Interview invitation', sendTo: 'Record Contact', ccOwner: true, subject: 'Interview invitation', body: `Dear {{name}},\n\nWe would like to invite you for an interview. Please reply with two convenient time slots this week.${SIGN}` },
  ],
  Customer: [{ key: 'customer-welcome', name: 'Welcome', sendTo: 'Customer', subject: 'Welcome to our family', body: `Dear {{name}},\n\nThank you for choosing us. I am your point of contact; reach me any time.${SIGN}` }],
  Contact: [{ key: 'contact-intro', name: 'Introduction', sendTo: 'Record Contact', subject: 'Nice to meet you', body: `Dear {{firstName}},\n\nIt was good to connect. Sharing my details so we can stay in touch.${SIGN}` }],
};

/** Objects an email template can be for (EmailTemplate.relatedObject values). */
export const EMAIL_TEMPLATE_OBJECTS = ['Enquiry', 'Deal', 'Customer', 'Contact', 'Quotation', 'SalesOrder', 'Invoice', 'CreditNote', 'Payment', 'Ticket', 'Appointment', 'PurchaseOrder', 'Employee', 'Applicant', 'Campaign'];
