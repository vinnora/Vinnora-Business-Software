/** Object + field metadata as pages and the record service use it. Server-only. */
import { cache } from 'react';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { fields, listViews, objects, pageLayouts, recordTypes, type FieldSettings, type LayoutDefinition } from '@/lib/db/schema';
import { FIRST_NAME, isPersonObject, LAST_NAME } from './field-rules';
import { SYSTEM_FIELDS } from './standard-objects';

export interface FieldDef {
  id?: string;
  apiName: string;
  label: string;
  type: string;
  required: boolean;
  unique: boolean;
  isCustom: boolean;
  /** System column on `records` (name, owner, audit fields) rather than a `data` key. */
  isSystem: boolean;
  isLocked: boolean;
  settings: FieldSettings;
  helpText?: string | null;
  description?: string | null;
  sortOrder: number;
}

export type ObjectDef = typeof objects.$inferSelect & {
  fields: FieldDef[];
  byApi: Record<string, FieldDef>;
  /** Has First Name and Last Name: the name is the two joined (see field-rules). */
  person: boolean;
};

/** Object with its fields, including the name field and the system fields. Cached per request. */
export const describeObject = cache(async (orgId: string, apiName: string): Promise<ObjectDef | null> => {
  const db = await getDb();
  const [obj] = await db.select().from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, apiName))).limit(1);
  if (!obj) return null;
  const rows = await db.select().from(fields).where(eq(fields.objectId, obj.id)).orderBy(asc(fields.sortOrder), asc(fields.createdAt));
  // Person objects: Last Name is always required, First Name never, and the name is worked out from them.
  const person = obj.nameFieldType !== 'autonumber' && isPersonObject((api) => rows.some((r) => r.apiName === api));

  const nameField: FieldDef = {
    apiName: 'name',
    label: obj.nameFieldLabel,
    type: obj.nameFieldType === 'autonumber' ? 'autonumber' : 'text',
    required: obj.nameFieldType !== 'autonumber' && !person,
    unique: false,
    isCustom: false,
    isSystem: true,
    isLocked: true,
    settings: obj.nameFieldType === 'autonumber' ? { displayFormat: obj.autoNumberFormat || '{0000}' } : { length: 255 },
    sortOrder: -1,
  };
  const sys: FieldDef[] = SYSTEM_FIELDS.map((f, i) => ({
    apiName: f.apiName,
    label: f.label,
    type: f.type,
    required: false,
    unique: false,
    isCustom: false,
    isSystem: true,
    isLocked: true,
    settings: f.settings || {},
    sortOrder: 10000 + i,
  }));
  const list: FieldDef[] = [
    nameField,
    ...rows.map((r) => ({
      id: r.id,
      apiName: r.apiName,
      label: r.label,
      type: r.type,
      required: person && r.apiName === LAST_NAME ? true : person && r.apiName === FIRST_NAME ? false : r.required,
      unique: r.unique,
      isCustom: r.isCustom,
      isSystem: false,
      isLocked: r.isLocked,
      settings: r.settings || {},
      helpText: r.helpText,
      description: r.description,
      sortOrder: r.sortOrder,
    })),
    ...sys,
  ];
  return { ...obj, fields: list, byApi: Object.fromEntries(list.map((f) => [f.apiName, f])), person };
});

export const getObjectById = cache(async (orgId: string, objectId: string) => {
  const db = await getDb();
  const [obj] = await db.select().from(objects).where(and(eq(objects.orgId, orgId), eq(objects.id, objectId))).limit(1);
  return obj ?? null;
});

/**
 * The object's page layout. There is one per object, shared by every user and record type, and
 * administrators change it in place on the record page.
 */
export const objectLayout = cache(async (orgId: string, objectId: string): Promise<LayoutDefinition | null> => {
  const db = await getDb();
  const [def] = await db
    .select({ layout: pageLayouts.layout })
    .from(pageLayouts)
    .where(and(eq(pageLayouts.orgId, orgId), eq(pageLayouts.objectId, objectId), eq(pageLayouts.isDefault, true)))
    .limit(1);
  return def?.layout ? placeOnce(def.layout) : null;
});

/**
 * Each field on the page once, where it first appears. Older default layouts put the street
 * lines in both the address and the notes sections, which drew the box twice on the form.
 */
function placeOnce(layout: LayoutDefinition): LayoutDefinition {
  const seen = new Set<string>();
  // Sections left empty stay, so the page editor still shows them; pages skip empty ones.
  const sections = layout.sections.map((s) => ({ ...s, fields: s.fields.map((col) => col.filter((api) => (seen.has(api) ? false : (seen.add(api), true)))) }));
  return { ...layout, sections };
}

export async function getListViews(orgId: string, objectId: string, userId: string) {
  const db = await getDb();
  const rows = await db.select().from(listViews).where(and(eq(listViews.orgId, orgId), eq(listViews.objectId, objectId))).orderBy(asc(listViews.createdAt));
  return rows.filter((v) => !v.ownerId || v.ownerId === userId);
}

export async function getRecordTypes(orgId: string, objectId: string) {
  const db = await getDb();
  return db.select().from(recordTypes).where(and(eq(recordTypes.orgId, orgId), eq(recordTypes.objectId, objectId))).orderBy(asc(recordTypes.label));
}
