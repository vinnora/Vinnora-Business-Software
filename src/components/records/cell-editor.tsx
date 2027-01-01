'use client';

/**
 * Editors for one value, used by grid cells and bulk edit. Each editor reports a value in the same
 * shape the record form posts (strings, a list for multi-select, a boolean for checkboxes).
 */
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import { INLINE_EDIT_TYPES } from '@/lib/metadata/field-types';
import { Popover } from '@/components/ui/popover';
import { CreateOption } from './record-form';
import { useLookup, type LookupMatch } from './use-lookup';

const QuickCreate = lazy(() => import('./quick-create').then((m) => ({ default: m.QuickCreate })));

export interface EditableField {
  apiName: string;
  label: string;
  type: string;
  settings: {
    scale?: number;
    returnType?: string;
    referenceTo?: string;
    values?: { value: string; label?: string; color?: string; isActive?: boolean }[];
  };
}

/** Types that can be changed from a grid cell or bulk edit. */
export const INLINE_TYPES = INLINE_EDIT_TYPES;

/** Stored value → what an <input> shows. */
export function toEditorValue(type: string, v: unknown): string | string[] | boolean {
  if (type === 'checkbox') return v === true || v === 'true';
  if (type === 'multipicklist') return Array.isArray(v) ? v.map(String) : v ? String(v).split(';') : [];
  if (v === null || v === undefined) return '';
  if (type === 'datetime') {
    const d = new Date(String(v));
    if (Number.isNaN(d.getTime())) return '';
    return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 16);
  }
  if (type === 'date') return String(v).slice(0, 10);
  return String(v);
}

export function CellEditor({
  field: f,
  value,
  refName,
  onCommit,
  onCancel,
  onTab,
  onChange,
  compact = true,
}: {
  field: EditableField;
  value: unknown;
  refName?: string;
  /** Called with the new value (and a display name for Link fields). */
  onCommit: (value: unknown, refName?: string) => void;
  onCancel: () => void;
  /** Tab / Shift+Tab: commit and move to the next / previous cell. */
  onTab?: (back: boolean) => void;
  /** Every change while editing (bulk edit reads the value from here). */
  onChange?: (value: unknown) => void;
  compact?: boolean;
}) {
  const initial = toEditorValue(f.type, value);
  const [v, setValue] = useState(initial);
  const setV = (x: string | string[] | boolean) => {
    setValue(x);
    onChange?.(x);
  };
  const ref = useRef<HTMLInputElement & HTMLSelectElement>(null);
  const cls = `field-input ${compact ? '!h-8 !py-1 !text-sm' : ''}`;

  useEffect(() => {
    ref.current?.focus();
    const el: HTMLElement | null = ref.current;
    if (el instanceof HTMLInputElement && el.type === 'text') el.select();
  }, []);

  const keys = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      onCommit(v);
    } else if (e.key === 'Tab' && onTab) {
      e.preventDefault();
      e.stopPropagation();
      onCommit(v);
      onTab(e.shiftKey);
    }
  };

  switch (f.type) {
    case 'checkbox':
      return (
        <label className="inline-flex items-center gap-2 text-sm">
          <input
            ref={ref}
            type="checkbox"
            className="h-4 w-4 accent-[var(--el-primary)]"
            checked={Boolean(v)}
            onChange={(e) => setV(e.target.checked)}
            onKeyDown={keys}
            onBlur={() => compact && onCommit(v)}
            aria-label={f.label}
          />
          {!compact && 'Ticked'}
        </label>
      );
    case 'picklist': {
      const opts = (f.settings.values || []).filter((o) => o.isActive !== false || o.value === v);
      return (
        <select
          ref={ref}
          className={cls}
          value={String(v)}
          onChange={(e) => {
            setV(e.target.value);
            if (compact) onCommit(e.target.value);
          }}
          onKeyDown={keys}
          onBlur={() => compact && onCancel()}
          aria-label={f.label}
        >
          <option value="">— None —</option>
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label || o.value}
            </option>
          ))}
        </select>
      );
    }
    case 'multipicklist':
      return <MultiEditor field={f} value={v as string[]} onChange={setV} onCommit={() => onCommit(v)} onCancel={onCancel} compact={compact} />;
    case 'lookup':
    case 'masterdetail':
      return <LookupPicker field={f} initialName={refName} onPick={(id, name) => onCommit(id, name)} onCancel={onCancel} compact={compact} allowClear={f.type === 'lookup'} />;
    default: {
      const type = f.type === 'date' ? 'date' : f.type === 'datetime' ? 'datetime-local' : f.type === 'time' ? 'time' : f.type === 'email' ? 'email' : 'text';
      return (
        <input
          ref={ref}
          type={type}
          inputMode={['number', 'currency', 'percent'].includes(f.type) ? 'decimal' : f.type === 'phone' ? 'tel' : undefined}
          className={`${cls} ${['number', 'currency', 'percent'].includes(f.type) ? 'text-right tabular-nums' : ''}`}
          value={String(v)}
          onChange={(e) => setV(e.target.value)}
          onKeyDown={keys}
          onBlur={() => compact && onCommit(v)}
          aria-label={f.label}
        />
      );
    }
  }
}

function MultiEditor({
  field: f,
  value,
  onChange,
  onCommit,
  onCancel,
  compact,
}: {
  field: EditableField;
  value: string[];
  onChange: (v: string[]) => void;
  onCommit: () => void;
  onCancel: () => void;
  compact: boolean;
}) {
  const opts = (f.settings.values || []).filter((o) => o.isActive !== false || value.includes(o.value));
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector('input')?.focus();
  }, []);
  return (
    <div
      ref={box}
      className={`${compact ? 'absolute z-30 mt-1 w-64 shadow-lg' : ''} max-h-64 overflow-auto rounded-md border border-line bg-white p-2`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onCancel();
        if (e.key === 'Enter') {
          e.preventDefault();
          onCommit();
        }
      }}
    >
      {opts.map((o) => (
        <label key={o.value} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-el-tint">
          <input
            type="checkbox"
            className="h-4 w-4 accent-[var(--el-primary)]"
            checked={value.includes(o.value)}
            onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))}
          />
          {o.label || o.value}
        </label>
      ))}
      {compact && (
        <div className="mt-2 flex justify-end gap-2 border-t border-line pt-2">
          <button type="button" className="btn-ghost !px-2 !py-1 text-xs" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn-primary !px-2 !py-1 text-xs" onClick={onCommit}>
            Apply
          </button>
        </div>
      )}
    </div>
  );
}

/** Search-as-you-type record picker for Link fields (uses /api/lookup). */
export function LookupPicker({
  field: f,
  initialName,
  onPick,
  onCancel,
  compact,
  allowClear,
}: {
  field: EditableField;
  initialName?: string;
  onPick: (id: string, name: string) => void;
  onCancel: () => void;
  compact: boolean;
  allowClear: boolean;
}) {
  const [q, setQ] = useState('');
  const [creating, setCreating] = useState(false);
  const { results, create, loading, active, move, chosen } = useLookup(f.settings.referenceTo, q, !creating);
  // Leaving the search box ends the edit, except for the form that opens over it.
  const busy = useRef(false);
  const choose = (r: LookupMatch | 'create' | null) => {
    if (r === 'create') {
      busy.current = true;
      setCreating(true);
    } else if (r) onPick(r.id, r.name);
  };
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    input.current?.focus();
  }, []);

  return (
    <div className="relative" ref={box}>
      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-gray-400" />
      <input
        ref={input}
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={initialName ? `Replace “${initialName}”…` : `Search ${f.label.toLowerCase()}…`}
        className={`field-input pl-8 ${compact ? '!h-8 !py-1 !text-sm' : ''}`}
        role="combobox"
        aria-expanded
        aria-controls={`lk-cell-${f.apiName}`}
        aria-label={f.label}
        autoComplete="off"
        onBlur={() => compact && setTimeout(() => !busy.current && onCancel(), 150)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel();
          else if (e.key === 'ArrowDown') {
            e.preventDefault();
            move(1);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            move(-1);
          } else if (e.key === 'Enter' && chosen()) {
            e.preventDefault();
            choose(chosen());
          }
        }}
      />
      {/* Drawn on top of the page so the grid's scroll box doesn't clip it. */}
      <Popover open={!creating} onClose={onCancel} anchor={box} role="none" manageFocus={false} dismiss={false} className="max-h-64 w-72 max-w-[92vw] py-1">
      <ul id={`lk-cell-${f.apiName}`} role="listbox" aria-label={f.label}>
        {allowClear && initialName && (
          <li>
            <button type="button" className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-sm text-red-600 hover:bg-red-50" onMouseDown={(e) => e.preventDefault()} onClick={() => onPick('', '')}>
              <X className="h-3.5 w-3.5" /> Clear
            </button>
          </li>
        )}
        {loading && !results.length && <li className="px-3 py-2 text-sm text-muted">Searching…</li>}
        {!loading && !results.length && <li className="px-3 py-2 text-sm text-muted">No matches</li>}
        {results.map((r, i) => (
          <li key={r.id} role="option" aria-selected={i === active}>
            <button
              type="button"
              className={`w-full px-3 py-1.5 text-left text-sm ${i === active ? 'bg-el-tint' : 'hover:bg-el-tint'}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(r)}
            >
              <div>{r.name || '(no name)'}</div>
              {r.sub && <div className="text-xs text-muted">{r.sub}</div>}
            </button>
          </li>
        ))}
        {create && <CreateOption label={create} active={active === results.length} onClick={() => choose('create')} />}
      </ul>
      </Popover>
      {creating && (
        <Suspense>
          <QuickCreate
            object={f.settings.referenceTo!}
            label={create}
            typed={q}
            onClose={() => {
              busy.current = false;
              setCreating(false);
              input.current?.focus();
            }}
            onCreated={(r) => onPick(r.id, r.name)}
          />
        </Suspense>
      )}
    </div>
  );
}
