/** Recently created / updated settings for the Settings home page. Server-only. */
import { and, desc, eq, gt, sql } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { getDb } from '@/lib/db';
import { automations, fields, objects, pageLayouts, recordTypes, validationRules } from '@/lib/db/schema';

export type SettingKind = 'object' | 'field' | 'layout' | 'recordType' | 'validationRule' | 'automation';

export interface RecentSetting {
  kind: SettingKind;
  title: string;
  /** Object it belongs to (null for an object itself). */
  objectLabel: string | null;
  objectIcon: string;
  href: string;
  action: 'Created' | 'Updated';
  at: Date;
}

/** Standard metadata is seeded at sign-up; anything changed this long after that is the admin's own work. */
const SEED_WINDOW_MS = 60_000;
/** Saves within this gap of creation count as "Created", not "Updated". */
const SAME_SAVE_MS = 2_000;

const activity = (createdAt: PgColumn, updatedAt: PgColumn) => sql<Date>`greatest(${createdAt}, ${updatedAt})`;

export async function recentSettings(org: { id: string; createdAt: Date }, limit = 9): Promise<RecentSetting[]> {
  const db = await getDb();
  const cutoff = new Date(org.createdAt.getTime() + SEED_WINDOW_MS);
  const per = limit;
  const base = (id: string) => `/setup/objects/${id}`;

  const [objs, flds, lays, rts, rules, autos] = await Promise.all([
    db
      .select({ title: objects.label, api: objects.apiName, icon: objects.icon, createdAt: objects.createdAt, updatedAt: objects.updatedAt })
      .from(objects)
      .where(and(eq(objects.orgId, org.id), gt(activity(objects.createdAt, objects.updatedAt), cutoff)))
      .orderBy(desc(activity(objects.createdAt, objects.updatedAt)))
      .limit(per),
    db
      .select({ title: fields.label, key: fields.apiName, objLabel: objects.label, api: objects.apiName, icon: objects.icon, createdAt: fields.createdAt, updatedAt: fields.updatedAt })
      .from(fields)
      .innerJoin(objects, eq(objects.id, fields.objectId))
      .where(and(eq(fields.orgId, org.id), gt(activity(fields.createdAt, fields.updatedAt), cutoff)))
      .orderBy(desc(activity(fields.createdAt, fields.updatedAt)))
      .limit(per),
    db
      .select({ title: pageLayouts.name, key: pageLayouts.id, objLabel: objects.label, api: objects.apiName, icon: objects.icon, createdAt: pageLayouts.createdAt, updatedAt: pageLayouts.updatedAt })
      .from(pageLayouts)
      .innerJoin(objects, eq(objects.id, pageLayouts.objectId))
      .where(and(eq(pageLayouts.orgId, org.id), gt(activity(pageLayouts.createdAt, pageLayouts.updatedAt), cutoff)))
      .orderBy(desc(activity(pageLayouts.createdAt, pageLayouts.updatedAt)))
      .limit(per),
    db
      .select({ title: recordTypes.label, key: recordTypes.id, objLabel: objects.label, api: objects.apiName, icon: objects.icon, createdAt: recordTypes.createdAt, updatedAt: recordTypes.updatedAt })
      .from(recordTypes)
      .innerJoin(objects, eq(objects.id, recordTypes.objectId))
      .where(and(eq(recordTypes.orgId, org.id), gt(activity(recordTypes.createdAt, recordTypes.updatedAt), cutoff)))
      .orderBy(desc(activity(recordTypes.createdAt, recordTypes.updatedAt)))
      .limit(per),
    db
      .select({ title: validationRules.name, key: validationRules.id, objLabel: objects.label, api: objects.apiName, icon: objects.icon, createdAt: validationRules.createdAt, updatedAt: validationRules.updatedAt })
      .from(validationRules)
      .innerJoin(objects, eq(objects.id, validationRules.objectId))
      .where(and(eq(validationRules.orgId, org.id), gt(activity(validationRules.createdAt, validationRules.updatedAt), cutoff)))
      .orderBy(desc(activity(validationRules.createdAt, validationRules.updatedAt)))
      .limit(per),
    db
      .select({ title: automations.name, key: automations.id, objLabel: objects.label, api: objects.apiName, icon: objects.icon, createdAt: automations.createdAt, updatedAt: automations.updatedAt })
      .from(automations)
      .innerJoin(objects, eq(objects.id, automations.objectId))
      .where(and(eq(automations.orgId, org.id), gt(activity(automations.createdAt, automations.updatedAt), cutoff)))
      .orderBy(desc(activity(automations.createdAt, automations.updatedAt)))
      .limit(per),
  ]);

  const stamp = (r: { createdAt: Date; updatedAt: Date }) => {
    const updated = r.updatedAt.getTime() - r.createdAt.getTime() > SAME_SAVE_MS;
    return { action: updated ? ('Updated' as const) : ('Created' as const), at: updated ? r.updatedAt : r.createdAt };
  };

  const all: RecentSetting[] = [
    ...objs.map((r) => ({ kind: 'object' as const, title: r.title, objectLabel: null, objectIcon: r.icon, href: base(r.api), ...stamp(r) })),
    ...flds.map((r) => ({ kind: 'field' as const, title: r.title, objectLabel: r.objLabel, objectIcon: r.icon, href: `${base(r.api)}/fields/${r.key}`, ...stamp(r) })),
    ...lays.map((r) => ({ kind: 'layout' as const, title: r.title, objectLabel: r.objLabel, objectIcon: r.icon, href: `${base(r.api)}/layouts/${r.key}`, ...stamp(r) })),
    ...rts.map((r) => ({ kind: 'recordType' as const, title: r.title, objectLabel: r.objLabel, objectIcon: r.icon, href: `${base(r.api)}/record-types/${r.key}`, ...stamp(r) })),
    ...rules.map((r) => ({ kind: 'validationRule' as const, title: r.title, objectLabel: r.objLabel, objectIcon: r.icon, href: `${base(r.api)}/alert-rules/${r.key}`, ...stamp(r) })),
    ...autos.map((r) => ({ kind: 'automation' as const, title: r.title, objectLabel: r.objLabel, objectIcon: r.icon, href: `${base(r.api)}/automations/${r.key}`, ...stamp(r) })),
  ];
  return all.sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, limit);
}
