/** The public web enquiry form: finding the workspace from the form's address, and its fields. Server-only. */
import { and, asc, eq, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { orgs, profiles, users } from '@/lib/db/schema';
import { describeObject, type FieldDef } from '@/lib/metadata/describe';
import { WEB_FORM_EXCLUDED, WEB_FORM_FIELD_TYPES } from './web-form-fields';

export async function formByToken(token: string) {
  if (!/^[A-Za-z0-9_-]{10,40}$/.test(token)) return null;
  const db = await getDb();
  const [org] = await db
    .select({ id: orgs.id, name: orgs.name, settings: orgs.settings })
    .from(orgs)
    .where(sql`${orgs.settings}->'webForm'->>'token' = ${token} and (${orgs.settings}->'webForm'->>'enabled')::boolean`)
    .limit(1);
  if (!org?.settings.webForm) return null;
  return { orgId: org.id, orgName: org.name, form: org.settings.webForm };
}

/** Enquiry fields a visitor may fill in. */
export function formableFields(fields: FieldDef[]) {
  return fields.filter((f) => (f.apiName === 'name' || !f.isSystem) && WEB_FORM_FIELD_TYPES.includes(f.type) && !WEB_FORM_EXCLUDED.includes(f.apiName) && !f.apiName.startsWith('converted'));
}

export async function formFields(orgId: string, apiNames: string[]) {
  const enquiry = await describeObject(orgId, 'Enquiry');
  if (!enquiry) return null;
  const allowed = new Map(formableFields(enquiry.fields).map((f) => [f.apiName, f]));
  return { enquiry, fields: apiNames.map((a) => allowed.get(a)).filter((f): f is FieldDef => Boolean(f)) };
}

/** Web-form enquiries are created as the workspace's first administrator (routing then picks the owner). */
export async function formActingUserId(orgId: string) {
  const db = await getDb();
  const [u] = await db
    .select({ id: users.id })
    .from(users)
    .innerJoin(profiles, eq(profiles.id, users.profileId))
    .where(and(eq(users.orgId, orgId), eq(users.isActive, true), sql`(${profiles.systemPermissions}->>'customizeApplication')::boolean`))
    .orderBy(asc(users.createdAt))
    .limit(1);
  return u?.id ?? null;
}
