/**
 * Database schema. The CRM is metadata-driven: every object (standard or custom) is a row in `objects`,
 * its fields are rows in `fields`, and every record of every object lives in `records` with its field
 * values in the `data` JSONB column. That one engine gives standard and custom objects the same
 * customisation (fields, layouts, rules, automation, permissions, list views).
 */
import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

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
    trackHistory: boolean('track_history').notNull().default(false),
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

/* ------------------------------------------------------------------ */
/* Shared JSON types                                                   */
/* ------------------------------------------------------------------ */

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
