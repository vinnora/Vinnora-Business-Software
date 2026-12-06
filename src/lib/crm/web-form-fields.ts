/** Which enquiry fields the public web form can show. Client-safe. */
export const WEB_FORM_FIELD_TYPES = ['text', 'email', 'phone', 'url', 'picklist', 'textarea', 'longtext', 'number', 'currency', 'checkbox'];

/** Always on the form: who is asking and how to reach them. */
export const WEB_FORM_REQUIRED = ['name', 'mobile'];

export const WEB_FORM_DEFAULT_FIELDS = ['name', 'company', 'mobile', 'email', 'city', 'requirement'];

/** Fields that are the system's to set, never the visitor's. */
export const WEB_FORM_EXCLUDED = ['status', 'rating', 'score', 'isConverted', 'source', 'whatsappOptIn', 'emailOptOut'];
