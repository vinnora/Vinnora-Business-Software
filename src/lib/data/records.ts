/**
 * Record service: every create / read / update / delete for every object goes through here, so
 * permissions, sharing, field rules, auto numbers, validation rules and calculated fields apply the
 * same way to standard and custom objects. Server-only.
 */
import { and, asc, desc, eq, ilike, inArray, or, sql, type SQL } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb, inTransaction, inTransactionNow } from '@/lib/db';
import { fields as fieldsTable, numberSeries as seriesTable, objects, records, recordTypes, users, validationRules, type FilterCondition } from '@/lib/db/schema';
import { compile, evaluate, FormulaError, type Value } from '@/lib/formula/engine';
import { describeObject, type FieldDef, type ObjectDef } from '@/lib/metadata/describe';
import { isComputed, isRelationship } from '@/lib/metadata/field-types';
import { istDay, stateCodeOf, STATES } from '@/lib/india';
import { withLock } from '@/lib/db/lock';
import { reportError } from '@/lib/ops/report';
import { AccessError, fieldAccess, objectAccess, recordAccess } from './access';
import { matchCondition, resolveToken } from './conditions';
import { decryptValue, maskValue } from './crypto';
import { findDuplicates, type DuplicateMatchResult } from './duplicates';
import { writeHistory } from './history';
import { coerceValue, FieldValueError, formatAutoNumber, isBlank, numberSeries } from './values';
import { afterDelete, afterSave, beforeSave, type SaveChannel } from '@/lib/crm/hooks';
import { isManagedField } from '@/lib/crm/scoring';
import { planLimitReason } from '@/lib/plan-limits';
import { financeOf } from '@/lib/finance/settings';
import { applyCopyRules, applyPersonName, FIRST_NAME, LAST_NAME } from '@/lib/metadata/field-rules';

type CU = NonNullable<CurrentUser>;
type Row = typeof records.$inferSelect;

/** A message shown when saving: pinned at the top of the page (banner) or as a pop-up (toast). */
export interface SaveMessage {
  text: string;
  display: 'banner' | 'toast';
  /** Field highlighted for this message, if any. */
  field?: string;
}

export class RecordError extends Error {
  constructor(
    message: string,
    public status = 400,
    public fieldErrors: Record<string, string> = {},
    /** Alert-rule messages; when empty the form shows `message`. */
    public messages: SaveMessage[] = [],
  ) {
    super(message);
  }
}

/** The save was refused by a rule, a right or a missing value, as opposed to something breaking. */
export const isRefusal = (e: unknown) => e instanceof RecordError || e instanceof AccessError;

/** The record matches existing records under a duplicate rule. */
export class DuplicateError extends RecordError {
  constructor(
    message: string,
    public duplicates: DuplicateMatchResult[],
    /** A blocking rule matched: the record can't be saved even with allowDuplicates. */
    public blocking: boolean,
  ) {
    super(message, 409);
  }
}

/** Someone else changed the same fields after the form was opened. */
export class ConflictError extends RecordError {
  constructor(
    fieldErrors: Record<string, string>,
    /** Their values, as the record form sends them. */
    public theirs: Record<string, string[]>,
    by: string | null,
  ) {
    super(`${by ?? 'Someone'} changed this record while you were editing. Check the highlighted fields, then save again to keep your values.`, 409, fieldErrors);
  }
}

export interface SaveOptions {
  /** What fields being changed were when the person opened the form: a field changed since then is a conflict. */
  was?: Record<string, unknown>;
  /** Save even when a "warn" duplicate rule matches (blocking rules still stop the save). */
  allowDuplicates?: boolean;
  /** Internal (merging): don't check duplicate rules at all. */
  skipDuplicateCheck?: boolean;
  /** Where the save came from (lead routing can be limited to web-form and API enquiries). Default app. */
  channel?: SaveChannel;
  /** Sample data: don't run automations (emails, WhatsApp) or send webhooks. */
  quiet?: boolean;
  /** Records brought over from other software: a number given for an auto-numbered record is kept. Goes with quiet. */
  history?: boolean;
  /**
   * Internal (people rules): whose access the save is checked against, when the caller has already
   * decided this person may make the change (a manager approving their team's time off). Rules,
   * history and "last changed by" still see the real person.
   */
  accessAs?: CU;
}

/** A record as pages see it: flat values (system columns + data), calculated fields and display names. */
export interface RecordView {
  id: string;
  objectApiName: string;
  values: Record<string, unknown>;
  /** Display name for each Link field value: { fieldApiName: "Name" }. */
  refNames: Record<string, string>;
  access: { read: boolean; edit: boolean; delete: boolean };
}

const SYSTEM_COLUMNS = ['name', 'ownerId', 'createdById', 'createdAt', 'updatedById', 'updatedAt', 'recordTypeId'] as const;

export function flatten(r: Row): Record<string, unknown> {
  return {
    ...r.data,
    name: r.name,
    ownerId: r.ownerId,
    createdById: r.createdById,
    createdAt: r.createdAt?.toISOString(),
    updatedById: r.updatedById,
    updatedAt: r.updatedAt?.toISOString(),
    recordTypeId: r.recordTypeId,
  };
}

const comparable = (v: unknown) => JSON.stringify(v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length) ? null : typeof v === 'string' ? v.replace(/\r\n/g, '\n') : v);

/** A value in the form it is compared in: cleaned up like a saved one, and date-times to the minute (as the form shows them). */
function cleaned(f: FieldDef, v: unknown): string {
  let c = v;
  try {
    c = coerceValue(f, v);
  } catch {
    // A dropdown value that was switched off since: compared as it is.
  }
  return comparable(f.type === 'datetime' && typeof c === 'string' ? c.slice(0, 16) : c);
}

/** A stored value as the record form sends it. */
function asFormValue(f: FieldDef, v: unknown): string[] {
  if (f.type === 'checkbox') return v === true || v === 'true' ? ['true'] : [];
  if (f.type === 'multipicklist') return ['', ...(Array.isArray(v) ? v.map(String) : [])];
  if (isBlank(v)) return [''];
  if (f.type === 'datetime') return [new Date(Date.parse(String(v)) + 5.5 * 3600_000).toISOString().slice(0, 16)];
  return [typeof v === 'object' ? JSON.stringify(v) : String(v)];
}

/** Stops the save when a field this person changed was also changed by someone else since they opened the form. */
async function checkConflicts(obj: ObjectDef, before: Record<string, unknown>, next: Record<string, unknown>, was: Record<string, unknown>) {
  const errors: Record<string, string> = {};
  const theirs: Record<string, string[]> = {};
  for (const f of obj.fields) {
    // Encrypted values are shown masked, so what the form opened with can't be compared.
    if (!(f.apiName in was) || f.type === 'encrypted' || isComputed(f.type)) continue;
    const now = before[f.apiName];
    if (cleaned(f, now) === cleaned(f, was[f.apiName]) || cleaned(f, now) === cleaned(f, next[f.apiName])) continue;
    theirs[f.apiName] = asFormValue(f, now);
    const shown = isBlank(now) ? 'cleared' : isRelationship(f.type) || typeof now === 'object' ? 'changed' : `changed to “${theirs[f.apiName].join(', ').replace('T', f.type === 'datetime' ? ' ' : 'T').slice(0, 80) || 'No'}”`;
    errors[f.apiName] = `${f.label} was ${shown} while you were editing`;
  }
  if (!Object.keys(errors).length) return;
  const db = await getDb();
  const [who] = before.updatedById ? await db.select({ name: users.name }).from(users).where(eq(users.id, String(before.updatedById))).limit(1) : [];
  throw new ConflictError(errors, theirs, who?.name ?? null);
}

/* ------------------------------------------------------------------ */
/* Calculated fields                                                   */
/* ------------------------------------------------------------------ */

function orgGlobals(cu: CU): Record<string, Value> {
  const stateName = STATES.find((s) => s.code === cu.org.stateCode)?.name ?? null;
  return {
    '$Org.State': stateName,
    '$Org.StateCode': cu.org.stateCode,
    '$Org.Name': cu.org.name,
    '$Org.GSTIN': cu.org.gstin,
    '$User.Id': cu.user.id,
    '$User.Name': cu.user.name,
    '$User.Email': cu.user.email,
    '$Profile.Name': cu.profile?.name ?? null,
  };
}

/** Value getter that evaluates formula fields on demand (with cycle protection). */
function makeGetter(obj: ObjectDef, values: Record<string, unknown>, globals: Record<string, Value>) {
  const memo = new Map<string, Value>();
  const busy = new Set<string>();
  const get = (name: string): Value | undefined => {
    if (name.startsWith('$')) return globals[name] ?? null;
    const f = obj.byApi[name];
    if (f?.type === 'formula' && f.settings.formula) {
      if (memo.has(name)) return memo.get(name)!;
      if (busy.has(name)) return null;
      busy.add(name);
      let v: Value = null;
      try {
        v = evaluate(compile(f.settings.formula), { get });
        if (typeof v === 'number' && !Number.isFinite(v)) v = null;
        if (typeof v === 'number' && (f.settings.returnType === 'currency' || f.settings.scale !== undefined)) {
          const p = 10 ** (f.settings.scale ?? 2);
          v = Math.round(v * p) / p;
        }
      } catch {
        v = null;
      }
      busy.delete(name);
      memo.set(name, v);
      return v;
    }
    const raw = values[name];
    return raw === undefined ? null : (raw as Value);
  };
  return get;
}

/** Value getter over a record's values, including formula fields and $Org/$User globals. */
export function recordGetter(cu: CU, obj: ObjectDef, values: Record<string, unknown>) {
  return makeGetter(obj, values, orgGlobals(cu));
}

/** Totals (roll-ups) for many parents at once: { parentId: { fieldApiName: value } }. */
async function computeRollups(cu: CU, obj: ObjectDef, parentIds: string[]): Promise<Map<string, Record<string, number | null>>> {
  const out = new Map<string, Record<string, number | null>>();
  const rollups = obj.fields.filter((f) => f.type === 'rollup' && f.settings.rollup);
  if (!rollups.length || !parentIds.length) return out;
  const db = await getDb();
  const globals = orgGlobals(cu);

  const byChild = new Map<string, FieldDef[]>();
  for (const f of rollups) byChild.set(f.settings.rollup!.childObject, [...(byChild.get(f.settings.rollup!.childObject) || []), f]);

  for (const [childApi, fieldsForChild] of byChild) {
    const child = await describeObject(cu.org.id, childApi);
    if (!child) continue;
    const relFields = [...new Set(fieldsForChild.map((f) => f.settings.rollup!.relationshipField))];
    const conds = relFields.map((rf) => inArray(sql`${records.data}->>${rf}`, parentIds));
    const rows = await db
      .select()
      .from(records)
      .where(and(eq(records.orgId, cu.org.id), eq(records.objectId, child.id), eq(records.isDeleted, false), conds.length === 1 ? conds[0] : or(...conds)));

    for (const row of rows) {
      const values = flatten(row);
      const get = makeGetter(child, values, globals);
      for (const f of fieldsForChild) {
        const r = f.settings.rollup!;
        const parentId = String(values[r.relationshipField] ?? '');
        if (!parentId) continue;
        if (r.filters?.length && !r.filters.every((c) => matchCondition(get(c.field), c))) continue;
        const acc = out.get(parentId) || {};
        const cur = acc[f.apiName];
        if (r.operation === 'count') acc[f.apiName] = (cur ?? 0) + 1;
        else {
          const v = Number(r.field ? get(r.field) : 0);
          if (Number.isFinite(v)) {
            if (r.operation === 'sum') acc[f.apiName] = Math.round(((cur ?? 0) + v) * 100) / 100;
            else if (r.operation === 'min') acc[f.apiName] = cur == null ? v : Math.min(cur, v);
            else acc[f.apiName] = cur == null ? v : Math.max(cur, v);
          }
        }
        out.set(parentId, acc);
      }
    }
  }
  // Parents with no children: counts and sums are 0, min/max blank.
  for (const id of parentIds) {
    const acc = out.get(id) || {};
    for (const f of rollups) if (acc[f.apiName] === undefined) acc[f.apiName] = ['count', 'sum'].includes(f.settings.rollup!.operation) ? 0 : null;
    out.set(id, acc);
  }
  return out;
}

/**
 * A record's values with its totals (roll-ups) and formulas worked out, for server-side use such as
 * automation merge fields. No field-level security or masking: callers decide what to expose.
 */
export async function calculatedValues(cu: CU, obj: ObjectDef, id: string, values: Record<string, unknown>): Promise<Record<string, unknown>> {
  const hasRollups = obj.fields.some((f) => f.type === 'rollup');
  const out = { ...values, ...(hasRollups ? (await computeRollups(cu, obj, [id])).get(id) || {} : {}) };
  const get = makeGetter(obj, out, orgGlobals(cu));
  for (const f of obj.fields) if (f.type === 'formula') out[f.apiName] = get(f.apiName);
  return out;
}

/** Display names of referenced records (Links, owner, audit users), batched. */
async function resolveNames(cu: CU, obj: ObjectDef, list: Record<string, unknown>[]): Promise<Record<string, string>> {
  const db = await getDb();
  const ids = new Set<string>();
  const userIds = new Set<string>();
  for (const f of obj.fields) {
    if (!isRelationship(f.type)) continue;
    for (const v of list) {
      const id = v[f.apiName];
      if (typeof id !== 'string' || !id) continue;
      (f.settings.referenceTo === 'User' ? userIds : ids).add(id);
    }
  }
  const names: Record<string, string> = {};
  if (ids.size) {
    const rows = await db
      .select({ id: records.id, name: records.name })
      .from(records)
      .where(and(eq(records.orgId, cu.org.id), inArray(records.id, [...ids])));
    for (const r of rows) names[r.id] = r.name;
  }
  if (userIds.size) {
    const rows = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, cu.org.id), inArray(users.id, [...userIds])));
    for (const r of rows) names[r.id] = r.name;
  }
  return names;
}

/** Shape stored rows for the user: calculated fields, hidden fields removed, encrypted masked. */
async function shape(cu: CU, obj: ObjectDef, rows: Row[]): Promise<RecordView[]> {
  const globals = orgGlobals(cu);
  const rollups = await computeRollups(
    cu,
    obj,
    rows.map((r) => r.id),
  );
  const flat = rows.map((r) => ({ ...flatten(r), ...(rollups.get(r.id) || {}) }));
  const names = await resolveNames(cu, obj, flat);

  return rows.map((row, i) => {
    const values = flat[i];
    const get = makeGetter(obj, values, globals);
    const out: Record<string, unknown> = {};
    const refNames: Record<string, string> = {};
    for (const f of obj.fields) {
      if (!f.isSystem && !fieldAccess(cu, obj.apiName, f.apiName).read) continue;
      let v: unknown = f.type === 'formula' ? get(f.apiName) : values[f.apiName];
      if (f.type === 'encrypted') {
        const plain = decryptValue(v);
        v = cu.profile?.systemPermissions?.viewEncryptedData ? plain : maskValue(plain, f.settings.maskChar);
      }
      out[f.apiName] = v ?? null;
      if (isRelationship(f.type) && typeof v === 'string' && names[v]) refNames[f.apiName] = names[v];
    }
    return { id: row.id, objectApiName: obj.apiName, values: out, refNames, access: recordAccess(cu, obj, row) };
  });
}

/* ------------------------------------------------------------------ */
/* Read                                                                */
/* ------------------------------------------------------------------ */

async function requireObject(cu: CU, apiName: string) {
  const obj = await describeObject(cu.org.id, apiName);
  if (!obj) throw new RecordError('This object does not exist', 404);
  return obj;
}

/**
 * Sharing filter for Private objects: the user's own records, those of the roles below theirs, those
 * opened to them by sharing rules and those shared with them by hand (see src/lib/auth/sharing.ts).
 */
export function visibilityFilter(cu: CU, obj: ObjectDef): SQL | undefined {
  const a = objectAccess(cu, obj.apiName);
  if (a.viewAll || obj.defaultSharing !== 'private') return undefined;
  const s = cu.sharing;
  const owners = [cu.user.id, ...(s?.below ?? []), ...(s?.ruleOwners[obj.apiName]?.keys() ?? [])];
  const shared = [...(s?.manual.keys() ?? [])];
  const byOwner = owners.length === 1 ? eq(records.ownerId, cu.user.id) : inArray(records.ownerId, owners);
  return shared.length ? or(byOwner, inArray(records.id, shared)) : byOwner;
}

function conditionSql(obj: ObjectDef, c: FilterCondition, cu: CU): SQL | undefined {
  const f = obj.byApi[c.field];
  if (!f || f.type === 'formula' || f.type === 'rollup' || f.type === 'encrypted') return undefined;
  const col = (SYSTEM_COLUMNS as readonly string[]).includes(c.field)
    ? sql`${sql.raw(`"records"."${c.field.replace(/[A-Z]/g, (m) => `_${m.toLowerCase()}`)}"`)}::text`
    : sql`${records.data}->>${c.field}`;
  const raw = c.value === '$User.Id' ? cu.user.id : resolveToken(c.value);
  const numeric = ['number', 'currency', 'percent'].includes(f.type);
  const lhs = numeric ? sql`(${col})::numeric` : col;
  const rhs = numeric ? sql`${Number(raw)}::numeric` : sql`${raw}`;
  switch (c.operator) {
    case 'equals':
      return f.type === 'checkbox' ? sql`coalesce(${col}, 'false') = ${raw === 'true' ? 'true' : 'false'}` : sql`${lhs} = ${rhs}`;
    case 'notEquals':
      return sql`(${col} is null or ${lhs} <> ${rhs})`;
    case 'contains':
      return sql`${col} ilike ${`%${raw}%`}`;
    case 'notContains':
      return sql`(${col} is null or ${col} not ilike ${`%${raw}%`})`;
    case 'startsWith':
      return sql`${col} ilike ${`${raw}%`}`;
    case 'lessThan':
      return sql`${lhs} < ${rhs}`;
    case 'greaterThan':
      return sql`${lhs} > ${rhs}`;
    case 'lessOrEqual':
      return sql`${lhs} <= ${rhs}`;
    case 'greaterOrEqual':
      return sql`${lhs} >= ${rhs}`;
    case 'isBlank':
      return sql`(${col} is null or ${col} = '')`;
    case 'isNotBlank':
      return sql`(${col} is not null and ${col} <> '')`;
    case 'in': {
      const list = String(raw)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return list.length ? inArray(col, list) : undefined;
    }
  }
}

export interface ListOptions {
  scope?: 'all' | 'mine' | 'recent';
  filters?: FilterCondition[];
  search?: string;
  sortField?: string;
  sortDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
  /** Only children of this parent (related lists). */
  parentField?: string;
  parentId?: string;
}

/** May this person filter and sort on a field? Doing so on one they can't see would give its values away. */
export function canQueryField(cu: CU, obj: ObjectDef, field: string): boolean {
  const f = obj.byApi[field];
  return !f || f.isSystem || fieldAccess(cu, obj.apiName, field).read;
}

export async function listRecords(cu: CU, apiName: string, o: ListOptions = {}) {
  const obj = await requireObject(cu, apiName);
  if (!objectAccess(cu, apiName).read) throw new RecordError(`You don't have access to ${obj.pluralLabel}`, 403);
  for (const field of [...(o.filters ?? []).map((f) => f.field), o.sortField, o.parentField]) {
    if (field && !canQueryField(cu, obj, field)) throw new RecordError(`You don't have access to the field ${field}`, 403);
  }
  const db = await getDb();
  const where: (SQL | undefined)[] = [eq(records.orgId, cu.org.id), eq(records.objectId, obj.id), eq(records.isDeleted, false), visibilityFilter(cu, obj)];
  if (o.scope === 'mine') where.push(eq(records.ownerId, cu.user.id));
  for (const c of o.filters || []) where.push(conditionSql(obj, c, cu));
  if (o.search?.trim()) where.push(ilike(records.name, `%${o.search.trim()}%`));
  if (o.parentField && o.parentId) where.push(sql`${records.data}->>${o.parentField} = ${o.parentId}`);

  const pageSize = Math.min(Math.max(o.pageSize || 25, 1), 200);
  const page = Math.max(o.page || 1, 1);
  // Only real fields: anything else stored with the record is not for sorting on.
  const sortField = o.scope === 'recent' || !o.sortField || !obj.byApi[o.sortField] ? 'updatedAt' : o.sortField;
  const dir = o.sortDir === 'asc' ? asc : desc;
  const sortCol =
    sortField === 'name' ? records.name : sortField === 'createdAt' ? records.createdAt : sortField === 'updatedAt' ? records.updatedAt : sql`${records.data}->>${sortField}`;
  const sortF = obj.byApi[sortField];
  const order = sortF && ['number', 'currency', 'percent'].includes(sortF.type) ? dir(sql`(${records.data}->>${sortField})::numeric`) : dir(sortCol);

  const cond = and(...where.filter(Boolean));
  const [rows, [{ count }]] = await Promise.all([
    db
      .select()
      .from(records)
      .where(cond)
      .orderBy(order, desc(records.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize),
    db.select({ count: sql<number>`count(*)::int` }).from(records).where(cond),
  ]);
  return { object: obj, records: await shape(cu, obj, rows), total: Number(count), page, pageSize };
}

/**
 * Every record matching the options (for exports, reports and boards), up to `max`. Returns
 * `truncated` when more records matched than were returned.
 */
export async function listAllRecords(cu: CU, apiName: string, o: Omit<ListOptions, 'page' | 'pageSize'> = {}, max = 20000) {
  const obj = await requireObject(cu, apiName);
  if (!objectAccess(cu, apiName).read) throw new RecordError(`You don't have access to ${obj.pluralLabel}`, 403);
  const out: RecordView[] = [];
  let total = 0;
  for (let page = 1; out.length < max; page++) {
    const r = await listRecords(cu, apiName, { ...o, page, pageSize: 200 });
    total = r.total;
    out.push(...r.records);
    if (r.records.length < 200) break;
  }
  return { object: obj, records: out.slice(0, max), total, truncated: total > max };
}

export async function getRecord(cu: CU, apiName: string, id: string) {
  const obj = await requireObject(cu, apiName);
  const db = await getDb();
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new RecordError('Record not found', 404);
  const [row] = await db
    .select()
    .from(records)
    .where(and(eq(records.id, id), eq(records.orgId, cu.org.id), eq(records.objectId, obj.id), eq(records.isDeleted, false)))
    .limit(1);
  if (!row || !recordAccess(cu, obj, row).read) throw new RecordError('Record not found, or you do not have access to it', 404);
  const [view] = await shape(cu, obj, [row]);
  return { object: obj, record: view, row };
}

/** Search records of an object by name (Link field pickers). */
export async function searchRecords(cu: CU, apiName: string, q: string, limit = 10) {
  if (apiName === 'User') {
    const db = await getDb();
    const rows = await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.orgId, cu.org.id), eq(users.isActive, true), q ? ilike(users.name, `%${q}%`) : undefined))
      .orderBy(asc(users.name))
      .limit(limit);
    return rows.map((r) => ({ id: r.id, name: r.name, sub: r.email }));
  }
  const { records: list } = await listRecords(cu, apiName, { search: q, pageSize: limit, sortField: 'name', sortDir: 'asc' });
  return list.map((r) => ({ id: r.id, name: String(r.values.name ?? '') }));
}

/* ------------------------------------------------------------------ */
/* Write                                                               */
/* ------------------------------------------------------------------ */

/** Documents numbered on confirmation rather than on creation (see FinanceSettings.numberOnConfirm). */
const DEFERRED_NUMBERING = ['Invoice', 'CreditNote'];
/** Fields a line copies from its product; their defaults wait until the rules have run. */
const PRODUCT_SUPPLIED = ['gstRate', 'hsnCode', 'unit'] as const;

async function nextAutoNumber(objectId: string, field: FieldDef | null): Promise<number> {
  const db = await getDb();
  if (!field) {
    const [r] = await db
      .update(objects)
      .set({ autoNumberNext: sql`${objects.autoNumberNext} + 1` })
      .where(eq(objects.id, objectId))
      .returning({ n: objects.autoNumberNext });
    return r.n - 1;
  }
  // Custom auto-number fields keep their counter in the field settings.
  const fields = fieldsTable;
  const [r] = await db
    .update(fields)
    .set({ settings: sql`jsonb_set(${fields.settings}, '{nextNumber}', to_jsonb(coalesce((${fields.settings}->>'nextNumber')::int, coalesce((${fields.settings}->>'startingNumber')::int, 1)) + 1))` })
    .where(eq(fields.id, field.id!))
    .returning({ s: fields.settings });
  return Number((r.s as { nextNumber?: number }).nextNumber) - 1;
}

/** The date that decides a document's financial year; other records are numbered by the day they are made. */
const NUMBER_DATE: Record<string, string> = { Invoice: 'invoiceDate', CreditNote: 'noteDate' };

/** The next record name. A format with the financial year in it has its own run of numbers each year. */
async function nextName(obj: ObjectDef, values: Record<string, unknown>): Promise<string> {
  const format = obj.autoNumberFormat || '{0000}';
  const date = String(values[NUMBER_DATE[obj.apiName]] ?? '').slice(0, 10);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : istDay();
  const series = numberSeries(format, day);
  return formatAutoNumber(format, series ? await nextInSeries(obj.id, series) : await nextAutoNumber(obj.id, null), new Date(), day);
}

/** Finds the running number in a name made with this format. */
function numberIn(format: string): RegExp {
  const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const [before, after = ''] = format.split(/\{0+\}/).map((s) => escape(s.replace(/\{(YYYY|YY|MM)\}/g, '#$1#')).replace(/#YYYY#/g, '\\d{4}').replace(/#(YY|MM)#/g, '\\d{2}'));
  return new RegExp(`^${before}(\\d+)${after}$`);
}

/** A number from other software, kept as it is: never one already used, and ours carry on after it. */
async function keptNumber(obj: ObjectDef, name: string, values: Record<string, unknown>): Promise<string> {
  const db = await getDb();
  return withLock(`number:${obj.id}`, async () => {
    const [dup] = await db.select({ id: records.id }).from(records).where(and(eq(records.objectId, obj.id), eq(records.isDeleted, false), sql`lower(${records.name}) = lower(${name})`)).limit(1);
    if (dup) throw new RecordError('Please fix the highlighted fields', 400, { name: `${obj.nameFieldLabel || 'Number'} "${name}" is already used` });
    const format = obj.autoNumberFormat || '{0000}';
    const date = String(values[NUMBER_DATE[obj.apiName]] ?? '').slice(0, 10);
    const series = numberSeries(format, /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : istDay());
    const n = Number(numberIn(series ?? format).exec(name)?.[1] ?? 0);
    if (n > 0 && n < 1e9) {
      // A year with no numbers yet starts after the highest one it finds.
      if (series) await db.update(seriesTable).set({ next: sql`greatest(${seriesTable.next}, ${n + 1})` }).where(and(eq(seriesTable.objectId, obj.id), eq(seriesTable.series, series)));
      else await db.update(objects).set({ autoNumberNext: sql`greatest(${objects.autoNumberNext}, ${n + 1})` }).where(eq(objects.id, obj.id));
    }
    return name;
  });
}

/** Taken inside the save's own transaction: a save that fails gives its number back, so there are no gaps. */
async function nextInSeries(objectId: string, series: string): Promise<number> {
  const db = await getDb();
  const take = async () => {
    const [r] = await db
      .update(seriesTable)
      .set({ next: sql`${seriesTable.next} + 1` })
      .where(and(eq(seriesTable.objectId, objectId), eq(seriesTable.series, series)))
      .returning({ next: seriesTable.next });
    return r ? r.next - 1 : null;
  };
  return (
    (await take()) ??
    withLock(`series:${objectId}:${series}`, async () => {
      const made = await take();
      if (made !== null) return made;
      // First of the series: after any number already used in it, deleted documents included.
      const used = numberIn(series);
      const start = series.split('{')[0];
      const names = await db.select({ name: records.name }).from(records).where(and(eq(records.objectId, objectId), sql`starts_with(${records.name}, ${start})`));
      const highest = names.reduce((m, r) => Math.max(m, Number(used.exec(r.name ?? '')?.[1] ?? 0)), 0);
      await db.insert(seriesTable).values({ objectId, series, next: highest + 2 });
      return highest + 1;
    })
  );
}

/** Active alert rules of one type whose condition is TRUE for these values. */
async function matchingAlertRules(cu: CU, obj: ObjectDef, type: 'error' | 'success', values: Record<string, unknown>, prior: Record<string, unknown> | null) {
  const db = await getDb();
  const rules = await db
    .select()
    .from(validationRules)
    .where(and(eq(validationRules.objectId, obj.id), eq(validationRules.isActive, true), eq(validationRules.messageType, type)));
  if (!rules.length) return [];
  const get = makeGetter(obj, values, orgGlobals(cu));
  return rules.filter((r) => {
    try {
      return Boolean(evaluate(compile(r.formula), { get, prior: prior ? (n) => (prior[n] as Value) ?? null : undefined, isNew: !prior }));
    } catch (e) {
      if (e instanceof FormulaError) return false; // a broken rule never blocks saves; Settings shows the error
      throw e;
    }
  });
}

/** Error alert rules: every message shows at the top of the page and its field is highlighted in red. */
async function runValidationRules(cu: CU, obj: ObjectDef, values: Record<string, unknown>, prior: Record<string, unknown> | null) {
  const failed = await matchingAlertRules(cu, obj, 'error', values, prior);
  if (!failed.length) return;
  const fieldErrors: Record<string, string> = {};
  const messages: SaveMessage[] = failed.map((r) => {
    const field = r.errorField && obj.byApi[r.errorField] ? r.errorField : undefined;
    if (field) fieldErrors[field] ||= r.errorMessage;
    return { text: r.errorMessage, display: r.display === 'toast' ? 'toast' : 'banner', ...(field ? { field } : {}) };
  });
  throw new RecordError(failed[0].errorMessage, 400, fieldErrors, messages);
}

/**
 * Create or update. `input` holds field api names → submitted values; fields the user can't edit
 * and computed fields are ignored.
 */
export function saveRecord(cu: CU, apiName: string, id: string | null, input: Record<string, unknown>, opts: SaveOptions = {}): Promise<{ id: string; notices: string[] }> {
  return allOrNothing(() => saveLocked(cu, apiName, id, input, opts));
}

/**
 * The record, its history, and everything that follows from it in stock, the books and other records:
 * all saved, or nothing. Messages wait in the outbox until then.
 */
export async function allOrNothing<T>(fn: () => Promise<T>): Promise<T> {
  const outermost = !inTransactionNow();
  try {
    return await inTransaction(fn);
  } catch (e) {
    if (!outermost || e instanceof RecordError || e instanceof AccessError) throw e;
    reportError('records', e, 'nothing was saved');
    throw new RecordError('Something went wrong, so nothing was saved. Please try again.', 500);
  }
}

async function saveLocked(cu: CU, apiName: string, id: string | null, input: Record<string, unknown>, opts: SaveOptions): Promise<{ id: string; notices: string[] }> {
  // One save of an invoice or note at a time, from reading its status to giving it its number.
  if (id && DEFERRED_NUMBERING.includes(apiName)) return withLock(`save:${id}`, () => saveNow(cu, apiName, id, input, opts));
  if (apiName !== 'StockMove') return saveNow(cu, apiName, id, input, opts);
  // One movement of a product at a time, from the check that there is enough to the new balance.
  const { rawRecord } = await import('@/lib/finance/system');
  const { withStock } = await import('@/lib/inventory/stock');
  const was = id ? await rawRecord(cu.org.id, 'StockMove', id) : null;
  return withStock(cu.org.id, [was?.data.product, input.product], () => saveNow(cu, apiName, id, input, opts));
}

async function saveNow(cu: CU, apiName: string, id: string | null, input: Record<string, unknown>, opts: SaveOptions): Promise<{ id: string; notices: string[] }> {
  const obj = await requireObject(cu, apiName);
  const db = await getDb();
  const gate = opts.accessAs && opts.accessAs.org.id === cu.org.id ? opts.accessAs : cu;
  const oa = objectAccess(gate, apiName);
  let existing: Row | null = null;
  if (id) {
    const found = await getRecord(gate, apiName, id);
    existing = found.row;
    if (!found.record.access.edit) throw new RecordError(`You can't edit this ${obj.label.toLowerCase()}`, 403);
  } else if (!oa.create) {
    throw new RecordError(`You can't create ${obj.pluralLabel.toLowerCase()}`, 403);
  } else if (!opts.quiet || opts.history) {
    // Sample data (quiet) is exempt; it doesn't count against the plan either.
    const overLimit = await planLimitReason(cu, apiName);
    if (overLimit) throw new RecordError(overLimit, 402);
  }

  const before = existing ? flatten(existing) : null;
  const next: Record<string, unknown> = before ? { ...before } : {};
  const fieldErrors: Record<string, string> = {};

  for (const f of obj.fields) {
    if (!(f.apiName in input)) continue;
    if (isComputed(f.type) || (f.isSystem && f.apiName !== 'name' && f.apiName !== 'ownerId')) continue;
    if (!fieldAccess(gate, apiName, f.apiName).edit || isManagedField(apiName, f.apiName)) continue;
    // A dropdown value that has since been switched off stays valid on records that already have it.
    if (f.type === 'picklist' && before && !isBlank(before[f.apiName]) && String(input[f.apiName] ?? '') === String(before[f.apiName])) continue;
    try {
      const v = coerceValue(f, input[f.apiName]);
      // Keep the stored secret when an encrypted field is submitted unchanged (masked) or blank.
      if (f.type === 'encrypted' && (v === undefined || String(input[f.apiName]).includes('•'))) continue;
      next[f.apiName] = v;
    } catch (e) {
      if (e instanceof FieldValueError) fieldErrors[f.apiName] = e.message;
      else throw e;
    }
  }
  if (before && opts.was) await checkConflicts(obj, before, next, opts.was);

  // A person's name is First Name + Last Name. A single name (imports, web forms, the API) is split.
  const has = (api: string) => Boolean(obj.byApi[api]);
  if (obj.person) applyPersonName(next, 'name' in input && !(FIRST_NAME in input) && !(LAST_NAME in input));

  // Defaults on create. On a line with a product, the fields the product supplies (GST rate, HSN,
  // unit) are defaulted only after the rules have had the chance to copy them from the product.
  const fromProduct: readonly string[] = !existing && obj.byApi.product && !isBlank(next.product) ? PRODUCT_SUPPLIED : [];
  const applyDefaults = (only?: readonly string[]) => {
    for (const f of obj.fields) {
      if (f.isSystem || isComputed(f.type) || !isBlank(next[f.apiName])) continue;
      if (only ? !only.includes(f.apiName) : fromProduct.includes(f.apiName)) continue;
      const def = f.settings.defaultValue ?? f.settings.values?.find((v) => v.isDefault)?.value;
      if (def !== undefined && def !== null && def !== '') next[f.apiName] = f.type === 'multipicklist' ? [def] : def;
      else if (f.type === 'checkbox') next[f.apiName] = false;
    }
  };
  if (!existing) {
    applyDefaults();
    if (isBlank(next.ownerId)) next.ownerId = cu.user.id;
  }
  // Ticked copy boxes (Mobile is on WhatsApp, Shipping same as Billing) copy their fields, before the
  // rules see the record and again after, in case a rule changed a source field.
  applyCopyRules(next, has);
  await beforeSave(cu, obj, existing?.id ?? null, next, !existing, opts.channel ?? 'app', fieldErrors, before);
  if (fromProduct.length) applyDefaults(fromProduct);
  applyCopyRules(next, has);
  if (obj.person) applyPersonName(next, false);

  // Record type: chosen on create; it narrows dropdown values.
  let recordTypeId: string | null = existing?.recordTypeId ?? null;
  if (!existing && typeof input.recordTypeId === 'string' && input.recordTypeId) {
    const [rt] = await db
      .select({ id: recordTypes.id })
      .from(recordTypes)
      .where(and(eq(recordTypes.id, input.recordTypeId), eq(recordTypes.objectId, obj.id), eq(recordTypes.isActive, true)))
      .limit(1);
    if (!rt) throw new RecordError('Choose a valid record type');
    recordTypeId = rt.id;
  }
  let rtValues: Record<string, string[]> = {};
  if (recordTypeId) {
    const [rt] = await db.select({ pv: recordTypes.picklistValues }).from(recordTypes).where(eq(recordTypes.id, recordTypeId)).limit(1);
    rtValues = rt?.pv || {};
    for (const [api, allowed] of Object.entries(rt?.pv || {})) {
      const v = next[api];
      if (isBlank(v) || (before && JSON.stringify(before[api]) === JSON.stringify(v))) continue;
      const bad = (Array.isArray(v) ? v : [v]).map(String).filter((x) => !allowed.includes(x));
      if (bad.length && obj.byApi[api]) fieldErrors[api] ||= `${obj.byApi[api].label}: "${bad.join(', ')}" is not available for this record type`;
    }
  }

  // A required dropdown left blank on a new record takes its first value (within the record type
  // and the controlling dropdown's value). Controlling dropdowns are filled before dependent ones.
  if (!existing) {
    const picks = obj.fields.filter((f) => f.type === 'picklist' && f.required && !f.isSystem);
    for (const dependent of [false, true]) {
      for (const f of picks) {
        if (Boolean(f.settings.controllingField) !== dependent || !isBlank(next[f.apiName]) || !fieldAccess(gate, apiName, f.apiName).edit) continue;
        let opts = (f.settings.values || []).filter((v) => v.isActive !== false).map((v) => v.value);
        if (rtValues[f.apiName]) opts = opts.filter((v) => rtValues[f.apiName].includes(v));
        const ctl = f.settings.controllingField;
        const allowed = ctl && f.settings.dependencies ? f.settings.dependencies[String(next[ctl] ?? '')] : undefined;
        if (allowed) opts = opts.filter((v) => allowed.includes(v));
        if (opts[0]) next[f.apiName] = opts[0];
      }
    }
  }

  // Required, unique and Link targets.
  for (const f of obj.fields) {
    if (isComputed(f.type) || (f.isSystem && f.apiName !== 'name')) continue;
    const v = next[f.apiName];
    if (f.required && isBlank(v) && !(f.apiName === 'name' && obj.nameFieldType === 'autonumber')) {
      fieldErrors[f.apiName] ||= `${f.label} is required`;
    }
  }
  for (const f of obj.fields.filter((x) => isRelationship(x.type) && !isBlank(next[x.apiName]))) {
    const target = f.settings.referenceTo!;
    const refId = String(next[f.apiName]);
    if (before && before[f.apiName] === refId) continue;
    if (target === 'User') {
      const [u] = await db.select({ id: users.id }).from(users).where(and(eq(users.id, refId), eq(users.orgId, cu.org.id))).limit(1);
      if (!u) fieldErrors[f.apiName] = `${f.label}: user not found`;
      continue;
    }
    const tObj = await describeObject(cu.org.id, target);
    const [ref] = tObj
      ? await db.select({ id: records.id }).from(records).where(and(eq(records.id, refId), eq(records.orgId, cu.org.id), eq(records.objectId, tObj.id), eq(records.isDeleted, false))).limit(1)
      : [];
    if (!ref) fieldErrors[f.apiName] = `${f.label}: the chosen ${tObj?.label.toLowerCase() ?? 'record'} was not found`;
  }
  for (const f of obj.fields.filter((x) => x.unique && !isBlank(next[x.apiName]))) {
    const v = String(next[f.apiName]);
    if (before && String(before[f.apiName] ?? '') === v) continue;
    const dup = await db
      .select({ id: records.id })
      .from(records)
      .where(and(eq(records.objectId, obj.id), eq(records.isDeleted, false), sql`lower(${records.data}->>${f.apiName}) = lower(${v})`, id ? sql`${records.id} <> ${id}` : undefined))
      .limit(1);
    if (dup.length) fieldErrors[f.apiName] = `${f.label} "${v}" is already used on another record`;
  }
  // GSTIN state must match the chosen state, where both exist on the record.
  if (typeof next.gstin === 'string' && next.gstin && !fieldErrors.gstin) {
    const st = next.billingState ?? next.state ?? next.addressState;
    const code = typeof st === 'string' ? stateCodeOf(st) : null;
    if (code && code !== next.gstin.slice(0, 2)) fieldErrors.gstin = `GSTIN starts with ${next.gstin.slice(0, 2)}, which doesn't match ${st}`;
  }
  if (Object.keys(fieldErrors).length) throw new RecordError('Please fix the highlighted fields', 400, fieldErrors);

  await runValidationRules(cu, obj, next, before);

  // Duplicate rules: blocking matches always stop the save; warnings stop it unless allowed.
  const dups = opts.skipDuplicateCheck ? { matches: [], rules: [], blocking: false } : await findDuplicates(cu, obj, next, before, existing?.id ?? null);
  if (dups.matches.length && (dups.blocking || !opts.allowDuplicates)) {
    const names = dups.matches.slice(0, 3).map((d) => `"${d.name || '(no name)'}"`).join(', ');
    const msg = dups.blocking
      ? `This ${obj.label.toLowerCase()} looks like a duplicate of ${names} and can't be saved (${dups.rules.join(', ')}).`
      : `This ${obj.label.toLowerCase()} looks like a duplicate of ${names} (${dups.rules.join(', ')}).`;
    throw new DuplicateError(msg, dups.matches, dups.blocking);
  }

  // Name: auto number on create, otherwise the submitted name.
  let name = String(next.name ?? '');
  // Invoices and credit notes take their number when confirmed (when the setting is on), so drafts that
  // are thrown away leave no gaps in the legal sequence. Drafts carry a temporary "Draft-" name.
  const confirmNumbered = obj.nameFieldType === 'autonumber' && DEFERRED_NUMBERING.includes(obj.apiName) && financeOf(cu.org.settings).numberOnConfirm;
  const isDraftNow = next.status === 'Draft' || next.status === 'Cancelled';
  const own = opts.history ? String(input.name ?? '').trim().slice(0, 80) : '';
  if (!existing && obj.nameFieldType === 'autonumber') {
    name = own ? await keptNumber(obj, own, next) : confirmNumbered && isDraftNow
      ? `Draft-${Date.now().toString(36).slice(-5).toUpperCase()}${Math.random().toString(36).slice(2, 4).toUpperCase()}`
      : await nextName(obj, next);
  } else if (existing && confirmNumbered && existing.name.startsWith('Draft-') && !isDraftNow) {
    name = await nextName(obj, next);
  } else if (existing && obj.nameFieldType === 'autonumber') {
    name = existing.name;
  }
  if (!existing) {
    for (const f of obj.fields.filter((x) => x.type === 'autonumber' && !x.isSystem)) {
      next[f.apiName] = formatAutoNumber(f.settings.displayFormat || '{0000}', await nextAutoNumber(obj.id, f));
    }
  }

  const data: Record<string, unknown> = {};
  for (const f of obj.fields) {
    if (f.isSystem || f.type === 'formula' || f.type === 'rollup') continue;
    if (next[f.apiName] !== undefined && next[f.apiName] !== null) data[f.apiName] = next[f.apiName];
  }

  const ownerId = typeof next.ownerId === 'string' ? next.ownerId : cu.user.id;
  let savedId: string;
  // The record as it was just before this save: history and automations compare with it.
  let prior = before;
  const saved: Record<string, unknown> = { ...next, ...data, name, ownerId, recordTypeId };
  if (existing) {
    const old = existing;
    const fresh = await db.transaction(async (tx) => {
      // Locked and read again: another save may have finished since this one read the record. Only what
      // this save changed is written, so the other one's changes stay, and so do values kept beside the
      // fields (connection tokens, kiosk PINs, signatures).
      const [row] = await tx.select().from(records).where(and(eq(records.id, old.id), eq(records.isDeleted, false))).for('update').limit(1);
      if (!row) throw new RecordError('This record was deleted while you were editing it', 404);
      const merged = { ...row.data };
      for (const f of obj.fields) {
        if (f.isSystem || f.type === 'formula' || f.type === 'rollup') continue;
        const k = f.apiName;
        if (JSON.stringify(data[k] ?? null) === JSON.stringify(old.data[k] ?? null)) continue;
        if (data[k] === undefined) delete merged[k];
        else merged[k] = data[k];
      }
      const set = { name: name === old.name ? row.name : name, ownerId: ownerId === old.ownerId ? row.ownerId : ownerId, data: merged };
      await tx.update(records).set({ ...set, updatedById: cu.user.id, updatedAt: new Date() }).where(eq(records.id, old.id));
      for (const f of obj.fields) if (!f.isSystem && f.type !== 'formula' && f.type !== 'rollup') saved[f.apiName] = merged[f.apiName];
      saved.name = set.name;
      saved.ownerId = set.ownerId;
      return row;
    });
    prior = flatten(fresh);
    savedId = existing.id;
  } else {
    const [created] = await db
      .insert(records)
      .values({ orgId: cu.org.id, objectId: obj.id, name, data, ownerId, recordTypeId, createdById: cu.user.id, updatedById: cu.user.id })
      .returning({ id: records.id });
    savedId = created.id;
  }
  if (obj.trackHistory) await writeHistory(cu, obj, savedId, prior, saved);
  // Loaded lazily: the automation engine imports this module, and a static import back would be a
  // cycle that the production bundle resolves in the wrong order.
  const { runAutomations } = await import('@/lib/automation/engine');
  if (!opts.quiet) await runAutomations(cu, obj, savedId, saved, prior);
  await afterSave(cu, obj, savedId, saved, !existing, opts.quiet, prior);
  // Success alert rules: ids of the messages to show on the next page.
  const notices = (await matchingAlertRules(cu, obj, 'success', saved, prior)).map((r) => r.id);
  return { id: savedId, notices };
}

interface Doomed {
  obj: ObjectDef;
  id: string;
  name: string;
  values: Record<string, unknown>;
}

/** The records on Parent Links below one, all the way down. */
async function childrenOf(cu: CU, apiName: string, id: string): Promise<Doomed[]> {
  const db = await getDb();
  const all = await db
    .select({ object: objects.apiName, field: fieldsTable.apiName, settings: fieldsTable.settings })
    .from(fieldsTable)
    .innerJoin(objects, eq(objects.id, fieldsTable.objectId))
    .where(and(eq(fieldsTable.orgId, cu.org.id), eq(fieldsTable.type, 'masterdetail')));
  const linksTo = async (parent: string) => {
    const links: { child: ObjectDef; field: string }[] = [];
    for (const f of all) {
      if (f.settings.referenceTo !== parent) continue;
      const child = await describeObject(cu.org.id, f.object);
      if (child?.byApi[f.field]) links.push({ child, field: f.field });
    }
    return links;
  };
  const out: Doomed[] = [];
  const seen = new Set([id]);
  let level = [{ apiName, id }];
  while (level.length) {
    const next: typeof level = [];
    for (const p of level) {
      for (const l of await linksTo(p.apiName)) {
        const kids = await db
          .select({ id: records.id, name: records.name, data: records.data })
          .from(records)
          .where(and(eq(records.objectId, l.child.id), eq(records.isDeleted, false), sql`${records.data}->>${l.field} = ${p.id}`));
        for (const k of kids) {
          if (seen.has(k.id)) continue;
          seen.add(k.id);
          out.push({ obj: l.child, id: k.id, name: k.name, values: { ...k.data, name: k.name } });
          next.push({ apiName: l.child.apiName, id: k.id });
        }
      }
    }
    level = next;
  }
  return out;
}

/**
 * Move to the recycle bin. Children on a Parent Link go with the parent. Refused, for the record and
 * everything under it alike, when one of them is in the books or is completed stock.
 */
export function deleteRecord(cu: CU, apiName: string, id: string, quiet = false): Promise<void> {
  return allOrNothing(() => deleteNow(cu, apiName, id, quiet));
}

async function deleteNow(cu: CU, apiName: string, id: string, quiet: boolean) {
  const { object: obj, record } = await getRecord(cu, apiName, id);
  if (!record.access.delete) throw new RecordError(`You can't delete this ${obj.label.toLowerCase()}`, 403);
  const db = await getDb();
  const [row] = await db.select({ name: records.name, data: records.data }).from(records).where(eq(records.id, id)).limit(1);
  const kids = await childrenOf(cu, apiName, id);
  // Loaded lazily: the finance rules import this module.
  const { deleteRefusal } = await import('@/lib/finance/issued');
  for (const d of [{ obj, id, name: row.name, values: row.data }, ...kids]) {
    // The lines of an invoice brought forward go with it; on their own they stay.
    if (d.id !== id && row.data.isOpening === true) continue;
    const no = await deleteRefusal(cu, d.obj.apiName, { id: d.id, name: d.name, ownerId: null, data: d.values });
    if (no) throw new RecordError(no);
  }
  await db
    .update(records)
    .set({ isDeleted: true, deletedAt: new Date(), updatedById: cu.user.id })
    .where(and(eq(records.orgId, cu.org.id), inArray(records.id, [id, ...kids.map((k) => k.id)])));
  if (obj.trackHistory) await writeHistory(cu, obj, id, null, null, 'deleted');
  await afterDelete(cu, obj, id, record.values, quiet);
}

/** In-memory version of a filter condition (roll-up filters, workflow criteria). */
export { matchCondition } from './conditions';

/** Display name of a record or user by id (for pre-filled Link fields). */
export async function recordName(cu: CU, referenceTo: string, id: string): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const db = await getDb();
  if (referenceTo === 'User') {
    const [u] = await db.select({ name: users.name }).from(users).where(and(eq(users.id, id), eq(users.orgId, cu.org.id))).limit(1);
    return u?.name ?? null;
  }
  const [r] = await db.select({ name: records.name }).from(records).where(and(eq(records.id, id), eq(records.orgId, cu.org.id), eq(records.isDeleted, false))).limit(1);
  return r?.name ?? null;
}
