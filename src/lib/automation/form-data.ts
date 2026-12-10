/**
 * What the automation builder may offer for one object: recipient email fields, mobile fields, fields
 * that can be updated (on the record and on records it links to), merge fields and users. The same
 * lists are used to validate what is saved. Server-only.
 */
import { and, asc, eq } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { describeObject, type FieldDef, type ObjectDef } from '@/lib/metadata/describe';
import { isComputed, isRelationship } from '@/lib/metadata/field-types';
import { DRAFT_INVOICE_SOURCES, type Option } from './catalog';

export interface SimpleField {
  apiName: string;
  label: string;
  type: string;
  /** Dropdown values, for picking a value instead of typing one. */
  values?: string[];
}

export interface UpdateTarget {
  /** "this" or the Link field api name. */
  key: string;
  label: string;
  fields: SimpleField[];
}

export interface AutomationFormData {
  objectApi: string;
  objectLabel: string;
  /** Fields usable in conditions. */
  fields: SimpleField[];
  emailOptions: Option[];
  phoneOptions: Option[];
  /** Fields that can be inserted into messages as {{path}}. */
  mergeFields: Option[];
  targets: UpdateTarget[];
  users: { id: string; name: string }[];
  followUpPriorities: string[];
  hasFollowUp: boolean;
  /** Create Draft Invoice is offered (sales orders, deliveries, timesheets, projects). */
  canDraftInvoice: boolean;
}

const HIDDEN = new Set(['encrypted', 'geolocation', 'richtext']);

const simple = (f: FieldDef): SimpleField => ({
  apiName: f.apiName,
  label: f.label,
  type: f.type === 'formula' || f.type === 'rollup' ? f.settings.returnType || 'text' : f.type,
  ...(f.type === 'picklist' || f.type === 'multipicklist' ? { values: (f.settings.values || []).filter((v) => v.isActive !== false).map((v) => v.value) } : {}),
});

/** Fields an automation may write: plain data fields (no calculated, system, link or secret fields). */
export function updatableFields(obj: ObjectDef): SimpleField[] {
  return obj.fields
    .filter((f) => {
      if (f.apiName === 'name') return obj.nameFieldType !== 'autonumber';
      return !f.isSystem && !isComputed(f.type) && !isRelationship(f.type) && !HIDDEN.has(f.type) && f.type !== 'multipicklist';
    })
    .map(simple);
}

/** Link fields on the object that point at other objects (not users), excluding system links. */
function linkFields(obj: ObjectDef) {
  return obj.fields.filter((f) => isRelationship(f.type) && !f.isSystem && f.settings.referenceTo && f.settings.referenceTo !== 'User');
}

export async function automationFormData(orgId: string, obj: ObjectDef): Promise<AutomationFormData> {
  const db = await getDb();
  const ofType = (o: ObjectDef, type: string) => o.fields.filter((f) => f.type === type);

  const emailOptions: Option[] = ofType(obj, 'email').map((f) => ({ path: f.apiName, label: f.label }));
  const phoneOptions: Option[] = ofType(obj, 'phone').map((f) => ({ path: f.apiName, label: f.label }));
  const targets: UpdateTarget[] = [{ key: 'this', label: `This ${obj.label}`, fields: updatableFields(obj) }];

  for (const link of linkFields(obj)) {
    const target = await describeObject(orgId, link.settings.referenceTo!);
    if (!target) continue;
    for (const f of ofType(target, 'email')) emailOptions.push({ path: `${link.apiName}.${f.apiName}`, label: `${link.label} › ${f.label}` });
    for (const f of ofType(target, 'phone')) phoneOptions.push({ path: `${link.apiName}.${f.apiName}`, label: `${link.label} › ${f.label}` });
    const fields = updatableFields(target);
    if (fields.length) targets.push({ key: link.apiName, label: `Linked ${target.label} (${link.label})`, fields });
  }
  emailOptions.push({ path: 'ownerId.email', label: 'Owner › Email' });
  phoneOptions.push({ path: 'ownerId.phone', label: 'Owner › Mobile' });

  const mergeFields: Option[] = [
    ...obj.fields.filter((f) => !HIDDEN.has(f.type) && f.apiName !== 'createdById' && f.apiName !== 'updatedById').map((f) => ({ path: f.apiName, label: f.label })),
    { path: 'ownerId.email', label: 'Owner Email' },
    { path: 'ownerId.phone', label: 'Owner Mobile' },
  ];

  const people = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(and(eq(users.orgId, orgId), eq(users.isActive, true)))
    .orderBy(asc(users.name));

  const followUp = await describeObject(orgId, 'FollowUp');
  const priorities = followUp?.byApi.priority?.settings.values?.filter((v) => v.isActive !== false).map((v) => v.value) ?? [];

  return {
    objectApi: obj.apiName,
    objectLabel: obj.label,
    fields: obj.fields.filter((f) => !HIDDEN.has(f.type)).map(simple),
    emailOptions,
    phoneOptions,
    mergeFields,
    targets,
    users: people,
    followUpPriorities: priorities.length ? priorities : ['High', 'Normal', 'Low'],
    hasFollowUp: Boolean(followUp),
    canDraftInvoice: DRAFT_INVOICE_SOURCES.includes(obj.apiName),
  };
}
