'use server';

import { audit } from '@/lib/audit/log';
import { getCurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { describeObject } from '@/lib/metadata/describe';
import { reportError } from '@/lib/ops/report';
import { parseCsv } from './csv';
import { importBatch, ImportError } from './run';
import { MAX_IMPORT_BYTES, MAX_IMPORT_CHARS, MAX_IMPORT_COLUMNS, MAX_IMPORT_ROWS, type BatchResult, type ImportOptions, type ParseResult } from './types';
import { readXlsx } from './xlsx';
import { ZipError } from './zip';

const SAFE = /^[A-Za-z0-9_]+$/;

/** Read an uploaded .csv / .xlsx: the first row is the header. */
export async function parseImportFile(form: FormData): Promise<ParseResult> {
  const cu = await getCurrentUser();
  if (!cu) return { ok: false, error: 'Please sign in again' };
  const object = String(form.get('object') || '');
  if (!SAFE.test(object)) return { ok: false, error: 'Invalid request' };
  const a = objectAccess(cu, object);
  if (!a.create && !a.edit) return { ok: false, error: "You can't import into this object" };

  const file = form.get('file');
  if (!(file instanceof File) || !file.size) return { ok: false, error: 'Choose a .csv or .xlsx file' };
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, error: 'The file is larger than 10 MB. Split it into smaller files.' };
  const name = file.name.toLowerCase();

  let table: string[][];
  try {
    if (name.endsWith('.xlsx')) table = readXlsx(Buffer.from(await file.arrayBuffer()));
    else if (name.endsWith('.csv') || name.endsWith('.txt') || name.endsWith('.tsv')) table = parseCsv(await file.text());
    else if (name.endsWith('.xls')) return { ok: false, error: 'Old .xls files are not supported. In Excel, use File → Save As → Excel Workbook (.xlsx) or CSV.' };
    else return { ok: false, error: 'Choose a .csv or .xlsx file' };
  } catch (e) {
    if (e instanceof ZipError) return { ok: false, error: e.message };
    reportError('import', e, 'parse failed');
    return { ok: false, error: 'Could not read this file. Save it as .xlsx or .csv and try again.' };
  }
  if (table.length < 2) return { ok: false, error: 'The file needs a header row and at least one row of data' };

  // Not Math.max(...): spreading a very long file's rows would overflow the stack.
  const width = table.reduce((w, r) => Math.max(w, r.length), 0);
  if (width > MAX_IMPORT_COLUMNS) return { ok: false, error: `The file has more than ${MAX_IMPORT_COLUMNS} columns. Keep only the ones you need.` };
  let chars = 0;
  for (const r of table) for (const c of r) chars += c?.length ?? 0;
  if (chars > MAX_IMPORT_CHARS) return { ok: false, error: 'The file has too much text. Split it into smaller files.' };
  const headers = Array.from({ length: width }, (_, i) => (table[0][i] ?? '').trim() || `Column ${i + 1}`);
  const body = table.slice(1, MAX_IMPORT_ROWS + 1).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
  return { ok: true, fileName: file.name, headers, rows: body, truncated: table.length - 1 > MAX_IMPORT_ROWS };
}

/** Import one batch of rows (the wizard sends ~100 at a time). */
export async function runImportBatch(object: string, mapping: string[], rows: string[][], firstRow: number, options: ImportOptions): Promise<BatchResult> {
  const cu = await getCurrentUser();
  if (!cu) return { ok: false, error: 'Please sign in again' };
  if (!SAFE.test(object) || !Array.isArray(mapping) || !Array.isArray(rows) || rows.length > 500) return { ok: false, error: 'Invalid request' };
  const opts: ImportOptions = {
    mode: options?.mode === 'update' || options?.mode === 'upsert' ? options.mode : 'create',
    matchBy: typeof options?.matchBy === 'string' ? options.matchBy : '',
    allowDuplicates: Boolean(options?.allowDuplicates),
  };
  const from = Math.max(2, Number(firstRow) || 2);
  try {
    const results = await importBatch(
      cu,
      object,
      mapping.map((m) => (typeof m === 'string' ? m : '')),
      rows.map((r) => (Array.isArray(r) ? r.map((c) => (c == null ? '' : String(c))) : [])),
      from,
      opts,
    );
    // One entry per batch (the wizard sends ~100 rows at a time), when it wrote anything.
    const count = (s: string) => results.filter((r) => r.status === s).length;
    const [created, updated, failed] = [count('created'), count('updated'), count('failed')];
    if (created + updated) {
      const label = (await describeObject(cu.org.id, object))?.pluralLabel ?? object;
      await audit(cu, {
        category: 'data',
        action: 'records.imported',
        summary: `Imported ${label} (file rows ${from}–${from + rows.length - 1}): ${created} created, ${updated} updated${failed ? `, ${failed} failed` : ''}`,
        details: { object, mode: opts.mode, firstRow: from, rows: rows.length, created, updated, failed },
      });
    }
    return { ok: true, results };
  } catch (e) {
    if (e instanceof ImportError) return { ok: false, error: e.message };
    throw e;
  }
}
