/** Shapes shared by the import wizard (client) and the import actions (server). */

/** Column target for the record id (update matching only; never written). */
export const RECORD_ID = '__id';
/** Column target for the record type (new records only). */
export const RECORD_TYPE = 'recordTypeId';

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
}

export interface ImportRowResult {
  /** Row number in the file (the header is row 1). */
  row: number;
  status: 'created' | 'updated' | 'failed';
  id?: string;
  error?: string;
}

export type ParseResult = { ok: true; fileName: string; headers: string[]; rows: string[][]; truncated: boolean } | { ok: false; error: string };

export type BatchResult = { ok: true; results: ImportRowResult[] } | { ok: false; error: string };

export const MAX_IMPORT_ROWS = 10000;
export const MAX_IMPORT_COLUMNS = 500;
/** All the text of a file put together (one long value can be repeated in every cell of a spreadsheet). */
export const MAX_IMPORT_CHARS = 50_000_000;
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
