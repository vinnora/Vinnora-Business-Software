/**
 * Database schema. The CRM is metadata-driven: every object (standard or custom) is a row in `objects`,
 * its fields are rows in `fields`, and every record of every object lives in `records` with its field
 * values in the `data` JSONB column. That one engine gives standard and custom objects the same
 * customisation (fields, layouts, rules, automation, permissions, list views).
 */
import type { DashboardComponent } from '../dashboard/types';
import { sql } from 'drizzle-orm';
import { bigint, boolean, customType, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';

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
  /** Set on a sandbox: the live workspace it was copied from. Deleting the live workspace deletes its sandboxes. */
  parentOrgId: uuid('parent_org_id').references((): AnyPgColumn => orgs.id, { onDelete: 'cascade' }),
  /** A sandbox's short name, also added to its users' emails (priya@firm.com.uat). */
  sandboxName: text('sandbox_name'),
  /** What Vinnora's own staff set from the subscriber console (src/lib/platform): suspension, notes and their log. Subscribers never write it. */
  platform: jsonb('platform').$type<PlatformState>(),
  createdAt: createdAt(),
});

/** Changes deployed from a sandbox to its live workspace. */
export const deployments = pgTable(
  'deployments',
  {
    id: id(),
    /** The live workspace that received the changes. */
    orgId: orgId(),
    /** No foreign key: the history stays when the sandbox is deleted. */
    sandboxOrgId: uuid('sandbox_org_id'),
    sandboxName: text('sandbox_name').notNull(),
    deployedById: uuid('deployed_by_id'),
    deployedByName: text('deployed_by_name').notNull(),
    items: jsonb('items').$type<DeployedItem[]>().notNull().default([]),
    createdAt: createdAt(),
  },
  (t) => [index('deployments_org').on(t.orgId, t.createdAt)],
);

/**
 * Audit trail (src/lib/audit): who changed what in a workspace. That covers Settings, users and
 * security, sign-ins, data imports, exports and deletions, billing, and what Vinnora's staff did.
 * Field-by-field record edits stay in record_history. Rows are only ever inserted.
 */
export const auditEvents = pgTable(
  'audit_events',
  {
    id: id(),
    /** The workspace the change happened in. */
    orgId: orgId(),
    /** settings | users | security | sign-in | data | billing | support | platform */
    category: text('category').notNull(),
    /** Machine name, e.g. field.created, user.deactivated, sign-in.failed. */
    action: text('action').notNull(),
    /** One readable line: "Created field GST Number on Accounts". */
    summary: text('summary').notNull(),
    /** Where to look at what changed, when it still exists. */
    href: text('href'),
    details: jsonb('details').$type<Record<string, unknown>>(),
    /** No foreign key: the trail outlives a deleted user. */
    actorId: uuid('actor_id'),
    /** Name and email at the time, kept for the same reason. */
    actorName: text('actor_name').notNull(),
    actorEmail: text('actor_email'),
    /** Set when a Vinnora staff member did it while signed in as the user, with the subscriber's consent. */
    supportBy: text('support_by'),
    ip: text('ip'),
    createdAt: createdAt(),
  },
  (t) => [index('audit_events_org').on(t.orgId, t.createdAt), index('audit_events_org_category').on(t.orgId, t.category, t.createdAt)],
);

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
    /** Signed up and hasn't opened the link in the confirmation email yet: no sign-in until then. */
    emailUnconfirmed: boolean('email_unconfirmed').notNull().default(false),
    /** The Google account they sign in with (Google's own id: an email can change hands). */
    googleSub: text('google_sub'),
    phone: text('phone'),
    title: text('title'),
    profileId: uuid('profile_id').references(() => profiles.id),
    /** Position in the role hierarchy (added with sharing). */
    roleId: uuid('role_id'),
    managerId: uuid('manager_id'),
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    /** The user's own view choices (src/lib/prefs). */
    preferences: jsonb('preferences').$type<UserPreferences>().notNull().default({}),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('users_email').on(t.email), uniqueIndex('users_google_sub').on(t.googleSub), index('users_org').on(t.orgId)],
);

/* ------------------------------------------------------------------ */
/* Security: roles and record sharing                                  */
/* ------------------------------------------------------------------ */

/**
 * Role hierarchy. A user sees and edits the records owned by users in the roles below theirs, as if
 * they owned them. Profiles say what a user may do; roles say whose records they reach.
 */
export const roles = pgTable(
  'roles',
  {
    id: id(),
    orgId: orgId(),
    name: text('name').notNull(),
    description: text('description'),
    /** The role this one reports to; null at the top. */
    parentRoleId: uuid('parent_role_id'),
    createdAt: createdAt(),
  },
  (t) => [index('roles_org').on(t.orgId)],
);

/**
 * Owner-based sharing rules: records of an object owned by users in one role (and the roles below
 * it) are shared with the users of another role (and the roles below it). Opens up Private objects.
 */
export const sharingRules = pgTable(
  'sharing_rules',
  {
    id: id(),
    orgId: orgId(),
    objectApiName: text('object_api_name').notNull(),
    name: text('name').notNull(),
    ownerRoleId: uuid('owner_role_id').notNull(),
    shareWithRoleId: uuid('share_with_role_id').notNull(),
    /** read | edit */
    access: text('access').notNull().default('read'),
    isActive: boolean('is_active').notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index('sharing_rules_org').on(t.orgId, t.objectApiName)],
);

/** A record shared by hand with one user (the Share button on a record). */
export const recordShares = pgTable(
  'record_shares',
  {
    id: id(),
    orgId: orgId(),
    recordId: uuid('record_id')
      .notNull()
      .references(() => records.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** read | edit */
    access: text('access').notNull().default('read'),
    sharedById: uuid('shared_by_id'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('record_shares_record_user').on(t.recordId, t.userId), index('record_shares_user').on(t.userId)],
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
    /** Element theme: fire | tide | stone | breeze | horizon | trail | core (src/lib/elements.ts) */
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

/** The next number of each financial-year series of an auto-numbered object, e.g. "INV-2627-{00000}". */
export const numberSeries = pgTable(
  'number_series',
  {
    objectId: uuid('object_id')
      .notNull()
      .references(() => objects.id, { onDelete: 'cascade' }),
    series: text('series').notNull(),
    next: integer('next').notNull(),
  },
  (t) => [primaryKey({ columns: [t.objectId, t.series] })],
);

/** Each file brought in from Settings → Import / Export, with the records it created, so that it can be taken back. */
export const dataImports = pgTable(
  'data_imports',
  {
    id: id(),
    orgId: orgId(),
    object: text('object').notNull(),
    /** No foreign key: the import stays when its user is removed. */
    createdById: uuid('created_by_id'),
    createdByName: text('created_by_name').notNull(),
    fileName: text('file_name').notNull().default(''),
    created: integer('created').notNull(),
    /** Records still there; emptied as they are taken back. */
    recordIds: jsonb('record_ids').$type<string[]>().notNull().default([]),
    createdAt: createdAt(),
    undoneAt: timestamp('undone_at', { withTimezone: true }),
  },
  (t) => [index('data_imports_org').on(t.orgId, t.createdAt)],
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
    /** success | partial | failed | skipped | sending */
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

/**
 * Private links sent to people without a login (an employee's joining form). Only a hash of the token
 * is stored; a link works once, until it expires, unless it is revoked.
 */
export const publicLinks = pgTable(
  'public_links',
  {
    id: id(),
    orgId: orgId(),
    purpose: text('purpose').notNull(),
    recordId: uuid('record_id')
      .notNull()
      .references(() => records.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdById: uuid('created_by_id'),
    createdAt: createdAt(),
  },
  (t) => [index('public_links_record').on(t.orgId, t.purpose, t.recordId)],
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
    /** Which document this is (RC, Insurance, Licence, Bill…): src/lib/data/file-labels.ts. */
    label: text('label'),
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

/**
 * A printed document template, made from a ready-made sample and saved under its own name
 * (Settings → object → Templates). Blank sender fields fall back to Company Settings.
 */
export interface SavedDocTemplate {
  id: string;
  name: string;
  /** The document it is for: Invoice, Quotation, SalesOrder, PurchaseOrder. */
  object: string;
  /** The ready-made sample it started from. */
  sample: string;
  style: 'classic' | 'modern' | 'compact';
  accent: string;
  font: 'sans' | 'serif' | 'mono';
  logoUrl?: string;
  footer?: string;
  signatory?: string;
  sender?: { name?: string; address?: string; gstin?: string; phone?: string; email?: string };
  recipient?: { label?: string; showContact?: boolean; showGstin?: boolean; showShipTo?: boolean };
  updatedAt: string;
}

export interface DocumentSettings {
  templates?: SavedDocTemplate[];
  /** Template id in use for each document, org-wide. */
  active?: Record<string, string>;
}

/** Finance app settings (Settings → Finance). */
export interface FinanceSettings {
  /** Look of printed quotations, orders and invoices. */
  template?: {
    accent?: string;
    font?: 'sans' | 'serif' | 'mono';
    style?: 'classic' | 'modern' | 'compact';
    logoUrl?: string;
    footer?: string;
    signatory?: string;
  };
  /** The UPI payment QR code on documents. */
  paymentQr?: {
    enabled: boolean;
    /** Documents that show it. */
    on: string[];
    /** Put the amount due in the QR, so the payer cannot change it. */
    includeAmount: boolean;
    size: 'small' | 'medium' | 'large';
    position: 'payment' | 'header';
    /** Override the UPI ID and payee name from Payment Details. */
    upiId?: string;
    payeeName?: string;
    caption?: string;
    /** Note sent with the payment; {number} is the document number. */
    note?: string;
    showApps: boolean;
    /** Also print a link to pay online with any UPI app, card or net banking. */
    payLink: boolean;
  };
  /** No entries dated on or before these days. */
  lockDates?: { all?: string; others?: string };
  /** Sales orders and invoices for customers over their credit limit. */
  creditLimit?: 'off' | 'warn' | 'block';
  /** When GST is due: on the invoice, or when it is paid. */
  taxBasis?: 'accrual' | 'cash';
  /** Automatic reminders for overdue invoices, by follow-up level. */
  reminders?: { enabled: boolean };
  /** Update currency rates every day. */
  autoRates?: boolean;
  /** How often currency rates update when autoRates is on. */
  rateFrequency?: 'daily' | 'weekly' | 'monthly';
  /** Invoices and credit notes get their number when confirmed (drafts don't use up numbers). */
  numberOnConfirm?: boolean;
  /** Round invoice totals to the nearest rupee (the difference is shown as Round Off). */
  roundTotals?: boolean;
  /** 3-way matching of vendor bills with purchase orders and goods received. */
  threeWay?: { enabled: boolean; tolerancePct: number; block: boolean };
  /** Customer portal: invoices, orders, quotations and documents to sign, with pay links. */
  portal?: { enabled: boolean };
  /** Day the daily finance jobs last ran (YYYY-MM-DD). */
  lastDailyRun?: string;
}

export interface ChatRule {
  /** Words in the visitor's message (comma separated) that trigger the reply. */
  keywords: string;
  reply: string;
}

/** Inventory: perpetual stock valuation, automatic replenishment, expiry alerts. */
export interface InventorySettings {
  /** Journal entries for stock movements (stock in hand against purchases, cost of goods sold and adjustments). */
  perpetual?: boolean;
  /** Movements dated before this day are not posted (the day perpetual valuation was switched on). */
  perpetualFrom?: string;
  /** More going out than is in stock: refused (the default), allowed with a to-do for the warehouse, or allowed. */
  belowZero?: 'block' | 'warn' | 'allow';
  /** Reordering rules set to Automatic raise draft orders in the daily run (on unless switched off). */
  autoReplenish?: boolean;
  /** Days before a lot expires that the warehouse is alerted, for products without their own. */
  expiryAlertDays?: number;
}

export interface HrSettings {
  /** Employees can change their own contact, address, emergency and bank details from My Space. */
  employeeEditing?: boolean;
  /** State whose professional-tax slab payslips use; none when blank. */
  ptState?: string;
  /** States marked as having no professional tax. */
  ptNone?: string[];
  /** Day of the month salaries are paid, for the payroll to-do list. */
  payDay?: number;
  /** The attendance kiosk is open (its link works). */
  kiosk?: boolean;
  /** The careers page is open. */
  careers?: boolean;
}

/** Service settings: how hours are entered and checked, reminders, and the background jobs' clocks. */
export interface ServiceSettings {
  timesheet?: {
    /** Hours are typed as hours (1.5, 1:30, 90m) or as days (0.5 = half a day). */
    unit?: 'hours' | 'days';
    /** Timer and typed hours rounded to this many minutes (0: not rounded). */
    roundMinutes?: number;
    roundUp?: boolean;
    /** Nobody can add or change hours on or before this day (YYYY-MM-DD). */
    lockBefore?: string;
    /** Approved weeks lock: no changes before an employee's last approved day. */
    lockApproved?: boolean;
    /** Email people whose week has fewer hours than their schedule: day of the week (1 = Monday), 0 = never. */
    remindDay?: number;
    /** Email approvers with timesheets waiting: day of the week, 0 = never. */
    remindApproversDay?: number;
    /** Share of logged hours that should be billable, in %, for the leaderboard. */
    billingTarget?: number;
    /** Start a timer on the open task in progress when someone checks in. */
    startOnCheckIn?: boolean;
  };
  lastRunAt?: string;
  lastReminderDay?: string;
}

export interface MarketingSettings {
  /** Addresses campaigns may be sent from ("Send From"), each with a reply-to. They must be on a domain verified with the email provider. */
  aliases?: { email: string; name: string; replyTo?: string }[];
  /** A dedicated outgoing mail server for mass mailings: the workspace's own Resend key and From address (key encrypted). */
  mailServer?: { apiKey: string; from: string };
  /** SMS gateway: Twilio, or any gateway behind a webhook. Secrets encrypted. */
  sms?: { provider: 'twilio' | 'webhook'; accountSid?: string; authToken?: string; from?: string; webhookUrl?: string; webhookToken?: string };
  /** SMS credits left (one per SMS part), and the purchases and uses that made the balance. */
  smsCredits?: number;
  creditLog?: { at: string; change: number; note: string; by?: string }[];
  /** Your own Meta developer app for social accounts (secret encrypted). */
  metaApp?: { appId: string; appSecret: string };
  /** Footer under every marketing email (company address is required by law in many countries). */
  footer?: string;
  /** When the marketing runner last ran, for the dashboard. */
  lastRunAt?: string;
  /** This site's address as last seen by a page, for links in scheduled messages when APP_URL is not set. */
  origin?: string;
  /** When post likes, comments and reach were last fetched. */
  lastMetricsAt?: string;
  /** When owners were last told about undelivered messages. */
  lastUndeliveredAt?: string;
}

export interface SalesSettings {
  /** Points on paid invoices: one point per rupeesPerPoint spent; a point is worth pointValue rupees when redeemed. */
  loyalty?: { enabled: boolean; rupeesPerPoint: number; pointValue: number };
  /** Website visit tracking: the script on the company website records pages viewed. */
  tracking?: { enabled: boolean; geoLookup?: boolean };
  /** Live chat on the website: a greeting, auto replies by keyword, and the enquiry it creates. */
  chat?: { enabled: boolean; greeting: string; offlineMessage: string; rules: ChatRule[]; countries?: string[]; pages?: string[] };
  /** Win chance learnt from past enquiries (on unless switched off). */
  predictive?: { enabled: boolean };
  /** What customers can do on a quotation link: enter a coupon, change quantities, and pay when they accept (which confirms the order and issues the invoice). */
  portal?: { coupons: boolean; editQuantities: boolean; payOnAccept: boolean };
}

/** Workspace-wide security: passwords, sessions and where users may sign in from. */
export interface SecurityPolicy {
  /** Shortest password allowed (8–64). */
  passwordMinLength?: number;
  /** Passwords must mix letters and numbers. */
  passwordNeedsMix?: boolean;
  /** Sign users out after this many hours (1–720). Default 168 (7 days). */
  sessionHours?: number;
  /** Sign-in allowed only from these IP addresses or ranges (203.0.113.7, 203.0.113.0/24). Empty: anywhere. */
  allowedIps?: string[];
  /** Managers see and edit the records of the roles below them. Default on. */
  hierarchyAccess?: boolean;
}

export interface OrgSettings {
  /** Each app's home dashboard as an admin set it for everyone, by app api name. People who haven't arranged their own see this. */
  homeDefaults?: Record<string, HomeLayout>;
  /** The company's logo (Company Details): a small PNG, JPEG or WebP data URL, shown in the app launcher. */
  logo?: string | null;
  /** Version of the standard metadata the workspace has (src/lib/metadata/upgrade.ts). */
  metadataVersion?: number;
  /** Passwords, sessions and sign-in IPs (Settings → Security). */
  security?: SecurityPolicy;
  /** Finance app: invoice look, payment QR, lock dates, credit limits, tax basis, reminders. */
  finance?: FinanceSettings;
  /** Printed document templates (invoices, quotations, orders) and the one each document uses. */
  documents?: DocumentSettings;
  /** What the business sells; sets deal stages, units, HSN or SAC and the quotation presets. */
  businessType?: 'goods' | 'services';
  /** Bank and UPI details printed on quotations and invoices, with a UPI QR code. */
  payment?: { upiId?: string; payeeName?: string; bankName?: string; accountName?: string; accountNumber?: string; ifsc?: string; branch?: string };
  /** Defaults filled into new quotations. */
  quoteTerms?: { validityDays: number; jurisdiction: string; terms: string };
  /** Sample records added from Settings → Sample Data, so they can be removed again. */
  sampleData?: { ids: string[]; loadedAt: string; /** The Fleet set is among them. */ fleet?: boolean };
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
  /** Sales: loyalty points, website tracking with live chat, predictive scoring. */
  sales?: SalesSettings;
  inventory?: InventorySettings;
  hr?: HrSettings;
  marketing?: MarketingSettings;
  /** Service: timesheets, planning, booking, helpdesk (src/lib/service). */
  service?: ServiceSettings;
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

export interface DeployedItem {
  kind: string;
  key: string;
  label: string;
  /** created: new in live · updated: replaced the live version · failed: not deployed (see error). */
  result: 'created' | 'updated' | 'failed';
  error?: string;
}

/** Per-user view choices. */
export interface UserPreferences {
  /** Related lists the user hid on record pages, per object: "ChildObject.field" keys. */
  hiddenRelatedLists?: Record<string, string[]>;
  /** The user's arrangement of each app's home dashboard, by app api name. */
  home?: Record<string, HomeLayout>;
}

/** A component a user added to a home dashboard: the number of records of an object, or its latest records. */
export interface HomeExtra {
  id: string;
  object: string;
  kind: 'count' | 'recent';
}
/** Component keys: "health", "trend", "m:<metric>", "l:<list>", "x:<extra id>" and "c:<component id>". */
export interface HomeLayout {
  order: string[];
  hidden: string[];
  extra: HomeExtra[];
  /** The dashboard's charts and figures (src/lib/dashboard). Absent: the app's standard ones. */
  components?: DashboardComponent[];
}

/** Kept by Vinnora's staff about a subscriber's workspace (Settings → Subscribers). */
export interface PlatformState {
  /** Set while the workspace is suspended: nobody in it (or its sandboxes) can sign in or use the API. */
  suspended?: { at: string; by: string; reason: string };
  /** Staff notes about the subscriber. */
  notes?: string;
  /** What staff did to the workspace, newest last (the last 50). */
  log?: PlatformEvent[];
  /** On Vinnora's own workspace only: set when the founding-customer offer was closed. New sign-ups then get no founding discount. */
  foundingOfferClosed?: { at: string; by: string };
}

export interface PlatformEvent {
  at: string;
  /** The staff member's name and email. */
  by: string;
  action: 'suspended' | 'reactivated' | 'plan' | 'notes' | 'founding-offer' | 'two-step' | 'refund' | 'email';
  detail: string;
}

export interface Subscription {
  /** Plan key from src/lib/pricing.ts: starter (free) or standard (paid); growth and scale are team-size plans from before 25 Dec 2026. Missing on per-user subscriptions from before company plans. */
  plan?: string;
  /** Apps paid for (src/lib/app-catalog.ts keys). Missing on subscriptions from before app pricing: every app. */
  apps?: string[];
  /** Billing period in months: 1 or 12 (older subscriptions may have 24 or 36). */
  months: number;
  /** Price a month for the whole company, before GST (kept for the record). */
  pricePerMonth?: number;
  /** Logins paid for on the standard plan (per-user subscriptions from before company plans used it too). */
  users?: number;
  pricePerUserMonth?: number;
  startedAt: string;
  /**
   * 'trial': a paid plan chosen at sign-up, open free until trialEnds, then locked until paid.
   * 'pending': the same from before free trials (locked until paid). Missing: active.
   */
  status?: 'trial' | 'pending' | 'active';
  /** End of the free trial (ISO), with status 'trial'. */
  trialEnds?: string;
  /** First-year discount: founding (signed up while the offer was open) or existing (workspace from before 25 Dec 2026). until is set at the first payment, a year on. */
  offer?: { kind: 'founding' | 'existing'; until?: string };
  /** End of the paid period (ISO). Missing on workspaces from before online payment: no expiry. */
  paidUntil?: string;
  /** Cancelled: it stays open until the end of what is paid (or of the trial), then locks without grace days. Paying again clears it. */
  cancelled?: { at: string; by: string; reason?: string };
  /** The last email sent about the end of the term or trial: which end, and how many days before it (0: after it). */
  reminded?: { end: string; stage: number };
  /** A checkout that was started and not paid yet. Paying it replaces plan, apps and term. */
  order?: SubscriptionOrder;
  /** Payments received, newest last (the last 24). */
  payments?: SubscriptionPayment[];
}

export interface SubscriptionOrder {
  /** Razorpay order id. */
  id: string;
  plan: string;
  apps: string[];
  months: number;
  /** Logins paid for. */
  users?: number;
  /** First-year discount applied, and what it took off (rupees, before GST). */
  offer?: 'founding' | 'existing';
  offerSaving?: number;
  /** Rupees, before GST: the new term's price less the offer and the credit for unused time. */
  subtotal: number;
  credit: number;
  gst: number;
  /** Rupees charged, with GST. */
  amount: number;
  createdAt: string;
}

export interface SubscriptionPayment {
  /** Razorpay payment id ('dev_…' for activations without payment in development). */
  paymentId: string;
  orderId: string;
  plan: string;
  apps: string[];
  months: number;
  users?: number;
  /** The term's price before GST and credit (after any offer), used to credit unused time on a later change. */
  value: number;
  /** Rupees charged, with GST. */
  amount: number;
  gst: number;
  paidAt: string;
  periodEnd: string;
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
  /** The field can be changed straight from a list cell (double-click). Off unless switched on for the field. */
  inlineEdit?: boolean;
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
  /** Blocks on the record page besides fields and related lists. Absent: the defaults (src/lib/layout-widgets.ts). */
  widgets?: LayoutWidget[];
}

/**
 * A block on the record page. top: above the details, full width. main: under the field sections.
 * side: the right-hand column, above the related lists.
 */
export type LayoutWidget =
  | { id: string; type: 'path'; column: 'top' }
  | { id: string; type: 'appPanels'; column: 'top' }
  | { id: string; type: 'activity'; column: 'main' | 'side' }
  /** Fleet routes: the start, the stops in between and the end, drawn like a map. */
  | { id: string; type: 'routeMap'; column: 'main' | 'side' }
  /** The record a Link field points to, with a few of its fields (e.g. the customer on a deal). */
  | { id: string; type: 'relatedRecord'; column: 'main' | 'side'; field: string; fields: string[]; title?: string }
  /** Fixed text, e.g. instructions for whoever fills in the record. */
  | { id: string; type: 'text'; column: 'main' | 'side'; title: string; body: string };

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
  | { type: 'assignOwner'; userId: string }
  /** Draft invoice from a sales order, delivery, timesheet or project (src/lib/finance/draft-invoice.ts). */
  | { type: 'draftInvoice'; issue: boolean };

export interface AutomationStepResult {
  action: AutomationAction['type'];
  status: 'done' | 'skipped' | 'failed' | 'sending';
  message: string;
}

/**
 * What subscribers pay Vinnora (src/lib/billing). Kept apart from the workspace, with no foreign key to
 * it: the payments and tax invoices stay when a workspace is deleted.
 */
export const billingOrders = pgTable(
  'billing_orders',
  {
    id: id(),
    orgId: uuid('org_id').notNull(),
    razorpayOrderId: text('razorpay_order_id').notNull().unique(),
    /** What is paid for, as quoted when the checkout was started. */
    selection: jsonb('selection').$type<SubscriptionOrder>().notNull(),
    /** Rupees, with GST. */
    amount: integer('amount').notNull(),
    status: text('status').$type<'open' | 'paid'>().notNull().default('open'),
    createdAt: createdAt(),
  },
  (t) => [index('billing_orders_org').on(t.orgId, t.createdAt)],
);

export const billingPayments = pgTable(
  'billing_payments',
  {
    id: id(),
    razorpayPaymentId: text('razorpay_payment_id').notNull().unique(),
    razorpayOrderId: text('razorpay_order_id'),
    /** Blank until the payment is matched to a workspace's checkout. */
    orgId: uuid('org_id'),
    amountPaise: integer('amount_paise').notNull(),
    status: text('status').$type<'applied' | 'unmatched'>().notNull().default('unmatched'),
    /** What it paid for (status applied). */
    payment: jsonb('payment').$type<SubscriptionPayment>(),
    /** Why Vinnora's staff should look at it; cleared from their list by resolvedAt. */
    problem: text('problem'),
    alertedAt: timestamp('alerted_at', { withTimezone: true }),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolution: text('resolution'),
    /** How it reached us: checkout, webhook, hourly check, or before (from before this table). */
    via: text('via').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('billing_payments_org').on(t.orgId, t.createdAt)],
);

export const billingRefunds = pgTable('billing_refunds', {
  id: id(),
  razorpayRefundId: text('razorpay_refund_id').notNull().unique(),
  razorpayPaymentId: text('razorpay_payment_id').notNull(),
  amountPaise: integer('amount_paise').notNull(),
  createdAt: createdAt(),
});

/** The company on either side of Vinnora's invoice, as it was on the day. */
export interface BillingParty {
  name: string;
  gstin?: string;
  address?: string;
  city?: string;
  pincode?: string;
  stateCode?: string;
}

/** Vinnora's GST invoices and credit notes. Never changed once issued (only emailedAt is filled in). */
export const billingInvoices = pgTable(
  'billing_invoices',
  {
    id: id(),
    kind: text('kind').$type<'invoice' | 'credit_note'>().notNull(),
    number: text('number').notNull().unique(),
    /** YYYY-MM-DD in India. */
    issuedOn: text('issued_on').notNull(),
    orgId: uuid('org_id').notNull(),
    razorpayPaymentId: text('razorpay_payment_id').notNull(),
    razorpayRefundId: text('razorpay_refund_id').unique(),
    /** On a credit note: the invoice it is against. */
    againstId: uuid('against_id'),
    seller: jsonb('seller').$type<BillingParty>().notNull(),
    buyer: jsonb('buyer').$type<BillingParty>().notNull(),
    placeOfSupply: text('place_of_supply').notNull(),
    description: text('description').notNull(),
    sac: text('sac').notNull(),
    /** All amounts in paise. */
    taxable: integer('taxable').notNull(),
    cgst: integer('cgst').notNull(),
    sgst: integer('sgst').notNull(),
    igst: integer('igst').notNull(),
    roundOff: integer('round_off').notNull(),
    total: integer('total').notNull(),
    emailedAt: timestamp('emailed_at', { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index('billing_invoices_org').on(t.orgId, t.createdAt),
    uniqueIndex('billing_invoices_payment').on(t.razorpayPaymentId).where(sql`kind = 'invoice'`),
  ],
);

/** The last number used in each series (VIN/26-27), and when payments were last compared with Razorpay. */
export const billingCounters = pgTable('billing_counters', {
  key: text('key').primaryKey(),
  last: integer('last').notNull(),
});

/** An email as the sender takes it. */
export interface EmailMessage {
  fromName: string;
  replyTo?: string | null;
  to: string[];
  subject: string;
  text: string;
}
export type OutboxMessage =
  | { kind: 'email'; payload: EmailMessage }
  | { kind: 'whatsapp' | 'sms'; payload: { to: string; text: string } }
  | { kind: 'webhook'; payload: { hook: string; body: string } };

/**
 * Messages to send, written together with the change they are about (src/lib/automation/outbox.ts). A row
 * goes when its message has gone out; one that kept failing stays for a month.
 */
export const outbox = pgTable(
  'outbox',
  {
    id: id(),
    orgId: orgId(),
    kind: text('kind').$type<OutboxMessage['kind']>().notNull(),
    payload: jsonb('payload').$type<OutboxMessage['payload']>().notNull(),
    /** The automation run and step to update with the outcome. */
    runId: uuid('run_id'),
    step: integer('step'),
    attempts: integer('attempts').notNull().default(0),
    nextAt: timestamp('next_at', { withTimezone: true }).notNull().defaultNow(),
    failedAt: timestamp('failed_at', { withTimezone: true }),
    error: text('error'),
    createdAt: createdAt(),
  },
  (t) => [index('outbox_next').on(t.nextAt)],
);

/**
 * Requests that went through, by the key their form or program sent, with the answer they got: a repeat
 * gets that answer again (src/lib/data/once.ts). Kept for a week.
 */
export const requestKeys = pgTable(
  'request_keys',
  {
    orgId: orgId(),
    key: text('key').notNull(),
    hash: text('hash').notNull(),
    result: jsonb('result').$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] }), index('request_keys_created').on(t.createdAt)],
);

/** What goes wrong on the server, one row per problem (src/lib/ops/report.ts). No personal data. Kept for 180 days. */
export const serviceErrors = pgTable(
  'service_errors',
  {
    /** Fingerprint of the area and message. */
    id: text('id').primaryKey(),
    area: text('area').notNull(),
    what: text('what').notNull().default(''),
    message: text('message').notNull(),
    stack: text('stack').notNull().default(''),
    /** The workspace it last happened in, if known. */
    orgId: uuid('org_id'),
    count: integer('count').notNull().default(1),
    firstAt: timestamp('first_at', { withTimezone: true }).notNull().defaultNow(),
    lastAt: timestamp('last_at', { withTimezone: true }).notNull().defaultNow(),
    alertedAt: timestamp('alerted_at', { withTimezone: true }),
  },
  (t) => [index('service_errors_last').on(t.lastAt)],
);

/** When each job that runs on its own last worked: "scheduler", and "backup", written by ops/backup.sh. */
export const serviceState = pgTable('service_state', {
  name: text('name').primaryKey(),
  okAt: timestamp('ok_at', { withTimezone: true }),
  failedAt: timestamp('failed_at', { withTimezone: true }),
  error: text('error'),
});

/** The daily jobs (src/lib/ops/daily.ts), one row per workspace, job and day of its calendar. Kept for 90 days. */
export const jobRuns = pgTable(
  'job_runs',
  {
    orgId: orgId(),
    job: text('job').notNull(),
    day: text('day').notNull(),
    status: text('status').$type<'running' | 'done' | 'failed'>().notNull(),
    attempts: integer('attempts').notNull().default(1),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    /** Renewed every minute while it runs; an old one means its server is gone. */
    beatAt: timestamp('beat_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    nextAt: timestamp('next_at', { withTimezone: true }),
    error: text('error'),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.job, t.day] }), index('job_runs_day').on(t.day)],
);

/** Who is signed in where (src/lib/auth/session.ts). Deleting a row signs that browser out. */
export const userSessions = pgTable(
  'user_sessions',
  {
    id: id(),
    orgId: orgId(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** In a sandbox opened from the live workspace: the live user who opened it. */
    liveUserId: uuid('live_user_id').references(() => users.id, { onDelete: 'cascade' }),
    /** Whether a code was given as well as the password. */
    twoStep: boolean('two_step').notNull().default(false),
    ip: text('ip'),
    device: text('device').notNull().default(''),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('user_sessions_user').on(t.userId), index('user_sessions_live_user').on(t.liveUserId)],
);

/** Users with two-step sign-in on (src/lib/auth/two-step.ts). */
export const userTwoStep = pgTable('user_two_step', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  orgId: orgId(),
  /** The authenticator app's secret, encrypted. */
  secret: text('secret').notNull(),
  /** The last 30-second step a code was used for: a code works once. */
  lastStep: integer('last_step').notNull(),
  /** Fingerprints of the recovery codes not used yet. */
  recovery: jsonb('recovery').$type<string[]>().notNull(),
  createdAt: createdAt(),
});

/** Tries at passwords and codes (src/lib/auth/limits.ts). */
export const signInLimits = pgTable('sign_in_limits', {
  key: text('key').primaryKey(),
  tries: integer('tries').notNull(),
  blockedUntil: timestamp('blocked_until', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Tries at public forms, by who tries (src/lib/ops/rate-limit.ts). A row counts until it expires. */
export const rateLimits = pgTable('rate_limits', {
  key: text('key').primaryKey(),
  used: integer('used').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
});

/** What a live workspace used of Vinnora's own accounts in a day (2027-01-02) or month (2027-01), with its sandboxes (src/lib/ops/usage.ts). */
export const usageCounters = pgTable(
  'usage_counters',
  {
    orgId: orgId(),
    kind: text('kind').$type<UsageKind>().notNull(),
    period: text('period').notNull(),
    used: bigint('used', { mode: 'number' }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.kind, t.period] })],
);
/** bulk: campaigns, counted in email too. bounced, complained: emails that came back for good or were marked as spam. */
export type UsageKind = 'email' | 'bulk' | 'bounced' | 'complained' | 'ai' | 'ai-in' | 'ai-out';

/** Addresses the server no longer emails (src/lib/automation/blocked.ts). */
export const emailBlocks = pgTable('email_blocks', {
  email: text('email').primaryKey(),
  reason: text('reason').$type<'bounced' | 'complained'>().notNull(),
  detail: text('detail').notNull().default(''),
  createdAt: createdAt(),
});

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

