/** Object + field metadata as pages and the record service use it. Server-only. */
import { cache } from 'react';
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { fields, layoutAssignments, listViews, objects, pageLayouts, recordTypes, type FieldSettings, type LayoutDefinition } from '@/lib/db/schema';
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

export type ObjectDef = typeof objects.$inferSelect & { fields: FieldDef[]; byApi: Record<string, FieldDef> };

/** Object with its fields, including the name field and the system fields. Cached per request. */
export const describeObject = cache(async (orgId: string, apiName: string): Promise<ObjectDef | null> => {
  const db = await getDb();
  const [obj] = await db.select().from(objects).where(and(eq(objects.orgId, orgId), eq(objects.apiName, apiName))).limit(1);
  if (!obj) return null;
  const rows = await db.select().from(fields).where(eq(fields.objectId, obj.id)).orderBy(asc(fields.sortOrder), asc(fields.createdAt));

  const nameField: FieldDef = {
    apiName: 'name',
    label: obj.nameFieldLabel,
    type: obj.nameFieldType === 'autonumber' ? 'autonumber' : 'text',
    required: obj.nameFieldType !== 'autonumber',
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
      required: r.required,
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
  return { ...obj, fields: list, byApi: Object.fromEntries(list.map((f) => [f.apiName, f])) };
});

export const getObjectById = cache(async (orgId: string, objectId: string) => {
  const db = await getDb();
  const [obj] = await db.select().from(objects).where(and(eq(objects.orgId, orgId), eq(objects.id, objectId))).limit(1);
  return obj ?? null;
});

/** The layout for a profile (and record type), falling back to the object's default layout. */
export const resolveLayout = cache(async (orgId: string, objectId: string, profileId: string | null, recordTypeId: string | null): Promise<LayoutDefinition | null> => {
  const db = await getDb();
  if (profileId) {
    const assigned = await db
      .select({ layout: pageLayouts.layout, rt: layoutAssignments.recordTypeId })
      .from(layoutAssignments)
      .innerJoin(pageLayouts, eq(pageLayouts.id, layoutAssignments.layoutId))
      .where(and(eq(layoutAssignments.orgId, orgId), eq(layoutAssignments.objectId, objectId), eq(layoutAssignments.profileId, profileId)));
    const match = assigned.find((a) => a.rt === recordTypeId) || assigned.find((a) => !a.rt);
    if (match) return match.layout;
  }
  const [def] = await db
    .select({ layout: pageLayouts.layout })
    .from(pageLayouts)
    .where(and(eq(pageLayouts.orgId, orgId), eq(pageLayouts.objectId, objectId), eq(pageLayouts.isDefault, true)))
    .limit(1);
  return def?.layout ?? null;
});

export async function getListViews(orgId: string, objectId: string, userId: string) {
  const db = await getDb();
  const rows = await db.select().from(listViews).where(and(eq(listViews.orgId, orgId), eq(listViews.objectId, objectId))).orderBy(asc(listViews.createdAt));
  return rows.filter((v) => !v.ownerId || v.ownerId === userId);
}

export async function getRecordTypes(orgId: string, objectId: string) {
  const db = await getDb();
  return db.select().from(recordTypes).where(and(eq(recordTypes.orgId, orgId), eq(recordTypes.objectId, objectId))).orderBy(asc(recordTypes.label));
}
