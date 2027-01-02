/** Shapes shared by the import wizard (client) and the import actions (server). */

/** Column target for the record id (update matching only; never written). */
export const RECORD_ID = '__id';
/** Column target for the record type (new records only). */
export const RECORD_TYPE = 'recordTypeId';
/** Column target for what is still owed on an unpaid invoice or bill brought forward. */
export const OWED = '__owed';

export interface ImportField {
  apiName: string;
  label: string;
  type: string;
  required: boolean;
  unique: boolean;
  /** Dropdown values, for the mapping preview and template notes. */
  values?: string[];
  referenceTo?: string;
}

export type ImportMode = 'create' | 'update' | 'upsert';

export interface ImportOptions {
  mode: ImportMode;
  /** RECORD_ID, 'name' or a unique field's api name. */
  matchBy: string;
  allowDuplicates: boolean;
  /** Records of earlier software: their own numbers are kept, and no automations, messages or webhooks run. */
  history?: boolean;
  /** Try every row and save none. */
  dryRun?: boolean;
  /** The import these rows belong to, once its first batch has made one. */
  importId?: string;
  fileName?: string;
}

/** What "From my earlier software" means for an object: unpaid documents brought forward, plain records, or not offered. */
export type HistoryKind = 'owed' | 'plain' | null;

export interface PastImport {
  id: string;
  object: string;
  label: string;
  fileName: string;
  by: string;
  on: string;
  created: number;
  undone: boolean;
}

export type UndoResult = { ok: true; removed: number; kept: { name: string; error: string }[]; done: boolean } | { ok: false; error: string };

export interface ImportRowResult {
  /** Row number in the file (the header is row 1). */
  row: number;
  status: 'created' | 'updated' | 'failed';
  id?: string;
  error?: string;
}

export type ParseResult = { ok: true; fileName: string; headers: string[]; rows: string[][]; truncated: boolean } | { ok: false; error: string };

export type BatchResult = { ok: true; results: ImportRowResult[]; importId?: string } | { ok: false; error: string };

export const MAX_IMPORT_ROWS = 10000;
export const MAX_IMPORT_COLUMNS = 500;
/** All the text of a file put together (one long value can be repeated in every cell of a spreadsheet). */
export const MAX_IMPORT_CHARS = 50_000_000;
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
