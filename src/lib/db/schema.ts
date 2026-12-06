/**
 * Database schema. The CRM is metadata-driven: every object (standard or custom) is a row in `objects`,
 * its fields are rows in `fields`, and every record of every object lives in `records` with its field
 * values in the `data` JSONB column. That one engine gives standard and custom objects the same
 * customisation (fields, layouts, rules, automation, permissions, list views).
 */
import { sql } from 'drizzle-orm';
import { boolean, customType, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => 'bytea',
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

const id = () => uuid('id').primaryKey().default(sql`gen_random_uuid()`);
const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp('updated_at', { withTimezone: true }).notNull().defaultNow();
const orgId = () => uuid('org_id').notNull().references(() => orgs.id, { onDelete: 'cascade' });

/* ------------------------------------------------------------------ */
/* Workspace & people                                                  */
/* ------------------------------------------------------------------ */

export const orgs = pgTable('orgs', {
  id: id(),
  name: text('name').notNull(),
  /** Company details used on quotations / invoices. */
  legalName: text('legal_name'),
  gstin: text('gstin'),
  pan: text('pan'),
  /** Two-digit GST state code of the registered address (place of supply for intra/inter-state tax). */
  stateCode: text('state_code'),
  address: text('address'),
  city: text('city'),
  pincode: text('pincode'),
  currency: text('currency').notNull().default('INR'),
  /** Financial year starts in this month (April in India). */
  fiscalYearStartMonth: integer('fiscal_year_start_month').notNull().default(4),
  timezone: text('timezone').notNull().default('Asia/Kolkata'),
  /** Industry key from src/lib/industries.ts; picks the recommended templates and the industry pack. */
  industry: text('industry'),
  /** The plan chosen at sign-up. Null for workspaces created before plans. */
  subscription: jsonb('subscription').$type<Subscription>(),
  /** Workspace switches: lead scoring, lead routing, the web enquiry form. */
  settings: jsonb('settings').$type<OrgSettings>().notNull().default({}),
  createdAt: createdAt(),
});

export const profiles = pgTable(
  'profiles',
  {
    id: id(),
    orgId: orgId(),
    name: text('name').notNull(),
    description: text('description'),
    /** System profiles (Administrator, Standard User, …) can be edited but not deleted. */
    isSystem: boolean('is_system').notNull().default(false),
    /** { [objectApiName]: { read, create, edit, delete, viewAll, modifyAll } } */
    objectPermissions: jsonb('object_permissions').$type<Record<string, ObjectPermission>>().notNull().default({}),
    /** { [objectApiName]: { [fieldApiName]: { read, edit } } } — only overrides are stored. */
    fieldPermissions: jsonb('field_permissions').$type<Record<string, Record<string, FieldPermission>>>().notNull().default({}),
    /** System-wide permissions such as manageUsers, customizeApplication, viewSetup, modifyAllData. */
    systemPermissions: jsonb('system_permissions').$type<Record<string, boolean>>().notNull().default({}),
    /** App api names this profile can open. */
    appAccess: jsonb('app_access').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('profiles_org_name').on(t.orgId, t.name)],
);

export const users = pgTable(
  'users',
  {
    id: id(),
    orgId: orgId(),
    name: text('name').notNull(),
    email: text('email').notNull(),
    passwordHash: text('password_hash').notNull(),
    phone: text('phone'),
    title: text('title'),
    profileId: uuid('profile_id').references(() => profiles.id),
    /** Position in the role hierarchy (added with sharing). */
    roleId: uuid('role_id'),
    managerId: uuid('manager_id'),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email').on(t.email), index('users_org').on(t.orgId)],
);

/* ------------------------------------------------------------------ */
/* Metadata                                                            */
/* ------------------------------------------------------------------ */

export const apps = pgTable(
  'apps',
  {
    id: id(),
    orgId: orgId(),
    apiName: text('api_name').notNull(),
    label: text('label').notNull(),
    description: text('description'),
    /** Element theme: fire | water | air | earth | sky | core */
    element: text('element').notNull().default('core'),
    /** Navigation tabs in order: object api names or page keys (home, reports, …). */
    navItems: jsonb('nav_items').$type<string[]>().notNull().default([]),
    isStandard: boolean('is_standard').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('apps_org_api').on(t.orgId, t.apiName)],
);

export const objects = pgTable(
  'objects',
  {
    id: id(),
    orgId: orgId(),
    apiName: text('api_name').notNull(),
    label: text('label').notNull(),
    pluralLabel: text('plural_label').notNull(),
    description: text('description'),
    isCustom: boolean('is_custom').notNull().default(false),
    /** Icon key from the icon set. */
    icon: text('icon').notNull().default('box'),
    /** Element whose colour the object's tab uses. */
    element: text('element').notNull().default('core'),
    /** The record name field: free text, or an auto number such as "ENQ-{0000}". */
    nameFieldLabel: text('name_field_label').notNull().default('Name'),
    nameFieldType: text('name_field_type').notNull().default('text'),
    autoNumberFormat: text('auto_number_format'),
    autoNumberNext: integer('auto_number_next').notNull().default(1),
    /** Feature switches shown on the object's details page. */
    allowActivities: boolean('allow_activities').notNull().default(true),
    allowReports: boolean('allow_reports').notNull().default(true),
    trackHistory: boolean('track_history').notNull().default(true),
    allowSearch: boolean('allow_search').notNull().default(true),
    /** private | read | readwrite — default sharing for the object. */
    defaultSharing: text('default_sharing').notNull().default('readwrite'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('objects_org_api').on(t.orgId, t.apiName)],
);

export const fields = pgTable(
  'fields',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id')
      .notNull()
      .references(() => objects.id, { onDelete: 'cascade' }),
    apiName: text('api_name').notNull(),
    label: text('label').notNull(),
    type: text('type').notNull(),
    isCustom: boolean('is_custom').notNull().default(false),
    /** Maintained by the system (created by, last modified, …); never editable by users. */
    isSystem: boolean('is_system').notNull().default(false),
    /** Standard fields the platform depends on can't be deleted. */
    isLocked: boolean('is_locked').notNull().default(false),
    required: boolean('required').notNull().default(false),
    unique: boolean('unique').notNull().default(false),
    /** Type-specific settings: length, precision, scale, values, referenceTo, formula, rollup, default… */
    settings: jsonb('settings').$type<FieldSettings>().notNull().default({}),
    helpText: text('help_text'),
    description: text('description'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('fields_object_api').on(t.objectId, t.apiName)],
);

export const recordTypes = pgTable(
  'record_types',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id')
      .notNull()
      .references(() => objects.id, { onDelete: 'cascade' }),
    apiName: text('api_name').notNull(),
    label: text('label').notNull(),
    description: text('description'),
    isActive: boolean('is_active').notNull().default(true),
    isDefault: boolean('is_default').notNull().default(false),
    /** { [picklistFieldApiName]: allowedValues[] } — dropdown values available for this record type. */
    picklistValues: jsonb('picklist_values').$type<Record<string, string[]>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('record_types_object_api').on(t.objectId, t.apiName)],
);

export const pageLayouts = pgTable('page_layouts', {
  id: id(),
  orgId: orgId(),
  objectId: uuid('object_id')
    .notNull()
    .references(() => objects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** Sections with columns of fields, plus related lists and buttons. */
  layout: jsonb('layout').$type<LayoutDefinition>().notNull(),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** Which layout a profile sees for each record type of an object. */
export const layoutAssignments = pgTable(
  'layout_assignments',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id')
      .notNull()
      .references(() => objects.id, { onDelete: 'cascade' }),
    profileId: uuid('profile_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    recordTypeId: uuid('record_type_id'),
    layoutId: uuid('layout_id')
      .notNull()
      .references(() => pageLayouts.id, { onDelete: 'cascade' }),
  },
  (t) => [index('layout_assignments_lookup').on(t.objectId, t.profileId)],
);

export const listViews = pgTable('list_views', {
  id: id(),
  orgId: orgId(),
  objectId: uuid('object_id')
    .notNull()
    .references(() => objects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  /** all | mine */
  scope: text('scope').notNull().default('all'),
  columns: jsonb('columns').$type<string[]>().notNull().default([]),
  filters: jsonb('filters').$type<FilterCondition[]>().notNull().default([]),
  filterLogic: text('filter_logic'),
  sortField: text('sort_field'),
  sortDir: text('sort_dir').notNull().default('desc'),
  /** Null = visible to everyone; otherwise the owning user. */
  ownerId: uuid('owner_id'),
  isStandard: boolean('is_standard').notNull().default(false),
  /** Conditional formatting: colour cells or rows that match a condition. */
  formatRules: jsonb('format_rules').$type<FormatRule[]>().notNull().default([]),
  /** Board (Kanban) view: the dropdown that makes the columns, and an amount to total per column. */
  kanbanField: text('kanban_field'),
  kanbanSumField: text('kanban_sum_field'),
  createdAt: createdAt(),
});

export const validationRules = pgTable('validation_rules', {
  id: id(),
  orgId: orgId(),
  objectId: uuid('object_id')
    .notNull()
    .references(() => objects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  isActive: boolean('is_active').notNull().default(true),
  /**
   * Alert rules ("validation rules" internally). error: the formula is TRUE when the record is wrong
   * and the save is stopped. success: the formula is TRUE when the message should show after saving.
   */
  messageType: text('message_type').notNull().default('error'),
  /** banner (pinned at the top of the page) | toast (pop-up). */
  display: text('display').notNull().default('banner'),
  formula: text('formula').notNull(),
  errorMessage: text('error_message').notNull(),
  /** Errors only: field highlighted in red (the message always shows at the top too). */
  errorField: text('error_field'),
  /** Set when the rule came from a ready-made template (src/lib/automation/templates.ts). */
  templateKey: text('template_key'),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * Simple automations: when a record is created/edited (and optional conditions match), run a short
 * list of actions from a fixed menu (email, WhatsApp, update a field, follow-up, assign owner).
 */
export const automations = pgTable(
  'automations',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id')
      .notNull()
      .references(() => objects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    /** created | updated | createdOrUpdated */
    trigger: text('trigger').notNull().default('created'),
    /** All must match. */
    conditions: jsonb('conditions').$type<FilterCondition[]>().notNull().default([]),
    /** On edits: run only when the record starts matching the conditions (not on every edit). */
    onlyWhenNewlyMet: boolean('only_when_newly_met').notNull().default(true),
    actions: jsonb('actions').$type<AutomationAction[]>().notNull().default([]),
    /** Set when the automation came from a ready-made template (src/lib/automation/templates.ts). */
    templateKey: text('template_key'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('automations_object').on(t.objectId, t.isActive)],
);

/** One row per automation run, so admins can see what was sent or changed. */
export const automationRuns = pgTable(
  'automation_runs',
  {
    id: id(),
    orgId: orgId(),
    automationId: uuid('automation_id')
      .notNull()
      .references(() => automations.id, { onDelete: 'cascade' }),
    recordId: uuid('record_id'),
    recordName: text('record_name'),
    /** success | partial | failed */
    status: text('status').notNull(),
    steps: jsonb('steps').$type<AutomationStepResult[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index('automation_runs_automation').on(t.automationId, t.createdAt)],
);

/* ------------------------------------------------------------------ */
/* Data                                                                */
/* ------------------------------------------------------------------ */

export const records = pgTable(
  'records',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id')
      .notNull()
      .references(() => objects.id, { onDelete: 'cascade' }),
    /** Copy of the record's name field, for search, lookups and list views. */
    name: text('name').notNull().default(''),
    recordTypeId: uuid('record_type_id'),
    ownerId: uuid('owner_id'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdById: uuid('created_by_id'),
    updatedById: uuid('updated_by_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
    /** Recycle bin: soft-deleted records are restorable for 15 days. */
    isDeleted: boolean('is_deleted').notNull().default(false),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    index('records_object').on(t.orgId, t.objectId, t.isDeleted),
    index('records_owner').on(t.ownerId),
    index('records_name').on(t.orgId, t.name),
  ],
);

/** Field history: one row per changed field (or a created / deleted / merged event). */
export const recordHistory = pgTable(
  'record_history',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id').notNull(),
    recordId: uuid('record_id').notNull(),
    /** created | updated | deleted | merged */
    event: text('event').notNull().default('updated'),
    /** Field api name for `updated` events. */
    field: text('field'),
    oldValue: jsonb('old_value').$type<unknown>(),
    newValue: jsonb('new_value').$type<unknown>(),
    changedById: uuid('changed_by_id'),
    createdAt: createdAt(),
  },
  (t) => [index('record_history_record').on(t.recordId, t.createdAt)],
);

/** Comments on a record, with @mentions of users. */
export const recordComments = pgTable(
  'record_comments',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id').notNull(),
    recordId: uuid('record_id').notNull(),
    body: text('body').notNull(),
    /** User ids mentioned with @Name. */
    mentions: jsonb('mentions').$type<string[]>().notNull().default([]),
    authorId: uuid('author_id').notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('record_comments_record').on(t.recordId, t.createdAt)],
);

/** Files attached to a record. Stored in the database so every deployment keeps them. */
export const recordFiles = pgTable(
  'record_files',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id').notNull(),
    recordId: uuid('record_id').notNull(),
    fileName: text('file_name').notNull(),
    contentType: text('content_type').notNull().default('application/octet-stream'),
    size: integer('size').notNull(),
    content: bytea('content').notNull(),
    uploadedById: uuid('uploaded_by_id'),
    createdAt: createdAt(),
  },
  (t) => [index('record_files_record').on(t.recordId, t.createdAt)],
);

/** Duplicate rules: a record whose chosen fields all match an existing record is blocked or flagged. */
export const duplicateRules = pgTable('duplicate_rules', {
  id: id(),
  orgId: orgId(),
  objectId: uuid('object_id')
    .notNull()
    .references(() => objects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  /** block: the save is stopped. warn: the user sees the matches and may save anyway. */
  action: text('action').notNull().default('warn'),
  /** All must match. */
  conditions: jsonb('conditions').$type<DuplicateMatch[]>().notNull().default([]),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/* ------------------------------------------------------------------ */
/* Reports                                                             */
/* ------------------------------------------------------------------ */

export const reports = pgTable(
  'reports',
  {
    id: id(),
    orgId: orgId(),
    objectId: uuid('object_id')
      .notNull()
      .references(() => objects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    /** tabular (a list) | summary (grouped rows) | matrix (rows × columns pivot) */
    format: text('format').notNull().default('tabular'),
    /** all | mine */
    scope: text('scope').notNull().default('all'),
    filters: jsonb('filters').$type<FilterCondition[]>().notNull().default([]),
    columns: jsonb('columns').$type<string[]>().notNull().default([]),
    groupRows: jsonb('group_rows').$type<ReportGrouping[]>().notNull().default([]),
    groupColumns: jsonb('group_columns').$type<ReportGrouping[]>().notNull().default([]),
    aggregates: jsonb('aggregates').$type<ReportAggregate[]>().notNull().default([{ op: 'count' }]),
    sortField: text('sort_field'),
    sortDir: text('sort_dir').notNull().default('desc'),
    chart: jsonb('chart').$type<ReportChart>().notNull().default({ type: 'none' }),
    /** Null = shared with everyone (needs Manage Public Reports); otherwise private to this user. */
    ownerId: uuid('owner_id'),
    createdById: uuid('created_by_id'),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index('reports_org').on(t.orgId)],
);

/* ------------------------------------------------------------------ */
/* Integrations                                                        */
/* ------------------------------------------------------------------ */

/** Keys for the REST API. Only a hash is stored; the key is shown once when created. */
export const apiKeys = pgTable(
  'api_keys',
  {
    id: id(),
    orgId: orgId(),
    name: text('name').notNull(),
    /** First characters of the key, shown in the list to tell keys apart. */
    prefix: text('prefix').notNull(),
    keyHash: text('key_hash').notNull(),
    /** Requests run with this user's permissions. */
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('api_keys_hash').on(t.keyHash)],
);

/** Outgoing webhooks: a POST to the URL whenever a matching record is created, updated or deleted. */
export const webhooks = pgTable(
  'webhooks',
  {
    id: id(),
    orgId: orgId(),
    name: text('name').notNull(),
    url: text('url').notNull(),
    /** Object api names; empty = every object. */
    objects: jsonb('objects').$type<string[]>().notNull().default([]),
    /** created | updated | deleted */
    events: jsonb('events').$type<string[]>().notNull().default(['created', 'updated', 'deleted']),
    /** Signs each delivery (HMAC-SHA256) so the receiver can check it came from Vinnora. */
    secret: text('secret').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    lastStatus: text('last_status'),
    lastDeliveredAt: timestamp('last_delivered_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [index('webhooks_org').on(t.orgId)],
);

/* ------------------------------------------------------------------ */
/* Shared JSON types                                                   */
/* ------------------------------------------------------------------ */

export interface OrgSettings {
  /** What the business sells; sets deal stages, units, HSN or SAC and the quotation presets. */
  businessType?: 'goods' | 'services';
  /** Bank and UPI details printed on quotations and invoices, with a UPI QR code. */
  payment?: { upiId?: string; payeeName?: string; bankName?: string; accountName?: string; accountNumber?: string; ifsc?: string; branch?: string };
  /** Defaults filled into new quotations. */
  quoteTerms?: { validityDays: number; jurisdiction: string; terms: string };
  /** Sample records added from Settings → Sample Data, so they can be removed again. */
  sampleData?: { ids: string[]; loadedAt: string };
  /** Score enquiries 0–100 and set their rating (Hot / Warm / Cold) from the score. */
  leadScoring?: { enabled: boolean };
  /** Hand new enquiries to these users in turn. */
  leadRouting?: {
    enabled: boolean;
    userIds: string[];
    /** all: every new enquiry · external: only those from the web form and the API */
    scope: 'all' | 'external';
    /** Index of the user who gets the next enquiry. */
    next?: number;
  };
  /** Public enquiry form for the company website. */
  webForm?: {
    enabled: boolean;
    /** Secret part of the form's address. */
    token: string;
    title: string;
    intro?: string;
    fields: string[];
    thankYou: string;
  };
}

export interface Subscription {
  /** Plan key from src/lib/pricing.ts: starter, growth or scale. Missing on per-user subscriptions from before company plans. */
  plan?: string;
  /** Billing period in months: 1 or 12 (older subscriptions may have 24 or 36). */
  months: number;
  /** Price a month for the whole company, before GST (kept for the record). */
  pricePerMonth?: number;
  /** Per-user subscriptions from before company plans. */
  users?: number;
  pricePerUserMonth?: number;
  startedAt: string;
}

export interface ObjectPermission {
  read?: boolean;
  create?: boolean;
  edit?: boolean;
  delete?: boolean;
  viewAll?: boolean;
  modifyAll?: boolean;
}

export interface FieldPermission {
  read: boolean;
  edit: boolean;
}

export interface PicklistValue {
  value: string;
  label?: string;
  isDefault?: boolean;
  isActive?: boolean;
  color?: string;
}

export interface FieldSettings {
  length?: number;
  precision?: number;
  scale?: number;
  /** Visible lines for text areas. */
  lines?: number;
  values?: PicklistValue[];
  /** Restrict dropdown to the defined values. */
  restricted?: boolean;
  /** Dependent dropdown: controlling field and { controllingValue: allowedValues[] }. */
  controllingField?: string;
  dependencies?: Record<string, string[]>;
  /** Link / Parent Link target object api name. */
  referenceTo?: string;
  /** Name of the related list shown on the parent record. */
  relationshipLabel?: string;
  /** Formula fields. */
  formula?: string;
  returnType?: string;
  /** Total (roll-up) fields. */
  rollup?: { childObject: string; relationshipField: string; operation: 'count' | 'sum' | 'min' | 'max'; field?: string; filters?: FilterCondition[] };
  /** Auto number fields. */
  displayFormat?: string;
  startingNumber?: number;
  /** Next value of a custom auto-number field (maintained by the system). */
  nextNumber?: number;
  defaultValue?: unknown;
  /** Encrypted text: mask type. */
  maskChar?: string;
}

export interface LayoutSection {
  id: string;
  label: string;
  columns: 1 | 2;
  /** Field api names per column. */
  fields: string[][];
  collapsed?: boolean;
}

export interface LayoutDefinition {
  sections: LayoutSection[];
  /** Related lists: child object api name + relationship field + columns. */
  relatedLists: { object: string; field: string; columns: string[] }[];
  /** Fields shown in the record header highlights. */
  highlights: string[];
  /** Per-field behaviour on this layout. */
  readOnly?: string[];
  required?: string[];
}

/**
 * A field "path" is a field api name on the record (`email`) or one hop through a Link field
 * (`customer.email`, `ownerId.email`).
 */
export type AutomationAction =
  | {
      type: 'email';
      /** Sender name shown to the recipient; replies go to that person. */
      from: 'owner' | 'currentUser' | 'company';
      /** Email field paths, e.g. ["email", "contact.email", "ownerId.email"]. */
      to: string[];
      /** Extra fixed addresses, comma separated. */
      otherTo?: string;
      subject: string;
      body: string;
    }
  | { type: 'whatsapp'; to: string; message: string }
  | {
      type: 'updateField';
      /** "this" or a Link field api name on this record (update the linked record). */
      target: string;
      field: string;
      mode: 'value' | 'copy' | 'today' | 'blank';
      value?: string;
      /** copy: field path on this record to copy from. */
      source?: string;
      /** today: days to add. */
      days?: number;
    }
  | { type: 'followUp'; subject: string; dueInDays: number; assignTo: string; priority: string }
  | { type: 'assignOwner'; userId: string };

export interface AutomationStepResult {
  action: AutomationAction['type'];
  status: 'done' | 'skipped' | 'failed';
  message: string;
}

export interface FilterCondition {
  field: string;
  operator: 'equals' | 'notEquals' | 'contains' | 'notContains' | 'startsWith' | 'lessThan' | 'greaterThan' | 'lessOrEqual' | 'greaterOrEqual' | 'isBlank' | 'isNotBlank' | 'in';
  value?: string;
}

/** Conditional formatting rule on a list view. */
export interface FormatRule {
  /** The condition, on any field of the record. */
  when: FilterCondition;
  /** Column to colour; omit to colour the whole row. */
  target?: string;
  /** Colour name from FORMAT_COLORS in src/lib/data/conditions.ts. */
  color: string;
  bold?: boolean;
}

export interface DuplicateMatch {
  field: string;
  /** exact: same text ignoring case · fuzzy: ignores spaces, punctuation and words like Pvt Ltd · phone: last 10 digits · email: ignoring case */
  method: 'exact' | 'fuzzy' | 'phone' | 'email';
}

export interface ReportGrouping {
  field: string;
  /** Date fields only. Fiscal periods follow the workspace's financial year (April in India). */
  dateBucket?: 'day' | 'week' | 'month' | 'quarter' | 'year' | 'fiscalQuarter' | 'fiscalYear';
}

export interface ReportAggregate {
  op: 'count' | 'sum' | 'avg' | 'min' | 'max';
  /** Number / currency / percent field (not for count). */
  field?: string;
}

export interface ReportChart {
  type: 'none' | 'bar' | 'column' | 'stackedColumn' | 'line' | 'pie' | 'donut' | 'funnel';
  /** Index into the report's aggregates for the value plotted (default 0). */
  aggregate?: number;
}

