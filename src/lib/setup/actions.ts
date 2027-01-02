'use server';

import { and, eq, sql } from 'drizzle-orm';
import { cleanWidgets } from '@/lib/layout-widgets';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import {
  apps,
  duplicateRules,
  fields,
  layoutAssignments,
  listViews,
  objects,
  pageLayouts,
  profiles,
  recordTypes,
  validationRules,
  type DuplicateMatch,
  type FieldSettings,
  type FilterCondition,
  type FormatRule,
  type LayoutDefinition,
  type PicklistValue,
} from '@/lib/db/schema';
import { audit, changes } from '@/lib/audit/log';
import { alertTemplate } from '@/lib/automation/templates';
import { compile, FormulaError, referencedFields } from '@/lib/formula/engine';
import { canQueryField } from '@/lib/data/records';
import { formatAutoNumber } from '@/lib/data/values';
import { SEQUENCED } from '@/lib/finance/sequence';
import { describeObject } from '@/lib/metadata/describe';
import { FIELD_TYPE_MAP, INLINE_EDIT_TYPES, type FieldType } from '@/lib/metadata/field-types';
import { requireUser } from '@/lib/auth/current';
import { API_NAME_RE, customFieldApiName, customObjectApiName, requireCustomize, requireDeveloper, SetupError } from './guard';

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

async function run<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    if (e instanceof SetupError || e instanceof FormulaError) return fail(e.message);
    throw e;
  }
}

const clean = (s: unknown, max = 255) => (typeof s === 'string' ? s.trim().slice(0, max) : '');

async function loadObject(orgId: string, apiName: string) {
  const obj = await describeObject(orgId, apiName);
  if (!obj) throw new SetupError('Object not found');
  return obj;
}

function revalidateObject(apiName: string) {
  revalidatePath(`/setup/objects/${apiName}`, 'layout');
}

/* ------------------------------------------------------------------ */
/* Objects                                                             */
/* ------------------------------------------------------------------ */

export interface ObjectInput {
  label: string;
  pluralLabel: string;
  description?: string;
  nameFieldLabel: string;
  nameFieldType: 'text' | 'autonumber';
  autoNumberFormat?: string;
  icon?: string;
  defaultSharing?: 'private' | 'read' | 'readwrite';
  allowActivities?: boolean;
  allowReports?: boolean;
  allowSearch?: boolean;
  trackHistory?: boolean;
  /** Apps whose navigation gets a tab for the new object. */
  addToApps?: string[];
}

/** GST invoices and notes: a number of up to 16 letters, digits, hyphens and slashes (rules 46 and 53). */
function gstNumberProblem(apiName: string, format: string | null): string | null {
  if (!SEQUENCED.includes(apiName) || !format) return null;
  const sample = formatAutoNumber(format, 1);
  if (!/^[A-Za-z0-9/-]+$/.test(sample)) return `GST invoice numbers can use only letters, digits, - and /. This format gives "${sample}".`;
  if (sample.length > 16) return `GST invoice numbers can have up to 16 characters. This format gives ${sample.length}: "${sample}".`;
  return null;
}

function validateObjectInput(i: ObjectInput) {
  const label = clean(i.label, 80);
  const pluralLabel = clean(i.pluralLabel, 80);
  if (!label || !pluralLabel) throw new SetupError('Enter a label and a plural label');
  const nameFieldLabel = clean(i.nameFieldLabel, 80) || 'Name';
  const nameFieldType = i.nameFieldType === 'autonumber' ? 'autonumber' : 'text';
  const autoNumberFormat = nameFieldType === 'autonumber' ? clean(i.autoNumberFormat, 40) : null;
  if (nameFieldType === 'autonumber' && !/\{0+\}/.test(autoNumberFormat || '')) throw new SetupError('The auto number format needs a number part, e.g. VEH-{0000}');
  const defaultSharing = (['private', 'read', 'readwrite'] as const).includes(i.defaultSharing as 'private') ? i.defaultSharing! : 'readwrite';
  return { label, pluralLabel, description: clean(i.description, 1000) || null, nameFieldLabel, nameFieldType, autoNumberFormat, defaultSharing };
}

export async function createObject(input: ObjectInput): Promise<Result<{ apiName: string }>> {
  return run(async () => {
    const cu = await requireDeveloper();
    const v = validateObjectInput(input);
    const apiName = customObjectApiName(v.label);
    if (!API_NAME_RE.test(apiName)) throw new SetupError('Use letters and numbers in the label');
    const db = await getDb();
    const [dup] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, cu.org.id), eq(objects.apiName, apiName))).limit(1);
    if (dup) throw new SetupError(`An object named ${apiName} already exists`);

    await db.transaction(async (tx) => {
      const [obj] = await tx
        .insert(objects)
        .values({
          orgId: cu.org.id,
          apiName,
          ...v,
          isCustom: true,
          icon: clean(input.icon, 30) || 'box',
          element: 'core',
          allowActivities: input.allowActivities ?? true,
          allowReports: input.allowReports ?? true,
          allowSearch: input.allowSearch ?? true,
          trackHistory: input.trackHistory ?? true,
        })
        .returning({ id: objects.id });
      const layout: LayoutDefinition = {
        sections: [
          { id: 'details', label: `${v.label} Information`, columns: 2, fields: [['name'], ['ownerId']] },
          { id: 'system', label: 'System Information', columns: 2, fields: [['createdById', 'createdAt'], ['updatedById', 'updatedAt']] },
        ],
        relatedLists: [],
        highlights: ['ownerId'],
      };
      const [pl] = await tx.insert(pageLayouts).values({ orgId: cu.org.id, objectId: obj.id, name: `${v.label} Layout`, layout, isDefault: true }).returning({ id: pageLayouts.id });
      const profs = await tx.select({ id: profiles.id, name: profiles.name, op: profiles.objectPermissions }).from(profiles).where(eq(profiles.orgId, cu.org.id));
      if (profs.length) await tx.insert(layoutAssignments).values(profs.map((p) => ({ orgId: cu.org.id, objectId: obj.id, profileId: p.id, layoutId: pl.id })));
      // Administrators get full access; other profiles are granted access by the admin.
      for (const p of profs.filter((x) => x.name === 'Administrator')) {
        await tx
          .update(profiles)
          .set({ objectPermissions: { ...p.op, [apiName]: { read: true, create: true, edit: true, delete: true, viewAll: true, modifyAll: true } } })
          .where(eq(profiles.id, p.id));
      }
      const cols = ['name', 'ownerId', 'updatedAt'];
      await tx.insert(listViews).values([
        { orgId: cu.org.id, objectId: obj.id, name: `All ${v.pluralLabel}`, scope: 'all', columns: cols, isStandard: true },
        { orgId: cu.org.id, objectId: obj.id, name: `My ${v.pluralLabel}`, scope: 'mine', columns: cols, isStandard: true },
        { orgId: cu.org.id, objectId: obj.id, name: 'Recently Viewed', scope: 'recent', columns: cols, isStandard: true, sortField: 'updatedAt' },
      ]);
      for (const appName of input.addToApps || []) {
        const [app] = await tx.select().from(apps).where(and(eq(apps.orgId, cu.org.id), eq(apps.apiName, appName))).limit(1);
        if (!app) continue;
        const nav = [...app.navItems];
        const at = nav.indexOf('reports');
        nav.splice(at >= 0 ? at : nav.length, 0, apiName);
        await tx.update(apps).set({ navItems: nav }).where(eq(apps.id, app.id));
      }
    });
    await audit(cu, { category: 'settings', action: 'object.created', summary: `Created object "${v.label}"`, href: `/setup/objects/${apiName}`, details: { apiName, nameFieldType: v.nameFieldType, apps: input.addToApps ?? [] } });
    revalidatePath('/setup/objects');
    return { apiName };
  });
}

export async function updateObject(apiName: string, input: ObjectInput): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, apiName);
    const v = validateObjectInput(input);
    const wrong = v.autoNumberFormat === obj.autoNumberFormat ? null : gstNumberProblem(apiName, v.autoNumberFormat);
    if (wrong) throw new SetupError(wrong);
    const db = await getDb();
    const next = {
      label: v.label,
      pluralLabel: v.pluralLabel,
      description: v.description,
      nameFieldLabel: v.nameFieldLabel,
      // Switching an object with records between text and auto-number names is not supported.
      ...(obj.isCustom ? { nameFieldType: v.nameFieldType, autoNumberFormat: v.autoNumberFormat } : v.nameFieldType === 'autonumber' ? { autoNumberFormat: v.autoNumberFormat } : {}),
      icon: clean(input.icon, 30) || obj.icon,
      defaultSharing: v.defaultSharing,
      allowActivities: input.allowActivities ?? obj.allowActivities,
      allowReports: input.allowReports ?? obj.allowReports,
      allowSearch: input.allowSearch ?? obj.allowSearch,
      trackHistory: input.trackHistory ?? obj.trackHistory,
    };
    await db
      .update(objects)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(objects.id, obj.id));
    await audit(cu, { category: 'settings', action: 'object.updated', summary: `Updated object "${v.label}"`, href: `/setup/objects/${apiName}`, details: changes(obj, next) });
    revalidateObject(apiName);
    return {};
  });
}

/** Deletes a custom object with its fields, layouts and all its records. */
export async function deleteObject(apiName: string, confirmation: string): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, apiName);
    if (!obj.isCustom) throw new SetupError('Standard objects cannot be deleted');
    if (confirmation !== apiName) throw new SetupError(`Type ${apiName} to confirm`);
    const db = await getDb();
    // Fields elsewhere that point at this object would break.
    const refs = await db
      .select({ label: fields.label, objectId: fields.objectId })
      .from(fields)
      .where(and(eq(fields.orgId, cu.org.id), sql`${fields.settings}->>'referenceTo' = ${apiName}`, sql`${fields.objectId} <> ${obj.id}`));
    if (refs.length) throw new SetupError(`Delete the fields that link to this object first: ${refs.map((r) => r.label).join(', ')}`);
    await db.transaction(async (tx) => {
      await tx.delete(objects).where(eq(objects.id, obj.id));
      for (const app of await tx.select().from(apps).where(eq(apps.orgId, cu.org.id))) {
        if (app.navItems.includes(apiName)) await tx.update(apps).set({ navItems: app.navItems.filter((n) => n !== apiName) }).where(eq(apps.id, app.id));
      }
    });
    await audit(cu, { category: 'settings', action: 'object.deleted', summary: `Deleted object "${obj.label}" with all its records`, href: null, details: { apiName } });
    revalidatePath('/setup/objects');
    return {};
  });
}

/* ------------------------------------------------------------------ */
/* Fields                                                              */
/* ------------------------------------------------------------------ */

export interface FieldInput {
  label: string;
  type: FieldType;
  required?: boolean;
  unique?: boolean;
  helpText?: string;
  description?: string;
  settings?: FieldSettings;
  /** Add the new field to every page layout of the object. */
  addToLayouts?: boolean;
}

function normaliseValues(values: PicklistValue[] | undefined): PicklistValue[] {
  const seen = new Set<string>();
  const out: PicklistValue[] = [];
  let hasDefault = false;
  for (const v of values || []) {
    const value = clean(v.value, 255);
    if (!value || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    const isDefault = Boolean(v.isDefault) && !hasDefault && v.isActive !== false;
    if (isDefault) hasDefault = true;
    out.push({
      value,
      ...(clean(v.label, 255) && v.label !== value ? { label: clean(v.label, 255) } : {}),
      ...(isDefault ? { isDefault: true } : {}),
      ...(v.isActive === false ? { isActive: false } : {}),
      ...(/^#[0-9a-f]{6}$/i.test(v.color || '') ? { color: v.color } : {}),
    });
  }
  return out;
}

/** Validates and normalises type-specific settings. */
async function checkSettings(orgId: string, objApi: string, type: FieldType, s: FieldSettings = {}, fieldApiName?: string): Promise<FieldSettings> {
  const out: FieldSettings = {};
  const int = (n: unknown, min: number, max: number, def: number) => {
    const v = Math.round(Number(n));
    return Number.isFinite(v) ? Math.min(Math.max(v, min), max) : def;
  };
  switch (type) {
    case 'text':
      out.length = int(s.length, 1, 255, 255);
      break;
    case 'textarea':
      out.lines = int(s.lines, 2, 10, 3);
      break;
    case 'longtext':
    case 'richtext':
      out.length = int(s.length, 256, 131072, 32768);
      out.lines = int(s.lines, 2, 50, 5);
      break;
    case 'number':
    case 'percent':
      out.precision = 18;
      out.scale = int(s.scale, 0, 8, type === 'percent' ? 2 : 0);
      break;
    case 'currency':
      out.precision = 18;
      out.scale = int(s.scale, 0, 6, 2);
      break;
    case 'picklist':
    case 'multipicklist': {
      out.values = normaliseValues(s.values);
      if (!out.values.length) throw new SetupError('Add at least one dropdown value');
      out.restricted = true;
      if (s.controllingField) {
        const obj = await loadObject(orgId, objApi);
        const ctl = obj.byApi[s.controllingField];
        if (!ctl || !['picklist', 'checkbox'].includes(ctl.type) || s.controllingField === fieldApiName) throw new SetupError('The controlling field must be another dropdown or checkbox');
        out.controllingField = s.controllingField;
        const deps: Record<string, string[]> = {};
        const known = new Set(out.values.map((v) => v.value));
        for (const [k, list] of Object.entries(s.dependencies || {})) deps[k] = (list || []).filter((x) => known.has(x));
        out.dependencies = deps;
      }
      break;
    }
    case 'lookup':
    case 'masterdetail': {
      const target = clean(s.referenceTo, 60);
      if (target !== 'User' && !(await describeObject(orgId, target))) throw new SetupError('Choose the object to link to');
      if (type === 'masterdetail' && target === 'User') throw new SetupError('A Parent Link must point to an object, not users');
      out.referenceTo = target;
      out.relationshipLabel = clean(s.relationshipLabel, 80) || undefined;
      break;
    }
    case 'formula': {
      const formula = clean(s.formula, 4000);
      if (!formula) throw new SetupError('Enter a formula');
      const obj = await loadObject(orgId, objApi);
      const refs = referencedFields(compile(formula));
      const missing = [...refs].filter((r) => !r.startsWith('$') && !obj.byApi[r]);
      if (missing.length) throw new SetupError(`Unknown field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
      if (fieldApiName && refs.has(fieldApiName)) throw new SetupError('A formula cannot refer to itself');
      const rt = ['text', 'number', 'currency', 'percent', 'date', 'checkbox'].includes(String(s.returnType)) ? String(s.returnType) : 'text';
      out.formula = formula;
      out.returnType = rt;
      if (['number', 'currency', 'percent'].includes(rt)) out.scale = int(s.scale, 0, 8, 2);
      break;
    }
    case 'rollup': {
      const r = s.rollup;
      if (!r?.childObject || !r.relationshipField) throw new SetupError('Choose the child object to total');
      const child = await describeObject(orgId, r.childObject);
      const rel = child?.byApi[r.relationshipField];
      if (!child || !rel || rel.type !== 'masterdetail' || rel.settings.referenceTo !== objApi) {
        throw new SetupError('Totals work over child objects that have a Parent Link to this object');
      }
      const op = (['count', 'sum', 'min', 'max'] as const).includes(r.operation) ? r.operation : 'count';
      if (op !== 'count') {
        const f = r.field ? child.byApi[r.field] : undefined;
        const numeric = f && (['number', 'currency', 'percent', 'date'].includes(f.type) || (f.type === 'formula' && ['number', 'currency', 'percent'].includes(String(f.settings.returnType))));
        if (!numeric) throw new SetupError('Choose a number, currency, percent or date field to total');
      }
      out.rollup = { childObject: child.apiName, relationshipField: rel.apiName, operation: op, field: op === 'count' ? undefined : r.field, filters: (r.filters || []).slice(0, 10) };
      const f = r.field ? child.byApi[r.field] : undefined;
      out.returnType = op === 'count' ? 'number' : f?.type === 'formula' ? String(f.settings.returnType) : f?.type || 'number';
      break;
    }
    case 'autonumber': {
      const fmt = clean(s.displayFormat, 40);
      if (!/\{0+\}/.test(fmt)) throw new SetupError('The format needs a number part, e.g. WR-{0000}');
      out.displayFormat = fmt;
      out.startingNumber = int(s.startingNumber, 0, 1e9, 1);
      break;
    }
    case 'encrypted':
      out.length = int(s.length, 1, 175, 175);
      out.maskChar = s.maskChar === '*' ? '*' : '•';
      break;
  }
  if (s.defaultValue !== undefined && s.defaultValue !== '' && !['formula', 'rollup', 'autonumber', 'picklist', 'multipicklist'].includes(type)) {
    out.defaultValue = type === 'checkbox' ? Boolean(s.defaultValue) : typeof s.defaultValue === 'string' ? s.defaultValue.slice(0, 255) : s.defaultValue;
  }
  if (type === 'checkbox' && out.defaultValue === undefined) out.defaultValue = false;
  if (s.inlineEdit === true && INLINE_EDIT_TYPES.has(type)) out.inlineEdit = true;
  return out;
}

export async function createField(objectApi: string, input: FieldInput): Promise<Result<{ apiName: string }>> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    if (!FIELD_TYPE_MAP[input.type]) throw new SetupError('Choose a field type');
    const label = clean(input.label, 80);
    if (!label) throw new SetupError('Enter a field label');
    const apiName = customFieldApiName(label);
    if (!API_NAME_RE.test(apiName)) throw new SetupError('Use letters and numbers in the label');
    if (obj.byApi[apiName]) throw new SetupError(`This object already has a field named ${apiName}`);
    const settings = await checkSettings(cu.org.id, obj.apiName, input.type, input.settings);
    const computed = ['formula', 'rollup', 'autonumber'].includes(input.type);

    const db = await getDb();
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${fields.sortOrder}), 0)` }).from(fields).where(eq(fields.objectId, obj.id));
    await db.insert(fields).values({
      orgId: cu.org.id,
      objectId: obj.id,
      apiName,
      label,
      type: input.type,
      isCustom: true,
      required: !computed && (input.type === 'masterdetail' || Boolean(input.required)),
      unique: !computed && Boolean(input.unique) && ['text', 'email', 'phone', 'number', 'gstin', 'pan'].includes(input.type),
      settings,
      helpText: clean(input.helpText, 500) || null,
      description: clean(input.description, 1000) || null,
      sortOrder: Number(max) + 1,
    });

    if (input.addToLayouts !== false) {
      const layouts = await db.select().from(pageLayouts).where(eq(pageLayouts.objectId, obj.id));
      for (const l of layouts) {
        const def = structuredClone(l.layout);
        const section = def.sections.find((s) => s.id !== 'system') || def.sections[0];
        if (!section) continue;
        const col = section.fields.reduce((best, c, i) => (c.length < section.fields[best].length ? i : best), 0);
        section.fields[col].push(apiName);
        await db.update(pageLayouts).set({ layout: def, updatedAt: new Date() }).where(eq(pageLayouts.id, l.id));
      }
    }
    // A new Parent Link / Link shows as a related list on the parent's default layout.
    if (input.type === 'masterdetail' || input.type === 'lookup') {
      const parent = settings.referenceTo && settings.referenceTo !== 'User' ? await describeObject(cu.org.id, settings.referenceTo) : null;
      if (parent) {
        const layouts = await db.select().from(pageLayouts).where(eq(pageLayouts.objectId, parent.id));
        for (const l of layouts) {
          const def = structuredClone(l.layout);
          def.relatedLists = [...(def.relatedLists || []), { object: obj.apiName, field: apiName, columns: [] }];
          await db.update(pageLayouts).set({ layout: def }).where(eq(pageLayouts.id, l.id));
        }
      }
    }
    await audit(cu, { category: 'settings', action: 'field.created', summary: `Created field "${label}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/fields/${apiName}`, details: { apiName, type: input.type, ...(settings.referenceTo ? { referenceTo: settings.referenceTo } : {}) } });
    revalidateObject(objectApi);
    return { apiName };
  });
}

export async function updateField(objectApi: string, fieldApi: string, input: Omit<FieldInput, 'type'>): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    const f = obj.byApi[fieldApi];
    if (!f || f.isSystem || !f.id) throw new SetupError('This field cannot be edited here');
    const label = clean(input.label, 80);
    if (!label) throw new SetupError('Enter a field label');
    const type = f.type as FieldType;
    const settings = await checkSettings(cu.org.id, obj.apiName, type, { ...f.settings, ...(input.settings || {}) }, fieldApi);
    // Keep the running counter of custom auto-number fields.
    const nextNumber = (f.settings as { nextNumber?: number }).nextNumber;
    const computed = ['formula', 'rollup', 'autonumber'].includes(type);
    const db = await getDb();
    const next = {
      label,
      helpText: clean(input.helpText, 500) || null,
      description: clean(input.description, 1000) || null,
      // Locked standard fields keep their required setting; Parent Links are always required.
      required: f.isLocked || type === 'masterdetail' ? f.required : !computed && Boolean(input.required),
      unique: f.isLocked ? f.unique : !computed && Boolean(input.unique),
      settings: nextNumber ? { ...settings, nextNumber } : settings,
    };
    await db
      .update(fields)
      .set({ ...next, updatedAt: new Date() })
      .where(eq(fields.id, f.id));
    const before = { label: f.label, helpText: f.helpText ?? null, description: f.description ?? null, required: f.required, unique: f.unique, settings: f.settings };
    await audit(cu, { category: 'settings', action: 'field.updated', summary: `Updated field "${label}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/fields/${fieldApi}`, details: changes(before, next) });
    revalidateObject(objectApi);
    return {};
  });
}

/**
 * A user control: rename fields (the headings people see on pages, lists and forms) and change their
 * help text. Nothing else about the field changes; that is a developer control (updateField).
 */
export async function saveFieldLabels(objectApi: string, labels: Record<string, { label: string; helpText?: string }>): Promise<Result> {
  return run(async () => {
    const cu = await requireCustomize();
    const obj = await loadObject(cu.org.id, objectApi);
    const db = await getDb();
    const changes = Object.entries(labels ?? {}).slice(0, 500);
    const renamed: Record<string, { from: { label: string; helpText: string | null }; to: { label: string; helpText: string | null } }> = {};
    for (const [fieldApi, input] of changes) {
      const f = obj.byApi[fieldApi];
      if (!f?.id) continue;
      const label = clean(input?.label, 80);
      if (!label) throw new SetupError(`Enter a label for ${f.label}`);
      const helpText = clean(input?.helpText, 500) || null;
      if (label === f.label && helpText === (f.helpText || null)) continue;
      await db.update(fields).set({ label, helpText, updatedAt: new Date() }).where(and(eq(fields.id, f.id), eq(fields.orgId, cu.org.id)));
      renamed[fieldApi] = { from: { label: f.label, helpText: f.helpText || null }, to: { label, helpText } };
    }
    const n = Object.keys(renamed).length;
    if (n) await audit(cu, { category: 'settings', action: 'field.labels-saved', summary: `Changed ${n} field label${n > 1 ? 's' : ''} on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/labels`, details: renamed });
    revalidateObject(objectApi);
    revalidatePath('/app', 'layout');
    return {};
  });
}

export async function deleteField(objectApi: string, fieldApi: string): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    const f = obj.byApi[fieldApi];
    if (!f?.id || !f.isCustom) throw new SetupError('Only custom fields can be deleted');
    const db = await getDb();
    // Formulas, totals and rules that use the field would break.
    const users: string[] = [];
    for (const other of obj.fields) {
      if (other.type === 'formula' && other.settings.formula && referencedFields(compile(other.settings.formula)).has(fieldApi)) users.push(`formula field ${other.label}`);
      if (other.settings.controllingField === fieldApi) users.push(`dependent dropdown ${other.label}`);
    }
    const rules = await db.select().from(validationRules).where(eq(validationRules.objectId, obj.id));
    for (const r of rules) {
      try {
        if (referencedFields(compile(r.formula)).has(fieldApi)) users.push(`alert rule ${r.name}`);
      } catch {
        /* broken rule: ignore */
      }
    }
    const rollupUsers = await db.select({ label: fields.label }).from(fields).where(and(eq(fields.orgId, cu.org.id), sql`${fields.settings}->'rollup'->>'childObject' = ${obj.apiName}`, sql`(${fields.settings}->'rollup'->>'relationshipField' = ${fieldApi} or ${fields.settings}->'rollup'->>'field' = ${fieldApi})`));
    users.push(...rollupUsers.map((u) => `total field ${u.label}`));
    if (users.length) throw new SetupError(`This field is used by ${users.join(', ')}. Change those first.`);

    await db.transaction(async (tx) => {
      await tx.delete(fields).where(eq(fields.id, f.id!));
      for (const l of await tx.select().from(pageLayouts).where(eq(pageLayouts.objectId, obj.id))) {
        const def = structuredClone(l.layout);
        def.sections.forEach((s) => (s.fields = s.fields.map((c) => c.filter((x) => x !== fieldApi))));
        def.highlights = (def.highlights || []).filter((x) => x !== fieldApi);
        await tx.update(pageLayouts).set({ layout: def }).where(eq(pageLayouts.id, l.id));
      }
      for (const v of await tx.select().from(listViews).where(eq(listViews.objectId, obj.id))) {
        await tx
          .update(listViews)
          .set({ columns: v.columns.filter((c) => c !== fieldApi), filters: v.filters.filter((x) => x.field !== fieldApi) })
          .where(eq(listViews.id, v.id));
      }
      // Related lists on the parent for a deleted Link.
      if (f.settings.referenceTo) {
        const parent = await describeObject(cu.org.id, f.settings.referenceTo);
        if (parent) {
          for (const l of await tx.select().from(pageLayouts).where(eq(pageLayouts.objectId, parent.id))) {
            const def = structuredClone(l.layout);
            def.relatedLists = def.relatedLists.filter((r) => !(r.object === obj.apiName && r.field === fieldApi));
            await tx.update(pageLayouts).set({ layout: def }).where(eq(pageLayouts.id, l.id));
          }
        }
      }
    });
    await audit(cu, { category: 'settings', action: 'field.deleted', summary: `Deleted field "${f.label}" on ${obj.pluralLabel}`, href: null, details: { apiName: fieldApi, type: f.type } });
    revalidateObject(objectApi);
    return {};
  });
}

/** Check a formula without saving (formula editor's "Check Syntax"). */
export async function checkFormula(objectApi: string, formula: string): Promise<Result<{ fields: string[] }>> {
  return run(async () => {
    const cu = await requireUser();
    const obj = await loadObject(cu.org.id, objectApi);
    const refs = [...referencedFields(compile(formula))];
    const missing = refs.filter((r) => !r.startsWith('$') && !obj.byApi[r]);
    if (missing.length) throw new SetupError(`Unknown field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
    return { fields: refs };
  });
}

/* ------------------------------------------------------------------ */
/* Page layouts                                                        */
/* ------------------------------------------------------------------ */

function checkLayout(obj: Awaited<ReturnType<typeof loadObject>>, def: LayoutDefinition, linkFields: Map<string, string[]> = new Map()): LayoutDefinition {
  const seen = new Set<string>();
  const sections = (def.sections || []).slice(0, 30).map((s, i) => ({
    id: clean(s.id, 40) || `s${i}`,
    label: clean(s.label, 80) || 'Section',
    columns: (s.columns === 1 ? 1 : 2) as 1 | 2,
    fields: (s.fields || []).slice(0, s.columns === 1 ? 1 : 2).map((col) => (col || []).filter((f) => obj.byApi[f] && !seen.has(f) && seen.add(f))),
  }));
  for (const s of sections) while (s.fields.length < s.columns) s.fields.push([]);
  // Required fields must be on the layout, or nobody could fill them in.
  const missingRequired = obj.fields.filter((f) => f.required && !f.isSystem && !['formula', 'rollup', 'autonumber'].includes(f.type) && !seen.has(f.apiName));
  if (missingRequired.length) throw new SetupError(`Required fields must stay on the layout: ${missingRequired.map((f) => f.label).join(', ')}`);
  return {
    sections,
    // Each related list once (adding one that is already there is ignored).
    relatedLists: (def.relatedLists || [])
      .slice(0, 30)
      .map((r) => ({ object: clean(r.object, 60), field: clean(r.field, 60), columns: [...new Set((r.columns || []).slice(0, 6).map((c) => clean(c, 60)))] }))
      .filter((r, i, all) => all.findIndex((x) => x.object === r.object && x.field === r.field) === i),
    highlights: (def.highlights || []).filter((h) => obj.byApi[h]).slice(0, 6),
    readOnly: (def.readOnly || []).filter((h) => obj.byApi[h] && !obj.byApi[h].required),
    required: (def.required || []).filter((h) => obj.byApi[h]),
    widgets: cleanWidgets(def.widgets, linkFields, obj.apiName),
  };
}

/** Link fields of an object with the fields of the records they point to, for linked-record widgets. */
async function linkFieldsOf(orgId: string, obj: Awaited<ReturnType<typeof loadObject>>) {
  const out = new Map<string, string[]>();
  for (const f of obj.fields) {
    if ((f.type !== 'lookup' && f.type !== 'masterdetail') || !f.settings.referenceTo) continue;
    const target = await describeObject(orgId, f.settings.referenceTo);
    if (target) out.set(f.apiName, target.fields.map((x) => x.apiName));
  }
  return out;
}

/** Save the object's one page layout (creating it if the object has none). Changed in place on the record page. */
export async function saveObjectLayout(objectApi: string, def: LayoutDefinition): Promise<Result> {
  return run(async () => {
    // A user control: subscribers arrange their own pages.
    const cu = await requireCustomize();
    const obj = await loadObject(cu.org.id, objectApi);
    const layout = checkLayout(obj, def, await linkFieldsOf(cu.org.id, obj));
    const db = await getDb();
    const [row] = await db
      .update(pageLayouts)
      .set({ layout, updatedAt: new Date() })
      .where(and(eq(pageLayouts.objectId, obj.id), eq(pageLayouts.isDefault, true)))
      .returning({ id: pageLayouts.id });
    if (!row) await db.insert(pageLayouts).values({ orgId: cu.org.id, objectId: obj.id, name: `${obj.label} Layout`, layout, isDefault: true });
    await audit(cu, { category: 'settings', action: 'layout.saved', summary: `Saved the ${obj.label} page layout`, href: `/setup/objects/${objectApi}/layouts`, details: { sections: layout.sections.length, relatedLists: layout.relatedLists.length } });
    revalidateObject(objectApi);
    revalidatePath('/app', 'layout');
    return {};
  });
}

/* ------------------------------------------------------------------ */
/* Record types                                                        */
/* ------------------------------------------------------------------ */

export interface RecordTypeInput {
  label: string;
  description?: string;
  isActive: boolean;
  isDefault: boolean;
  picklistValues: Record<string, string[]>;
}

export async function saveRecordType(objectApi: string, id: string | null, input: RecordTypeInput): Promise<Result<{ id: string }>> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    const label = clean(input.label, 80);
    if (!label) throw new SetupError('Enter a label');
    const pv: Record<string, string[]> = {};
    for (const [field, list] of Object.entries(input.picklistValues || {})) {
      const f = obj.byApi[field];
      if (!f || !['picklist', 'multipicklist'].includes(f.type)) continue;
      const known = new Set((f.settings.values || []).map((v) => v.value));
      const chosen = (list || []).filter((x) => known.has(x));
      if (!chosen.length) throw new SetupError(`Choose at least one value for ${f.label}`);
      pv[field] = chosen;
    }
    const db = await getDb();
    const apiName = customFieldApiName(label).replace(/^c_/, '');
    const [before] = id ? await db.select().from(recordTypes).where(and(eq(recordTypes.id, id), eq(recordTypes.objectId, obj.id))).limit(1) : [];
    const saved = await db.transaction(async (tx) => {
      if (input.isDefault) await tx.update(recordTypes).set({ isDefault: false }).where(eq(recordTypes.objectId, obj.id));
      if (id) {
        const [row] = await tx
          .update(recordTypes)
          .set({ label, description: clean(input.description, 500) || null, isActive: input.isActive, isDefault: input.isDefault && input.isActive, picklistValues: pv, updatedAt: new Date() })
          .where(and(eq(recordTypes.id, id), eq(recordTypes.objectId, obj.id)))
          .returning({ id: recordTypes.id });
        if (!row) throw new SetupError('Record type not found');
        revalidateObject(objectApi);
        return { id: row.id };
      }
      const [dup] = await tx.select({ id: recordTypes.id }).from(recordTypes).where(and(eq(recordTypes.objectId, obj.id), eq(recordTypes.apiName, apiName))).limit(1);
      if (dup) throw new SetupError('A record type with this name already exists');
      const [row] = await tx
        .insert(recordTypes)
        .values({ orgId: cu.org.id, objectId: obj.id, apiName, label, description: clean(input.description, 500) || null, isActive: input.isActive, isDefault: input.isDefault && input.isActive, picklistValues: pv })
        .returning({ id: recordTypes.id });
      revalidateObject(objectApi);
      return { id: row.id };
    });
    const after = { label, description: clean(input.description, 500) || null, isActive: input.isActive, isDefault: input.isDefault && input.isActive, picklistValues: pv };
    await audit(cu, { category: 'settings', action: 'record-type.saved', summary: `${id ? 'Updated' : 'Created'} record type "${label}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}`, details: before ? changes(before, after) : after });
    return saved;
  });
}

/* ------------------------------------------------------------------ */
/* Validation rules                                                    */
/* ------------------------------------------------------------------ */

export interface ValidationRuleInput {
  name: string;
  description?: string;
  isActive: boolean;
  /** error: stops the save; success: shown after saving. */
  messageType: 'error' | 'success';
  /** banner: pinned at the top of the page; toast: pop-up. */
  display: 'banner' | 'toast';
  formula: string;
  errorMessage: string;
  /** Errors only: field to highlight in red. */
  errorField?: string | null;
}

/** Validate and tidy an alert rule; throws SetupError / FormulaError with a message for the admin. */
function normalizeRule(obj: Awaited<ReturnType<typeof loadObject>>, input: ValidationRuleInput) {
  const name = clean(input.name, 80);
  const errorMessage = clean(input.errorMessage, 255);
  const formula = clean(input.formula, 4000);
  if (!name) throw new SetupError('Name the rule');
  const messageType = input.messageType === 'success' ? 'success' : 'error';
  const display = input.display === 'toast' ? 'toast' : 'banner';
  if (!formula) throw new SetupError(messageType === 'error' ? 'Enter the condition that makes a record wrong' : 'Enter the condition for showing the message');
  if (!errorMessage) throw new SetupError('Enter the message users will see');
  const missing = [...referencedFields(compile(formula))].filter((r) => !r.startsWith('$') && !obj.byApi[r]);
  if (missing.length) throw new SetupError(`Unknown field${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}`);
  const errorField = messageType === 'error' && input.errorField && obj.byApi[input.errorField] ? input.errorField : null;
  return { name, description: clean(input.description, 1000) || null, isActive: input.isActive, messageType, display, formula, errorMessage, errorField };
}

export async function saveValidationRule(objectApi: string, id: string | null, input: ValidationRuleInput): Promise<Result<{ id: string }>> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    const values = normalizeRule(obj, input);
    const db = await getDb();
    if (id) {
      const [before] = await db.select().from(validationRules).where(and(eq(validationRules.id, id), eq(validationRules.objectId, obj.id))).limit(1);
      const [row] = await db.update(validationRules).set({ ...values, updatedAt: new Date() }).where(and(eq(validationRules.id, id), eq(validationRules.objectId, obj.id))).returning({ id: validationRules.id });
      if (!row) throw new SetupError('Rule not found');
      await audit(cu, { category: 'settings', action: 'validation-rule.saved', summary: `Updated alert rule "${values.name}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/alert-rules/${row.id}`, details: before && changes(before, values) });
      revalidateObject(objectApi);
      return { id: row.id };
    }
    const [row] = await db.insert(validationRules).values({ orgId: cu.org.id, objectId: obj.id, ...values }).returning({ id: validationRules.id });
    await audit(cu, { category: 'settings', action: 'validation-rule.saved', summary: `Created alert rule "${values.name}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/alert-rules/${row.id}`, details: { messageType: values.messageType, isActive: values.isActive, formula: values.formula } });
    revalidateObject(objectApi);
    return { id: row.id };
  });
}

export async function setValidationRuleActive(objectApi: string, id: string, isActive: boolean): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    const db = await getDb();
    const [row] = await db
      .update(validationRules)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(validationRules.id, id), eq(validationRules.objectId, obj.id), eq(validationRules.orgId, cu.org.id)))
      .returning({ name: validationRules.name });
    if (row) await audit(cu, { category: 'settings', action: `validation-rule.${isActive ? 'activated' : 'deactivated'}`, summary: `${isActive ? 'Activated' : 'Deactivated'} alert rule "${row.name}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/alert-rules/${id}` });
    revalidateObject(objectApi);
    return {};
  });
}

/** The workspace's copy of a ready-made alert rule, creating it (on or off) when there is none yet. */
async function alertTemplateRow(objectApi: string, key: string, createActive: boolean) {
  const cu = await requireDeveloper();
  const obj = await loadObject(cu.org.id, objectApi);
  const t = alertTemplate(key);
  if (!t || t.object !== obj.apiName) throw new SetupError('Ready-made alert rule not found');
  const db = await getDb();
  const [row] = await db
    .select({ id: validationRules.id })
    .from(validationRules)
    .where(and(eq(validationRules.orgId, cu.org.id), eq(validationRules.objectId, obj.id), eq(validationRules.templateKey, key)))
    .limit(1);
  if (row) return { id: row.id, created: false, db, obj, cu, t };
  let values;
  try {
    values = normalizeRule(obj, { name: t.name, description: t.description, isActive: createActive, messageType: t.messageType, display: t.display, formula: t.formula, errorMessage: t.message, errorField: t.errorField ?? null });
  } catch (e) {
    if (e instanceof SetupError || e instanceof FormulaError) throw new SetupError(`“${t.name}” no longer fits your ${obj.label} fields (${e.message}).`);
    throw e;
  }
  const [created] = await db.insert(validationRules).values({ orgId: cu.org.id, objectId: obj.id, ...values, templateKey: key }).returning({ id: validationRules.id });
  return { id: created.id, created: true, db, obj, cu, t };
}

/** Switch a ready-made alert rule on or off. */
export async function setAlertTemplate(objectApi: string, key: string, isActive: boolean): Promise<Result> {
  return run(async () => {
    const r = await alertTemplateRow(objectApi, key, isActive);
    if (!r.created) await r.db.update(validationRules).set({ isActive, updatedAt: new Date() }).where(and(eq(validationRules.id, r.id), eq(validationRules.orgId, r.cu.org.id)));
    await audit(r.cu, { category: 'settings', action: `validation-rule.${isActive ? 'activated' : 'deactivated'}`, summary: `Switched ${isActive ? 'on' : 'off'} ready-made alert rule "${r.t.name}" on ${r.obj.pluralLabel}`, href: `/setup/objects/${objectApi}/alert-rules/${r.id}`, details: { templateKey: key } });
    revalidateObject(objectApi);
    return {};
  });
}

/** Open a ready-made alert rule for editing (copied into the workspace switched off if it isn't there yet). */
export async function customiseAlertTemplate(objectApi: string, key: string): Promise<Result<{ id: string }>> {
  return run(async () => {
    const r = await alertTemplateRow(objectApi, key, false);
    if (r.created) await audit(r.cu, { category: 'settings', action: 'validation-rule.copied', summary: `Copied ready-made alert rule "${r.t.name}" to ${r.obj.pluralLabel} (switched off)`, href: `/setup/objects/${objectApi}/alert-rules/${r.id}`, details: { templateKey: key } });
    revalidateObject(objectApi);
    return { id: r.id };
  });
}

export async function deleteValidationRule(objectApi: string, id: string): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    const db = await getDb();
    const [row] = await db.delete(validationRules).where(and(eq(validationRules.id, id), eq(validationRules.objectId, obj.id))).returning({ name: validationRules.name });
    if (row) await audit(cu, { category: 'settings', action: 'validation-rule.deleted', summary: `Deleted alert rule "${row.name}" on ${obj.pluralLabel}`, href: null });
    revalidateObject(objectApi);
    return {};
  });
}

/* ------------------------------------------------------------------ */
/* Duplicate rules                                                     */
/* ------------------------------------------------------------------ */

export interface DuplicateRuleInput {
  name: string;
  isActive: boolean;
  action: 'warn' | 'block';
  conditions: DuplicateMatch[];
}

const MATCH_METHODS = new Set(['exact', 'fuzzy', 'phone', 'email']);
const MATCHABLE_TYPES = new Set(['text', 'email', 'phone', 'url', 'gstin', 'pan', 'pincode', 'number', 'picklist', 'lookup', 'masterdetail', 'date', 'textarea']);

export async function saveDuplicateRule(objectApi: string, id: string | null, input: DuplicateRuleInput): Promise<Result<{ id: string }>> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    const name = clean(input.name, 80);
    if (!name) throw new SetupError('Name the rule');
    const seen = new Set<string>();
    const conditions = (input.conditions || [])
      .filter((c) => obj.byApi[c.field] && MATCHABLE_TYPES.has(obj.byApi[c.field].type === 'autonumber' ? 'text' : obj.byApi[c.field].type) && MATCH_METHODS.has(c.method) && !seen.has(c.field) && seen.add(c.field))
      .slice(0, 5)
      .map((c) => ({ field: c.field, method: c.method }));
    if (!conditions.length) throw new SetupError('Choose at least one field to match on');
    const values = { name, isActive: Boolean(input.isActive), action: input.action === 'block' ? 'block' : 'warn', conditions };
    const db = await getDb();
    if (id) {
      const [before] = await db.select().from(duplicateRules).where(and(eq(duplicateRules.id, id), eq(duplicateRules.objectId, obj.id))).limit(1);
      const [row] = await db.update(duplicateRules).set({ ...values, updatedAt: new Date() }).where(and(eq(duplicateRules.id, id), eq(duplicateRules.objectId, obj.id))).returning({ id: duplicateRules.id });
      if (!row) throw new SetupError('Rule not found');
      await audit(cu, { category: 'settings', action: 'duplicate-rule.saved', summary: `Updated duplicate rule "${name}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/duplicate-rules/${row.id}`, details: before && changes(before, values) });
      revalidateObject(objectApi);
      return { id: row.id };
    }
    const [row] = await db.insert(duplicateRules).values({ orgId: cu.org.id, objectId: obj.id, ...values }).returning({ id: duplicateRules.id });
    await audit(cu, { category: 'settings', action: 'duplicate-rule.saved', summary: `Created duplicate rule "${name}" on ${obj.pluralLabel}`, href: `/setup/objects/${objectApi}/duplicate-rules/${row.id}`, details: { action: values.action, isActive: values.isActive, conditions } });
    revalidateObject(objectApi);
    return { id: row.id };
  });
}

export async function deleteDuplicateRule(objectApi: string, id: string): Promise<Result> {
  return run(async () => {
    const cu = await requireDeveloper();
    const obj = await loadObject(cu.org.id, objectApi);
    const db = await getDb();
    const [row] = await db.delete(duplicateRules).where(and(eq(duplicateRules.id, id), eq(duplicateRules.objectId, obj.id))).returning({ name: duplicateRules.name });
    if (row) await audit(cu, { category: 'settings', action: 'duplicate-rule.deleted', summary: `Deleted duplicate rule "${row.name}" on ${obj.pluralLabel}`, href: null });
    revalidateObject(objectApi);
    return {};
  });
}

/* ------------------------------------------------------------------ */
/* List views (any user may make their own; admins make shared ones)   */
/* ------------------------------------------------------------------ */

export interface ListViewInput {
  name: string;
  scope: 'all' | 'mine';
  columns: string[];
  filters: FilterCondition[];
  sortField?: string;
  sortDir?: 'asc' | 'desc';
  /** Visible to everyone (needs Customise Application) or only to me. */
  shared: boolean;
  formatRules?: FormatRule[];
  kanbanField?: string;
  kanbanSumField?: string;
}

const FORMAT_COLOR_NAMES = new Set(['red', 'amber', 'green', 'blue', 'violet', 'gray']);

const OPERATORS = new Set(['equals', 'notEquals', 'contains', 'notContains', 'startsWith', 'lessThan', 'greaterThan', 'lessOrEqual', 'greaterOrEqual', 'isBlank', 'isNotBlank', 'in']);

export async function saveListView(objectApi: string, id: string | null, input: ListViewInput): Promise<Result<{ id: string }>> {
  return run(async () => {
    const cu = await requireUser();
    const canShare = Boolean(cu.profile?.systemPermissions?.customizeApplication);
    const obj = await loadObject(cu.org.id, objectApi);
    const name = clean(input.name, 80);
    if (!name) throw new SetupError('Name the list view');
    // Only fields this person can see: a list view must not show or test what is hidden from them.
    const usable = (f: string | undefined): f is string => Boolean(f && obj.byApi[f] && canQueryField(cu, obj, f));
    const columns = [...new Set(input.columns)].filter(usable).slice(0, 15);
    if (!columns.length) throw new SetupError('Choose at least one column');
    const filters = (input.filters || [])
      .filter((f) => usable(f.field) && OPERATORS.has(f.operator))
      .slice(0, 10)
      .map((f) => ({ field: f.field, operator: f.operator, value: clean(f.value, 255) }));
    const values = {
      name,
      scope: input.scope === 'mine' ? 'mine' : 'all',
      columns,
      filters,
      sortField: usable(input.sortField) ? input.sortField : null,
      sortDir: input.sortDir === 'asc' ? 'asc' : 'desc',
      ownerId: input.shared && canShare ? null : cu.user.id,
      formatRules: (input.formatRules || [])
        .filter((r) => r?.when && usable(r.when.field) && OPERATORS.has(r.when.operator) && FORMAT_COLOR_NAMES.has(r.color) && (!r.target || r.target === '*' || usable(r.target)))
        .slice(0, 10)
        .map((r) => ({ when: { field: r.when.field, operator: r.when.operator, value: clean(r.when.value, 255) }, target: r.target && r.target !== '*' ? r.target : undefined, color: r.color, bold: Boolean(r.bold) })),
      kanbanField: usable(input.kanbanField) && obj.byApi[input.kanbanField].type === 'picklist' ? input.kanbanField : null,
      kanbanSumField: usable(input.kanbanSumField) ? input.kanbanSumField : null,
    };
    const db = await getDb();
    if (id) {
      const [v] = await db.select().from(listViews).where(and(eq(listViews.id, id), eq(listViews.objectId, obj.id))).limit(1);
      if (!v) throw new SetupError('List view not found');
      if (v.ownerId ? v.ownerId !== cu.user.id : !canShare) throw new SetupError('You can only change your own list views');
      await db.update(listViews).set(values).where(eq(listViews.id, id));
      // Only shared list views are recorded; personal ones change nobody else's view.
      if (!v.ownerId || !values.ownerId) await audit(cu, { category: 'settings', action: 'list-view.saved', summary: `Updated shared list view "${name}" on ${obj.pluralLabel}`, href: null, details: changes(v, values, ['name', 'scope', 'columns', 'filters', 'sortField', 'sortDir', 'ownerId']) });
      return { id };
    }
    const [row] = await db.insert(listViews).values({ orgId: cu.org.id, objectId: obj.id, ...values }).returning({ id: listViews.id });
    if (!values.ownerId) await audit(cu, { category: 'settings', action: 'list-view.saved', summary: `Created shared list view "${name}" on ${obj.pluralLabel}`, href: null, details: { scope: values.scope, columns } });
    return { id: row.id };
  });
}

export async function deleteListView(objectApi: string, id: string): Promise<Result> {
  return run(async () => {
    const cu = await requireUser();
    const canShare = Boolean(cu.profile?.systemPermissions?.customizeApplication);
    const obj = await loadObject(cu.org.id, objectApi);
    const db = await getDb();
    const [v] = await db.select().from(listViews).where(and(eq(listViews.id, id), eq(listViews.objectId, obj.id))).limit(1);
    if (!v) throw new SetupError('List view not found');
    if (v.ownerId ? v.ownerId !== cu.user.id : !canShare) throw new SetupError('You can only delete your own list views');
    await db.delete(listViews).where(eq(listViews.id, id));
    if (!v.ownerId) await audit(cu, { category: 'settings', action: 'list-view.deleted', summary: `Deleted shared list view "${v.name}" on ${obj.pluralLabel}`, href: null });
    return {};
  });
}
