/** Import rows into an object: convert spreadsheet text, find records to update, save. Server-only. */
import { and, eq, or, sql } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { fieldAccess, objectAccess } from '@/lib/data/access';
import { canQueryField, RecordError, saveRecord } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { records, users } from '@/lib/db/schema';
import { describeObject, getRecordTypes, type FieldDef, type ObjectDef } from '@/lib/metadata/describe';
import { bringForward, BRINGS_FORWARD } from '@/lib/finance/opening';
import { POSTED_DOCS } from '@/lib/finance/issued';
import { isComputed } from '@/lib/metadata/field-types';
import { reportError } from '@/lib/ops/report';
import { OWED, RECORD_ID, RECORD_TYPE, type HistoryKind, type ImportField, type ImportOptions, type ImportRowResult } from './types';
import { parseBoolean, parseDate, parseDateTime, parseNumber, parseTime, splitList } from './values';

type CU = NonNullable<CurrentUser>;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** In the opening balances already: bringing these over would count them twice. */
const IN_OPENING = new Set([...POSTED_DOCS.filter((o) => !BRINGS_FORWARD.includes(o)), 'InvoiceLine', 'JournalEntry', 'JournalLine', 'PayrollRun', 'Payslip', 'StockMove']);
export const historyKind = (object: string): HistoryKind => (BRINGS_FORWARD.includes(object) ? 'owed' : IN_OPENING.has(object) ? null : 'plain');

const OWED_FIELD = { apiName: OWED, label: 'Amount Outstanding', type: 'currency', required: true, unique: false, isSystem: false, settings: {} } as unknown as FieldDef;

/**
 * Fields a user may fill from a file: editable, not calculated; plus the record name and owner. From
 * earlier software, also the numbers Vinnora would otherwise give, and what is still owed.
 */
export function importableFields(cu: CU, obj: ObjectDef, history = false): FieldDef[] {
  const kind = history ? historyKind(obj.apiName) : null;
  const list = importable(cu, obj, Boolean(kind));
  return kind === 'owed' ? [...list.map((f) => (f.apiName === 'name' ? { ...f, required: true } : f)), OWED_FIELD] : list;
}

function importable(cu: CU, obj: ObjectDef, history: boolean): FieldDef[] {
  return obj.fields.filter((f) => {
    if (f.apiName === 'name') return history || obj.nameFieldType !== 'autonumber';
    if (f.isSystem) return f.apiName === 'ownerId';
    return !isComputed(f.type) && fieldAccess(cu, obj.apiName, f.apiName).edit;
  });
}

export function toImportField(f: FieldDef): ImportField {
  return {
    apiName: f.apiName,
    label: f.label,
    type: f.type,
    required: f.required,
    unique: f.unique,
    values: f.settings.values?.filter((v) => v.isActive !== false).map((v) => v.value),
    referenceTo: f.settings.referenceTo,
  };
}

/** Looked-up ids for one batch: Link names, users and record types. */
class Lookups {
  private cache = new Map<string, Promise<{ id?: string; error?: string }>>();
  private types: Promise<{ id: string; label: string; apiName: string }[]> | null = null;

  constructor(
    private cu: CU,
    private obj: ObjectDef,
  ) {}

  private memo(key: string, fn: () => Promise<{ id?: string; error?: string }>) {
    if (!this.cache.has(key)) this.cache.set(key, fn());
    return this.cache.get(key)!;
  }

  user(text: string) {
    const v = text.trim().toLowerCase();
    return this.memo(`user|${v}`, async () => {
      const db = await getDb();
      const rows = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.orgId, this.cu.org.id), or(sql`lower(${users.email}) = ${v}`, sql`lower(${users.name}) = ${v}`)))
        .limit(2);
      if (rows.length === 1) return { id: rows[0].id };
      return { error: rows.length ? `more than one user is called "${text}"; use their email` : `no user "${text}"` };
    });
  }

  record(target: string, text: string) {
    const v = text.trim();
    return this.memo(`rec|${target}|${v.toLowerCase()}`, async () => {
      const t = await describeObject(this.cu.org.id, target);
      if (!t) return { error: `the linked object ${target} no longer exists` };
      const db = await getDb();
      const byId = UUID_RE.test(v);
      const rows = await db
        .select({ id: records.id })
        .from(records)
        .where(
          and(
            eq(records.orgId, this.cu.org.id),
            eq(records.objectId, t.id),
            eq(records.isDeleted, false),
            byId ? eq(records.id, v) : sql`lower(${records.name}) = ${v.toLowerCase()}`,
          ),
        )
        .limit(2);
      if (rows.length === 1) return { id: rows[0].id };
      return { error: rows.length ? `more than one ${t.label.toLowerCase()} is called "${v}"; use its Record ID` : `no ${t.label.toLowerCase()} "${v}"` };
    });
  }

  async recordType(text: string) {
    this.types ??= getRecordTypes(this.cu.org.id, this.obj.id).then((l) => l.filter((r) => r.isActive));
    const v = text.trim().toLowerCase();
    const rt = (await this.types).find((r) => r.label.toLowerCase() === v || r.apiName.toLowerCase() === v || r.id === v);
    return rt ? { id: rt.id } : { error: `no record type "${text}"` };
  }
}

/** Spreadsheet text → the value saveRecord expects, or an error message. */
async function convert(f: FieldDef, raw: string, lk: Lookups): Promise<{ value?: unknown; error?: string }> {
  const bad = (what: string) => ({ error: `${f.label}: "${raw}" is not ${what}` });
  switch (f.type) {
    case 'number':
    case 'currency':
    case 'percent': {
      const n = parseNumber(raw);
      return n === null ? bad('a number') : { value: n };
    }
    case 'checkbox': {
      const b = parseBoolean(raw);
      return b === null ? bad('yes or no') : { value: b };
    }
    case 'date': {
      const d = parseDate(raw);
      return d ? { value: d } : bad('a date (use DD/MM/YYYY)');
    }
    case 'datetime': {
      const d = parseDateTime(raw);
      return d ? { value: d } : bad('a date and time (use DD/MM/YYYY HH:MM)');
    }
    case 'time': {
      // Excel stores times as a fraction of a day.
      if (/^0?\.\d+$/.test(raw)) {
        const mins = Math.round(Number(raw) * 1440);
        return { value: `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}` };
      }
      const t = parseTime(raw);
      return t ? { value: t } : bad('a time (use HH:MM)');
    }
    case 'picklist': {
      const v = matchValue(f, raw);
      return { value: v ?? raw };
    }
    case 'multipicklist':
      return { value: splitList(raw).map((x) => matchValue(f, x) ?? x) };
    case 'lookup':
    case 'masterdetail': {
      const target = f.settings.referenceTo;
      if (!target) return { error: `${f.label}: no linked object` };
      const r = target === 'User' ? (UUID_RE.test(raw) ? { id: raw } : await lk.user(raw)) : await lk.record(target, raw);
      return r.id ? { value: r.id } : { error: `${f.label}: ${r.error}` };
    }
    case 'geolocation': {
      const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(raw);
      return m ? { value: { lat: Number(m[1]), lng: Number(m[2]) } } : bad('a location (use "latitude, longitude")');
    }
    default:
      return { value: raw };
  }
}

/** A dropdown value matching the text by value or label, ignoring case. */
function matchValue(f: FieldDef, text: string): string | undefined {
  const v = text.trim().toLowerCase();
  return f.settings.values?.find((x) => x.value.toLowerCase() === v || (x.label || '').toLowerCase() === v)?.value;
}

/** Existing records matching the key value: ids (up to 2, to detect ambiguity). */
async function findExisting(cu: CU, obj: ObjectDef, matchBy: string, value: string): Promise<string[]> {
  const db = await getDb();
  const v = value.trim();
  let cond;
  if (matchBy === RECORD_ID) {
    if (!UUID_RE.test(v)) return [];
    cond = eq(records.id, v);
  } else if (matchBy === 'name') cond = sql`lower(${records.name}) = ${v.toLowerCase()}`;
  else cond = sql`lower(${records.data}->>${matchBy}) = ${v.toLowerCase()}`;
  const rows = await db
    .select({ id: records.id })
    .from(records)
    .where(and(eq(records.orgId, cu.org.id), eq(records.objectId, obj.id), eq(records.isDeleted, false), cond))
    .limit(2);
  return rows.map((r) => r.id);
}

/** Plain-language message for a failed save. */
function saveError(e: RecordError): string {
  const fields = Object.values(e.fieldErrors || {});
  if (fields.length) return fields.join('; ');
  if (e.messages?.length) return e.messages.map((m) => m.text).join('; ');
  return e.message;
}

export class ImportError extends Error {}

/**
 * Import one batch. `mapping[i]` is the field for column i ('' = skip). Blank cells are left out,
 * so updates never clear existing values. Row errors are reported, never thrown.
 */
export async function importBatch(cu: CU, apiName: string, mapping: string[], rows: string[][], firstRow: number, opts: ImportOptions): Promise<ImportRowResult[]> {
  const obj = await describeObject(cu.org.id, apiName);
  if (!obj) throw new ImportError('This object does not exist');
  const access = objectAccess(cu, apiName);
  if (opts.mode === 'create' && !access.create) throw new ImportError(`You can't create ${obj.pluralLabel.toLowerCase()}`);
  if (opts.mode === 'update' && !access.edit) throw new ImportError(`You can't edit ${obj.pluralLabel.toLowerCase()}`);
  if (opts.mode === 'upsert' && !access.create && !access.edit) throw new ImportError(`You can't create or edit ${obj.pluralLabel.toLowerCase()}`);

  const kind = opts.history ? historyKind(apiName) : null;
  if (opts.history && !kind) throw new ImportError(`${obj.pluralLabel} of your earlier software are already counted in the opening balances, so they can't be brought over.`);
  if (opts.history && opts.mode !== 'create') throw new ImportError('Records from earlier software can only be added as new ones');
  const allowed = new Map(importableFields(cu, obj, opts.history).map((f) => [f.apiName, f]));
  const matchBy = opts.matchBy === RECORD_ID || opts.matchBy === 'name' || (obj.byApi[opts.matchBy]?.unique && canQueryField(cu, obj, opts.matchBy)) ? opts.matchBy : RECORD_ID;
  const matchCol = mapping.indexOf(matchBy);
  if (opts.mode !== 'create' && matchCol < 0) throw new ImportError('Choose the column that identifies existing records');
  const matchLabel = matchBy === RECORD_ID ? 'Record ID' : (obj.byApi[matchBy]?.label ?? matchBy);
  const lk = new Lookups(cu, obj);
  const out: ImportRowResult[] = [];

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const rowNo = firstRow + r;
    const input: Record<string, unknown> = {};
    const errors: string[] = [];

    for (let c = 0; c < mapping.length; c++) {
      const key = mapping[c];
      const raw = String(row[c] ?? '').trim();
      if (!key || key === RECORD_ID || raw === '') continue;
      if (key === RECORD_TYPE) {
        const rt = await lk.recordType(raw);
        if (rt.id) input.recordTypeId = rt.id;
        else errors.push(`Record type: ${rt.error}`);
        continue;
      }
      const f = allowed.get(key);
      if (!f) continue;
      const v = await convert(f, raw, lk);
      if (v.error) errors.push(v.error);
      else input[f.apiName] = v.value;
    }

    let id: string | null = null;
    if (opts.mode !== 'create') {
      const key = String(row[matchCol] ?? '').trim();
      if (!key) {
        if (opts.mode === 'update') errors.push(`${matchLabel} is blank, so no record to update`);
      } else {
        const found = await findExisting(cu, obj, matchBy, key);
        if (found.length > 1) errors.push(`More than one ${obj.label.toLowerCase()} has ${matchLabel} "${key}"`);
        else if (found.length === 1) id = found[0];
        else if (opts.mode === 'update') errors.push(`No ${obj.label.toLowerCase()} with ${matchLabel} "${key}"`);
      }
    }
    if (id && !access.edit) errors.push(`You can't edit ${obj.pluralLabel.toLowerCase()}`);
    if (!id && opts.mode === 'upsert' && !access.create) errors.push(`No ${obj.label.toLowerCase()} to update, and you can't create new ones`);

    if (errors.length) {
      out.push({ row: rowNo, status: 'failed', error: errors.join('; ') });
      continue;
    }
    if (!Object.keys(input).length || (id && Object.keys(input).every((k) => k === 'recordTypeId'))) {
      out.push({ row: rowNo, status: 'failed', error: 'Nothing to import in this row' });
      continue;
    }
    try {
      const { [OWED]: owed, ...fields } = input;
      const saved = kind === 'owed' ? await bringForward(cu, apiName, fields, Number(owed) || 0) : await saveRecord(cu, apiName, id, fields, { allowDuplicates: opts.allowDuplicates, ...(kind ? { quiet: true, history: true } : {}) });
      out.push({ row: rowNo, status: id ? 'updated' : 'created', id: saved.id });
    } catch (e) {
      if (e instanceof RecordError) out.push({ row: rowNo, status: 'failed', error: saveError(e) });
      else {
        reportError('import', e, 'row failed');
        out.push({ row: rowNo, status: 'failed', error: 'Unexpected error while saving this row' });
      }
    }
  }
  return out;
}
