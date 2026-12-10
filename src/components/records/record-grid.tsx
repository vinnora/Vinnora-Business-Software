'use client';

/**
 * Spreadsheet-style list: click a cell to select it, double-click (or Enter / F2) to edit, Enter to
 * save, Esc to cancel, Tab to save and move on, arrow keys to move. Tick rows to edit a field on
 * all of them at once or delete them. Conditional formatting colours rows and cells.
 */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, CircleAlert, Loader2, Pencil, Trash2, X } from 'lucide-react';
import { CellEditor, INLINE_TYPES, toEditorValue, type EditableField } from '@/components/records/cell-editor';
import { FieldValue } from '@/components/records/field-value';
import { formatFor } from '@/lib/data/conditions';
import { bulkDelete, bulkUpdateField, updateRecordField, type BulkResult } from '@/lib/data/grid-actions';
import type { FormatRule } from '@/lib/db/schema';

export interface GridColumn extends EditableField {
  /** The user may change this field (and the type can be edited in a cell). */
  editable: boolean;
  /** Link that sorts by this column, if sortable. */
  sortHref?: string;
  sorted?: 'asc' | 'desc';
}

export interface GridRow {
  id: string;
  values: Record<string, unknown>;
  refNames: Record<string, string>;
  canEdit: boolean;
  canDelete: boolean;
}

type Notice = {
  tone: 'error' | 'success';
  text: string;
  items?: { id: string; name: string; error?: string; canView?: boolean }[];
  /** "Save anyway" for duplicate warnings. */
  retry?: () => void;
};

const same = (type: string, a: unknown, b: unknown) => JSON.stringify(toEditorValue(type, a)) === JSON.stringify(toEditorValue(type, b));

export function RecordGrid({
  object,
  objectLabel,
  pluralLabel,
  recordHref,
  appHref,
  columns,
  rows: serverRows,
  bulkFields,
  formatRules,
  emptyText,
}: {
  object: string;
  objectLabel: string;
  pluralLabel: string;
  /** Base for record links: `${recordHref}/${id}`. */
  recordHref: string;
  appHref: string;
  columns: GridColumn[];
  rows: GridRow[];
  /** Fields offered in "Edit selected". */
  bulkFields: EditableField[];
  formatRules: FormatRule[];
  emptyText: React.ReactNode;
}) {
  const router = useRouter();
  // Local copy so edits show at once; replaced when the server sends new rows.
  const [rows, setRows] = useState(serverRows);
  const [prevServer, setPrevServer] = useState(serverRows);
  if (prevServer !== serverRows) {
    setPrevServer(serverRows);
    setRows(serverRows);
  }
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<{ r: number; c: number } | null>(null);
  const [editing, setEditingState] = useState<{ r: number; c: number } | null>(null);
  // Mirrors `editing` for event handlers (a blur after Enter must not save twice).
  const editingRef = useRef<{ r: number; c: number } | null>(null);
  const setEditing = (v: { r: number; c: number } | null) => {
    editingRef.current = v;
    setEditingState(v);
  };
  const [saving, setSaving] = useState<Set<string>>(new Set());
  const [cellErrors, setCellErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const tableRef = useRef<HTMLTableElement>(null);

  const visibleIds = rows.map((r) => r.id);
  const allSelected = visibleIds.length > 0 && visibleIds.every((i) => selected.has(i));
  const selectedRows = rows.filter((r) => selected.has(r.id));

  const focusCell = useCallback((r: number, c: number) => {
    setActive({ r, c });
    requestAnimationFrame(() => tableRef.current?.querySelector<HTMLElement>(`[data-cell="${r}:${c}"]`)?.focus());
  }, []);

  const canEditCell = (r: number, c: number) => {
    const col = columns[c];
    return Boolean(rows[r]?.canEdit && col?.editable && INLINE_TYPES.has(col.type));
  };

  async function save(rowId: string, col: GridColumn, value: unknown, refName: string | undefined, allowDuplicates = false) {
    const key = `${rowId}:${col.apiName}`;
    const before = rows.find((x) => x.id === rowId);
    if (!before) return;
    // Show the new value straight away.
    setRows((rs) =>
      rs.map((x) =>
        x.id === rowId
          ? {
              ...x,
              values: { ...x.values, [col.apiName]: value === '' ? null : value },
              refNames: refName !== undefined ? { ...x.refNames, [col.apiName]: refName } : x.refNames,
            }
          : x,
      ),
    );
    setSaving((s) => new Set(s).add(key));
    setCellErrors((e) => {
      const n = { ...e };
      delete n[key];
      return n;
    });
    const res = await updateRecordField(object, rowId, col.apiName, value, allowDuplicates);
    setSaving((s) => {
      const n = new Set(s);
      n.delete(key);
      return n;
    });
    if (res.ok) {
      setRows((rs) => rs.map((x) => (x.id === rowId ? { ...x, values: res.values, refNames: res.refNames } : x)));
      return;
    }
    // Put the old value back and say why.
    setRows((rs) => rs.map((x) => (x.id === rowId ? before : x)));
    setCellErrors((e) => ({ ...e, [key]: res.error }));
    setNotice({
      tone: 'error',
      text: `${String(before.values.name || objectLabel)} · ${col.label}: ${res.error}`,
      items: res.duplicates?.map((d) => ({ id: d.id, name: d.name, canView: d.canView })),
      retry: res.canOverride ? () => save(rowId, col, value, refName, true) : undefined,
    });
  }

  function commit(r: number, c: number, value: unknown, refName?: string) {
    const cur = editingRef.current;
    if (!cur || cur.r !== r || cur.c !== c) return; // already closed (e.g. blur after Enter)
    setEditing(null);
    const row = rows[r];
    const col = columns[c];
    if (!row || !col) return;
    if (!same(col.type, row.values[col.apiName], value)) void save(row.id, col, value, refName);
    focusCell(r, c);
  }

  function move(r: number, c: number, dr: number, dc: number) {
    let nr = r + dr;
    let nc = c + dc;
    if (nc >= columns.length) {
      nc = 0;
      nr++;
    } else if (nc < 0) {
      nc = columns.length - 1;
      nr--;
    }
    if (nr < 0 || nr >= rows.length) return;
    focusCell(nr, nc);
  }

  function onCellKey(e: React.KeyboardEvent, r: number, c: number) {
    if (editing) return;
    const col = columns[c];
    switch (e.key) {
      case 'ArrowUp':
        e.preventDefault();
        return move(r, c, -1, 0);
      case 'ArrowDown':
        e.preventDefault();
        return move(r, c, 1, 0);
      case 'ArrowLeft':
        e.preventDefault();
        return move(r, c, 0, -1);
      case 'ArrowRight':
        e.preventDefault();
        return move(r, c, 0, 1);
      case 'Tab':
        e.preventDefault();
        return move(r, c, 0, e.shiftKey ? -1 : 1);
      case 'Enter':
      case 'F2':
        e.preventDefault();
        if (canEditCell(r, c)) setEditing({ r, c });
        else if (e.key === 'Enter' && col.apiName === 'name') router.push(`${recordHref}/${rows[r].id}`);
        return;
      case ' ':
        if (col.type === 'checkbox' && canEditCell(r, c)) {
          e.preventDefault();
          void save(rows[r].id, col, !(rows[r].values[col.apiName] === true), undefined);
        }
        return;
    }
  }

  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(visibleIds));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const [bulkPending, startBulk] = useTransition();
  const report = (verb: string, res: BulkResult) => {
    const ok = `${res.done} ${res.done === 1 ? objectLabel.toLowerCase() : pluralLabel.toLowerCase()} ${verb}.`;
    setNotice(
      res.failed.length
        ? { tone: 'error', text: `${ok} ${res.failed.length} could not be changed:`, items: res.failed.map((f) => ({ id: f.id, name: f.name || 'Record', error: f.error })) }
        : { tone: 'success', text: ok },
    );
    setSelected(new Set(res.failed.map((f) => f.id).filter(Boolean)));
    router.refresh();
  };

  return (
    <div className="space-y-2">
      {notice && <NoticeBar notice={notice} recordHref={recordHref} onClose={() => setNotice(null)} />}

      {selected.size > 0 && (
        <div className="sticky top-[calc(var(--shell-h,0px)+0.5rem)] z-20 flex flex-wrap items-center gap-2 rounded-lg border border-line bg-white px-3 py-2 text-sm shadow-md">
          <span className="font-medium">{selected.size} selected</span>
          <button type="button" className="btn-secondary !py-1" onClick={() => setBulkOpen(true)} disabled={bulkPending || !selectedRows.some((r) => r.canEdit)}>
            <Pencil className="h-4 w-4" /> Edit selected
          </button>
          <button
            type="button"
            className="btn-secondary !py-1 !text-red-600"
            disabled={bulkPending || !selectedRows.some((r) => r.canDelete)}
            onClick={() => {
              if (!confirm(`Move ${selected.size} ${selected.size === 1 ? objectLabel.toLowerCase() : pluralLabel.toLowerCase()} to the recycle bin?`)) return;
              startBulk(async () => report('deleted', await bulkDelete(object, [...selected])));
            }}
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
          {bulkPending && <Loader2 className="h-4 w-4 animate-spin text-muted" />}
          <button type="button" className="btn-ghost ml-auto !py-1" onClick={() => setSelected(new Set())}>
            Clear selection
          </button>
        </div>
      )}

      {bulkOpen && (
        <BulkEditDialog
          count={selected.size}
          fields={bulkFields}
          pending={bulkPending}
          onClose={() => setBulkOpen(false)}
          onApply={(field, value) =>
            startBulk(async () => {
              const res = await bulkUpdateField(object, [...selected], field.apiName, value);
              setBulkOpen(false);
              report('updated', res);
            })
          }
        />
      )}

      <div className="card max-h-[70vh] overflow-auto">
        <table ref={tableRef} className="w-full border-separate border-spacing-0 text-sm" role="grid" aria-label={pluralLabel}>
          <thead className="text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th scope="col" className="sticky left-0 top-0 z-20 w-10 border-b border-line bg-gray-50 px-3 py-2.5">
                <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={allSelected} onChange={toggleAll} aria-label="Select all rows on this page" />
              </th>
              {columns.map((c, ci) => (
                <th
                  key={c.apiName}
                  scope="col"
                  aria-sort={c.sorted === 'asc' ? 'ascending' : c.sorted === 'desc' ? 'descending' : undefined}
                  className={`sticky top-0 z-10 whitespace-nowrap border-b border-line bg-gray-50 px-3 py-2.5 font-semibold ${ci === 0 ? 'sm:left-10 sm:z-20' : ''} ${['number', 'currency', 'percent'].includes(c.type) ? 'text-right' : ''}`}
                >
                  {c.sortHref ? (
                    <Link href={c.sortHref} className="inline-flex items-center gap-1 hover:text-ink">
                      {c.label}
                      {c.sorted && (c.sorted === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
                    </Link>
                  ) : (
                    c.label
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={columns.length + 1} className="px-4 py-14 text-center text-muted">
                  {emptyText}
                </td>
              </tr>
            )}
            {rows.map((row, r) => {
              const fmt = formatFor(formatRules, row.values);
              const isSel = selected.has(row.id);
              // Sticky cells need a solid background; mix the row's tint with white so selection and hover still show.
              const stickyBg = isSel ? 'bg-[color:color-mix(in_srgb,var(--el-tint)_60%,white)]' : 'bg-white group-hover:bg-[color:color-mix(in_srgb,var(--el-tint)_30%,white)]';
              return (
                <tr key={row.id} style={fmt.row} className={`group ${isSel ? 'bg-el-tint/60' : 'hover:bg-el-tint/30'}`}>
                  <td className={`sticky left-0 z-[5] w-10 border-b border-line px-3 py-2 ${stickyBg}`} style={fmt.row}>
                    <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={isSel} onChange={() => toggle(row.id)} aria-label={`Select ${String(row.values.name || 'row')}`} />
                  </td>
                  {columns.map((col, c) => {
                    const key = `${row.id}:${col.apiName}`;
                    const isActive = active?.r === r && active?.c === c;
                    const isEditing = editing?.r === r && editing?.c === c;
                    const err = cellErrors[key];
                    const editable = canEditCell(r, c);
                    const numeric = ['number', 'currency', 'percent'].includes(col.type) || ['number', 'currency', 'percent'].includes(col.settings.returnType || '');
                    return (
                      <td
                        key={col.apiName}
                        data-cell={`${r}:${c}`}
                        tabIndex={isActive || (!active && r === 0 && c === 0) ? 0 : -1}
                        aria-selected={isActive}
                        aria-readonly={!editable}
                        title={err || (editable ? 'Double-click to edit' : undefined)}
                        style={fmt.cells[col.apiName] ?? (c === 0 ? fmt.row : undefined)}
                        onClick={() => setActive({ r, c })}
                        onDoubleClick={() => editable && setEditing({ r, c })}
                        onKeyDown={(e) => onCellKey(e, r, c)}
                        className={`relative max-w-xs border-b border-line px-3 py-2 outline-none ${c === 0 ? `sm:sticky sm:left-10 sm:z-[5] ${stickyBg}` : ''} ${numeric ? 'text-right' : ''} ${
                          isActive && !isEditing ? 'ring-2 ring-inset ring-[var(--el-primary)]' : ''
                        } ${err ? 'ring-2 ring-inset ring-red-400' : ''} ${editable ? 'cursor-cell' : ''}`}
                      >
                        {isEditing ? (
                          <div className="min-w-40">
                            <CellEditor
                              field={col}
                              value={row.values[col.apiName]}
                              refName={row.refNames[col.apiName]}
                              onCommit={(v, name) => commit(r, c, v, name)}
                              onCancel={() => {
                                setEditing(null);
                                focusCell(r, c);
                              }}
                              onTab={(back) => move(r, c, 0, back ? -1 : 1)}
                            />
                          </div>
                        ) : (
                          <span className={`flex items-center gap-1.5 truncate ${c === 0 ? 'max-w-[12rem] sm:max-w-xs' : 'max-w-xs'}`}>
                            {saving.has(key) && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted" aria-label="Saving" />}
                            {col.apiName === 'name' ? (
                              <Link href={`${recordHref}/${row.id}`} className="truncate font-medium text-el hover:underline" style={fmt.cells.name ? { color: 'inherit' } : undefined}>
                                {String(row.values.name || '(no name)')}
                              </Link>
                            ) : (
                              <span className={`truncate ${numeric ? 'ml-auto' : ''}`}>
                                <FieldValue field={col} value={row.values[col.apiName]} refName={row.refNames[col.apiName]} appHref={appHref} />
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {rows.some((r) => r.canEdit) && <p className="text-xs text-muted">Tip: double-click a cell (or select it and press Enter) to edit. Tick rows to edit or delete several at once.</p>}
    </div>
  );
}

function NoticeBar({ notice, recordHref, onClose }: { notice: Notice; recordHref: string; onClose: () => void }) {
  const err = notice.tone === 'error';
  return (
    <div role={err ? 'alert' : 'status'} className={`rounded-lg border px-4 py-3 text-sm ${err ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
      <div className="flex items-start gap-2">
        {err && <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}
        <div className="min-w-0 flex-1">
          <p>{notice.text}</p>
          {notice.items && notice.items.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-5">
              {notice.items.map((i) => (
                <li key={i.id || i.name}>
                  {i.id && i.canView !== false ? (
                    <Link href={`${recordHref}/${i.id}`} className="font-medium underline" target="_blank">
                      {i.name || 'Open record'}
                    </Link>
                  ) : (
                    <span className="font-medium">{i.name}</span>
                  )}
                  {i.error && <>: {i.error}</>}
                </li>
              ))}
            </ul>
          )}
          {notice.retry && (
            <button
              type="button"
              className="btn-secondary mt-2 !py-1"
              onClick={() => {
                notice.retry!();
                onClose();
              }}
            >
              Save anyway
            </button>
          )}
        </div>
        <button type="button" onClick={onClose} className="opacity-60 hover:opacity-100" aria-label="Close message">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function BulkEditDialog({
  count,
  fields,
  pending,
  onClose,
  onApply,
}: {
  count: number;
  fields: EditableField[];
  pending: boolean;
  onClose: () => void;
  onApply: (field: EditableField, value: unknown) => void;
}) {
  const [api, setApi] = useState(fields[0]?.apiName || '');
  const field = fields.find((f) => f.apiName === api);
  const [value, setValue] = useState<unknown>(field?.type === 'checkbox' ? false : '');
  const [pickedName, setPickedName] = useState('');
  const isLookup = field?.type === 'lookup' || field?.type === 'masterdetail';
  const box = useRef<HTMLDivElement>(null);
  // Move focus into the dialog so Escape and Tab work from the start; give it back on close.
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('select, input, button')?.focus();
    return () => back?.focus?.();
  }, []);

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" role="dialog" aria-modal aria-labelledby="bulk-title" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div ref={box} className="card w-full max-w-md space-y-4 p-5 shadow-xl">
        <h2 id="bulk-title" className="text-lg font-semibold">
          Edit {count} selected
        </h2>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Field</span>
          <select
            className="field-input"
            value={api}
            onChange={(e) => {
              const f = fields.find((x) => x.apiName === e.target.value);
              setApi(e.target.value);
              setValue(f?.type === 'checkbox' ? false : f?.type === 'multipicklist' ? [] : '');
              setPickedName('');
            }}
          >
            {fields.map((f) => (
              <option key={f.apiName} value={f.apiName}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        {field && (
          <div>
            <span id="bulk-new-value" className="mb-1 block text-xs font-medium">
              New value
            </span>
            {isLookup && pickedName ? (
              <div className="field-input flex items-center justify-between">
                <span className="truncate">{pickedName}</span>
                <button type="button" onClick={() => (setPickedName(''), setValue(''))} aria-label="Choose another">
                  <X className="h-4 w-4 text-gray-400" />
                </button>
              </div>
            ) : (
              <div className="relative" role="group" aria-labelledby="bulk-new-value">
                <CellEditor
                  key={field.apiName}
                  field={field}
                  value={null}
                  compact={false}
                  onChange={setValue}
                  onCommit={(v, name) => {
                    setValue(v);
                    if (isLookup) setPickedName(name || '');
                  }}
                  onCancel={() => undefined}
                />
              </div>
            )}
            <p className="mt-1 text-xs text-muted">Leave blank to clear the field. Each record is checked by its alert and duplicate rules.</p>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={pending}>
            Cancel
          </button>
          <button type="button" className="btn-primary" disabled={pending || !field} onClick={() => field && onApply(field, value)}>
            {pending ? 'Applying…' : `Apply to ${count}`}
          </button>
        </div>
      </div>
    </div>
  );
}
