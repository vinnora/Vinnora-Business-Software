/**
 * What marketing may read or change about people. Filters, merge fields, formulas and journeys run in
 * the background with an administrator's reach, so profile permissions alone don't protect them: every
 * field they touch is checked here. Server-only.
 */
import { compile, evaluate } from '@/lib/formula/engine';
import { fieldAccess, objectAccess } from '@/lib/data/access';
import { describeObject } from '@/lib/metadata/describe';
import { EMPLOYEE_PRIVATE_FIELDS, HR_PRIVATE_OBJECTS } from '@/lib/metadata/app-objects';
import { AUDIENCE_OBJECTS } from '@/lib/metadata/marketing-objects';
import type { CU } from '@/lib/finance/system';

/** HR records: marketing never reads or changes them, whoever asks. */
const CLOSED_OBJECTS = new Set(['Employee', 'Applicant', 'EmployeeContract', ...HR_PRIVATE_OBJECTS]);
/** Fields that stay private on any object they appear on (bank, ID and salary details). */
const PRIVATE_NAMES = new Set([...EMPLOYEE_PRIVATE_FIELDS, 'ifsc', 'currentCtc', 'expectedCtc', 'offeredCtc'].filter((f) => f !== 'pan' && f !== 'dateOfBirth').map((f) => f.toLowerCase()));
const ENCRYPTED_PREFIX = 'enc:v1:';

export const isAudienceObject = (api: string) => (AUDIENCE_OBJECTS as readonly string[]).includes(api);

const privateName = (field: string) => field.startsWith('_') || PRIVATE_NAMES.has(field.toLowerCase());

/** A person's stored values without private fields, secrets and encrypted values. */
export function publicData(object: string, data: Record<string, unknown>): Record<string, unknown> {
  if (CLOSED_OBJECTS.has(object)) return {};
  return Object.fromEntries(Object.entries(data).filter(([k, v]) => !privateName(k) && !(typeof v === 'string' && v.startsWith(ENCRYPTED_PREFIX))));
}

/** The values this user may see, for what their journey step reads. */
export function readableData(cu: CU, object: string, data: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(publicData(object, data)).filter(([k]) => fieldAccess(cu, object, k).read));
}

/**
 * Why a filter may not use this field path (contact's own field, or through links: customer.city), or
 * null when it may. Without a user, only what is closed to everyone is checked.
 */
export async function filterPathProblem(orgId: string, api: string, path: string, cu?: CU | null): Promise<string | null> {
  let object = api;
  const parts = path.split('.');
  for (let i = 0; i < parts.length; i++) {
    const field = parts[i];
    if (CLOSED_OBJECTS.has(object)) return 'Employee and HR records can’t be used in recipient filters';
    if (cu && !objectAccess(cu, object).read) return `You can’t see ${object} records`;
    const f = (await describeObject(orgId, object))?.byApi[field];
    if (!f) return `There is no field “${field}” on ${object}`;
    if (privateName(field) || f.type === 'encrypted') return `“${f.label}” is private and can’t be used in recipient filters`;
    if (cu && !f.isSystem && !fieldAccess(cu, object, field).read) return `You don’t have access to “${f.label}”`;
    if (i < parts.length - 1) {
      if (!['lookup', 'masterdetail'].includes(f.type) || !f.settings.referenceTo) return `“${f.label}” is not a link to another record`;
      object = f.settings.referenceTo;
    }
  }
  return null;
}

/** Why a journey step may not set this field on a kind of record, or null when it may. */
export async function updateProblem(cu: CU, object: string, field: string): Promise<string | null> {
  if (!isAudienceObject(object) || CLOSED_OBJECTS.has(object)) return 'Journeys can’t change these records';
  const f = (await describeObject(cu.org.id, object))?.byApi[field];
  if (!f) return `There is no field “${field}” on ${object}`;
  if (f.isSystem || privateName(field) || ['encrypted', 'formula', 'rollup', 'autonumber'].includes(f.type)) return `“${f.label}” can’t be changed by a journey`;
  if (!objectAccess(cu, object).edit || !fieldAccess(cu, object, field).edit) return `You don’t have permission to change “${f.label}”`;
  return null;
}

/** At save: the field must be one this user may change on at least one kind of person. */
export async function stepFieldProblem(cu: CU, field: string): Promise<string | null> {
  let first: string | null = null;
  for (const object of AUDIENCE_OBJECTS) {
    const why = await updateProblem(cu, object, field);
    if (!why) return null;
    if (!why.startsWith('There is no field')) first ??= why;
  }
  return first ?? (privateName(field) ? 'This field is private and can’t be changed by a journey' : `No contact, enquiry or customer has a field called “${field}”`);
}

const BUILT_IN = new Set(['first_name', 'firstname', 'name', 'email', 'mobile', 'company']);

/** The first {{field}} in these texts that is private or hidden from this user, or null. */
export async function mergeProblem(cu: CU, texts: unknown[]): Promise<string | null> {
  const names = new Set<string>();
  for (const t of texts) if (typeof t === 'string') for (const m of t.matchAll(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_]*)\s*\}\}/g)) names.add(m[1]);
  return hiddenField(cu, names);
}

/** The first field a formula reads that is private or hidden from this user, or null. */
export async function formulaProblem(cu: CU, src: unknown): Promise<string | null> {
  if (typeof src !== 'string' || !src.trim().startsWith('=')) return null;
  const names = new Set<string>();
  try {
    evaluate(compile(src.trim().slice(1)), { get: (n) => (names.add(n), null) });
  } catch {
    // A formula that fails on blanks is checked on the fields it read until then; private values are
    // also taken out of what it can read when it runs.
  }
  return hiddenField(cu, names);
}

async function hiddenField(cu: CU, names: Set<string>): Promise<string | null> {
  for (const n of names) {
    if (BUILT_IN.has(n.toLowerCase())) continue;
    if (privateName(n)) return `{{${n}}} is private and can’t be used in messages or journeys`;
    for (const object of AUDIENCE_OBJECTS) {
      const f = (await describeObject(cu.org.id, object))?.byApi[n];
      if (!f) continue;
      if (f.type === 'encrypted') return `“${f.label}” is private and can’t be used in messages or journeys`;
      if (!f.isSystem && !fieldAccess(cu, object, n).read) return `You don’t have access to “${f.label}” on ${object}`;
    }
  }
  return null;
}
