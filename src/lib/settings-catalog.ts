/**
 * Every page in Settings, for the Settings menu and the Settings home. Common settings apply to every
 * app; app settings belong to the apps listed for them in SETTINGS_APPS (app-scope). Client-safe.
 */

export type SettingItem = { label: string; href: string; keywords?: string };

/** Settings every app shares: the platform, objects, data, environments and integrations. */
export const COMMON_SETTINGS: { title: string; items: SettingItem[] }[] = [
  {
    title: 'Overview',
    items: [
      { label: 'Settings Home', href: '/setup' },
      { label: 'Sample Data', href: '/setup/sample-data', keywords: 'demo test sample dummy example records load remove try' },
    ],
  },
  {
    title: 'Apps and Objects',
    items: [
      { label: 'Navigation', href: '/setup/navigation', keywords: 'tabs navigation bar menu show hide order app name' },
      { label: 'Email Templates', href: '/setup/email-templates', keywords: 'email template mail message sender from reply to recipient to cc bcc merge fields ready-made' },
      { label: 'Object Manager', href: '/setup/objects', keywords: 'fields relationships alerts alert rules validation rules error success message toast dropdown picklist custom object new create automations automation workflow email whatsapp follow-up assign' },
    ],
  },
  {
    title: 'Users & Security',
    items: [
      { label: 'Users', href: '/setup/users', keywords: 'user add new invite deactivate reset password sign in login manager' },
      { label: 'Profiles', href: '/setup/profiles', keywords: 'profile permission permissions system overall app access object access crud read create edit delete view all modify all field level security fls hide read only' },
      { label: 'Roles', href: '/setup/roles', keywords: 'role hierarchy manager reports to organisation chart territory' },
      { label: 'Sharing', href: '/setup/sharing', keywords: 'sharing organisation wide defaults owd private public read write sharing rules record access' },
      { label: 'Security Policy', href: '/setup/security', keywords: 'security password length complexity session timeout sign out ip address range whitelist allowed network login' },
    ],
  },
  {
    title: 'Data',
    items: [{ label: 'Import / Export', href: '/setup/import-export', keywords: 'import export csv excel xlsx spreadsheet upload download field mapping bulk update tally' }],
  },
  {
    title: 'Environments',
    items: [
      { label: 'Sandboxes', href: '/setup/sandboxes', keywords: 'sandbox test copy uat staging training environment try safely' },
      { label: 'Deploy to Live', href: '/setup/deploy', keywords: 'deploy deployment release push changes live production migrate change set' },
    ],
  },
  {
    title: 'Integrations',
    items: [{ label: 'API & Webhooks', href: '/setup/integrations', keywords: 'api key rest webhook tally zoho shopify zapier make integration connect' }],
  },
];

/** Settings of particular apps; which apps each belongs to is in SETTINGS_APPS (app-scope). */
export const APP_SETTINGS: SettingItem[] = [
  { label: 'What You Sell', href: '/setup/business-type', keywords: 'business type goods services products agency trader manufacturer deal stages units hsn sac pipeline' },
  { label: 'Enquiries', href: '/setup/leads', keywords: 'lead scoring score rating hot warm cold routing round robin assignment assign owner enquiry' },
  { label: 'Sales', href: '/setup/sales', keywords: 'sales team quota assignment rules territory stage guide email template quotation template coupon promotion gift card ewallet loyalty points delivery shipping freight price list website tracking visitors geoip live chat chatbot mail gateway email in phone calls telephony exotel lead forms facebook linkedin predictive win chance' },
  { label: 'Web Enquiry Form', href: '/setup/web-form', keywords: 'web to lead website form embed capture enquiry contact us' },
  { label: 'Quotation Templates', href: '/setup/objects/Quotation/templates', keywords: 'quotation template print pdf look logo layout design ready-made sample' },
  { label: 'Invoice Templates', href: '/setup/objects/Invoice/templates', keywords: 'invoice template print pdf look logo address sender recipient bill to design ready-made sample save as active' },
  { label: 'Purchase Order Templates', href: '/setup/objects/PurchaseOrder/templates', keywords: 'purchase order po template print pdf look logo vendor design' },
  { label: 'Quotation Terms', href: '/setup/quote-terms', keywords: 'terms conditions t&c quotation quote validity jurisdiction payment terms delivery freight ex-works for advance' },
  { label: 'Accounting & Payments', href: '/setup/finance', keywords: 'finance accounting invoice template colour font logo upi qr code payment link lock date period closing credit limit tax basis cash accrual gst reminders dunning follow-up currency exchange rate chart of accounts journals portal' },
  { label: 'Inventory', href: '/setup/inventory', keywords: 'inventory stock warehouse location putaway reorder replenishment min max valuation fifo avco standard perpetual landed cost lot serial expiry barcode' },
  { label: 'Marketing', href: '/setup/marketing', keywords: 'marketing email campaign mass mailing send from alias reply to mail server smtp resend sms gateway twilio dlt credits meta facebook instagram app social footer unsubscribe' },
  { label: 'HR & Payroll', href: '/setup/people', keywords: 'hr human resources employees payroll salary structure rules professional tax pt pay day kiosk attendance badge pin careers jobs recruitment time off leave types accrual holidays schedules onboarding offboarding appraisal skills courses contracts' },
];
