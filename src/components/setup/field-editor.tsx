'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Check, Trash2 } from 'lucide-react';
import type { FieldSettings, FilterCondition, PicklistValue } from '@/lib/db/schema';
import { FORMULA_FUNCTIONS } from '@/lib/formula/engine';
import { FIELD_TYPES, INLINE_EDIT_TYPES, type FieldType } from '@/lib/metadata/field-types';
import { checkFormula, createField, deleteField, updateField } from '@/lib/setup/actions';

export interface FieldLite {
  apiName: string;
  label: string;
  type: string;
  settings: FieldSettings;
}

export interface ChildObject {
  apiName: string;
  label: string;
  /** Parent Link fields on the child that point at this object. */
  relationships: { apiName: string; label: string }[];
  fields: FieldLite[];
}

export interface FieldEditorProps {
  objectApi: string;
  objectLabel: string;
  objects: { apiName: string; label: string }[];
  fields: FieldLite[];
  children: ChildObject[];
  initial?: {
    apiName: string;
    label: string;
    type: FieldType;
    required: boolean;
    unique: boolean;
    helpText: string;
    description: string;
    settings: FieldSettings;
    isCustom: boolean;
    isLocked: boolean;
  };
}

const NUMERIC = ['number', 'currency', 'percent'];
const OPS: { v: FilterCondition['operator']; l: string }[] = [
  { v: 'equals', l: 'equals' },
  { v: 'notEquals', l: 'not equal to' },
  { v: 'greaterThan', l: 'greater than' },
  { v: 'lessThan', l: 'less than' },
  { v: 'contains', l: 'contains' },
  { v: 'isBlank', l: 'is blank' },
  { v: 'isNotBlank', l: 'is not blank' },
];

export function FieldEditor(p: FieldEditorProps) {
  const router = useRouter();
  const editing = Boolean(p.initial);
  const [type, setType] = useState<FieldType | null>(p.initial?.type ?? null);
  const [label, setLabel] = useState(p.initial?.label ?? '');
  const [required, setRequired] = useState(p.initial?.required ?? false);
  const [unique, setUnique] = useState(p.initial?.unique ?? false);
  const [helpText, setHelpText] = useState(p.initial?.helpText ?? '');
  const [description, setDescription] = useState(p.initial?.description ?? '');
  const [s, setS] = useState<FieldSettings>(p.initial?.settings ?? {});
  const [addToLayouts, setAddToLayouts] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (patch: Partial<FieldSettings>) => setS((x) => ({ ...x, ...patch }));

  const computed = type === 'formula' || type === 'rollup' || type === 'autonumber';
  const locked = Boolean(p.initial?.isLocked);

  const save = () =>
    start(async () => {
      setError(null);
      if (!type) return setError('Choose a field type');
      const input = { label, required, unique, helpText, description, settings: s };
      const r = editing ? await updateField(p.objectApi, p.initial!.apiName, input) : await createField(p.objectApi, { ...input, type, addToLayouts });
      if (!r.ok) return setError(r.error);
      router.push(`/setup/objects/${p.objectApi}/fields`);
      router.refresh();
    });

  const remove = () =>
    start(async () => {
      if (!confirm(`Delete the field "${p.initial!.label}"? Its values on existing records are no longer shown.`)) return;
      const r = await deleteField(p.objectApi, p.initial!.apiName);
      if (!r.ok) return setError(r.error);
      router.push(`/setup/objects/${p.objectApi}/fields`);
      router.refresh();
    });

  /* Step 1: choose a type */
  if (!type) {
    const groups = [...new Set(FIELD_TYPES.map((t) => t.group))];
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">New Field — choose the data type</h2>
        {groups.map((g) => (
          <section key={g}>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">{g}</h3>
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {FIELD_TYPES.filter((t) => t.group === g).map((t) => {
                const disabled = t.type === 'rollup' && !p.children.length;
                return (
                  <button
                    key={t.type}
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      setType(t.type);
                      setS(defaultsFor(t.type));
                    }}
                    className="card p-3 text-left transition hover:border-el hover:shadow-sm disabled:cursor-not-allowed disabled:opacity-50"
                    title={disabled ? 'Totals need a child object with a Parent Link to this object' : undefined}
                  >
                    <div className="text-sm font-medium">{t.label}</div>
                    <div className="mt-0.5 text-xs text-muted">{t.description}</div>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    );
  }

  const typeInfo = FIELD_TYPES.find((t) => t.type === type)!;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold">{editing ? `Edit ${p.initial!.label}` : 'New Field'}</h2>
        <span className="rounded bg-gray-100 px-2 py-0.5 text-xs">{typeInfo.label}</span>
        {!editing && (
          <button type="button" className="text-xs text-el hover:underline" onClick={() => setType(null)}>
            Change type
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Field Label *</span>
          <input className="field-input" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Vehicle Number" />
          {!editing && label && <span className="mt-1 block font-mono text-xs text-muted">API name: c_{camel(label)}</span>}
          {editing && <span className="mt-1 block font-mono text-xs text-muted">API name: {p.initial!.apiName}</span>}
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Help Text</span>
          <input className="field-input" value={helpText} onChange={(e) => setHelpText(e.target.value)} placeholder="Shown as a tip next to the field" />
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-medium">Description (admins only)</span>
          <input className="field-input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        {!computed && (
          <div className="flex flex-wrap gap-5 sm:col-span-2">
            <label className="inline-flex items-center gap-2 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={required || type === 'masterdetail'} disabled={locked || type === 'masterdetail' || type === 'checkbox'} onChange={(e) => setRequired(e.target.checked)} />
              Required — must have a value to save
            </label>
            {['text', 'email', 'phone', 'number', 'gstin', 'pan'].includes(type) && (
              <label className="inline-flex items-center gap-2 text-sm">
                <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={unique} disabled={locked} onChange={(e) => setUnique(e.target.checked)} />
                Unique — no two records may share a value
              </label>
            )}
          </div>
        )}
      </section>

      <TypeSettings type={type} s={s} set={set} p={p} editing={editing} />

      {INLINE_EDIT_TYPES.has(type) && !computed && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--el-primary)]" checked={s.inlineEdit === true} onChange={(e) => set({ inlineEdit: e.target.checked })} />
          <span>
            Allow in-line editing in lists
            <span className="block text-xs text-muted">People who may edit the record can change this field by double-clicking its cell in a list, without opening the record.</span>
          </span>
        </label>
      )}

      {!editing && (
        <label className="inline-flex items-center gap-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={addToLayouts} onChange={(e) => setAddToLayouts(e.target.checked)} />
          Add this field to all page layouts
        </label>
      )}
      {notice && <p className="text-sm text-emerald-700">{notice}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/setup/objects/${p.objectApi}/fields`} className="btn-secondary">
          Cancel
        </Link>
        <button type="button" className="btn-primary" onClick={save} disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {type === 'formula' && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              start(async () => {
                setError(null);
                setNotice(null);
                const r = await checkFormula(p.objectApi, s.formula || '');
                if (r.ok) setNotice('No syntax errors in the formula.');
                else setError(r.error);
              })
            }
          >
            Check Syntax
          </button>
        )}
        {editing && p.initial!.isCustom && (
          <button type="button" className="btn-danger ml-auto" onClick={remove} disabled={pending}>
            <Trash2 className="h-4 w-4" /> Delete Field
          </button>
        )}
      </div>
    </div>
  );
}

function camel(label: string) {
  const w = label.replace(/[^A-Za-z0-9 ]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  return w.map((x, i) => (i ? x[0].toUpperCase() + x.slice(1).toLowerCase() : x.toLowerCase())).join('');
}

function defaultsFor(type: FieldType): FieldSettings {
  switch (type) {
    case 'text':
      return { length: 255 };
    case 'textarea':
      return { lines: 3 };
    case 'longtext':
    case 'richtext':
      return { length: 32768, lines: 5 };
    case 'number':
      return { scale: 0 };
    case 'currency':
    case 'percent':
      return { scale: 2 };
    case 'picklist':
    case 'multipicklist':
      return { values: [{ value: '' }] };
    case 'formula':
      return { returnType: 'number', formula: '', scale: 2 };
    case 'autonumber':
      return { displayFormat: '{0000}', startingNumber: 1 };
    case 'rollup':
      return { rollup: { childObject: '', relationshipField: '', operation: 'count' } };
    case 'lookup':
    case 'masterdetail':
      return { referenceTo: '' };
    default:
      return {};
  }
}

function TypeSettings({
  type,
  s,
  set,
  p,
  editing,
}: {
  type: FieldType;
  s: FieldSettings;
  set: (x: Partial<FieldSettings>) => void;
  p: FieldEditorProps;
  editing: boolean;
}) {
  const num = (k: keyof FieldSettings, label: string, min: number, max: number) => (
    <label className="block">
      <span className="mb-1 block text-xs font-medium">{label}</span>
      <input type="number" min={min} max={max} className="field-input" value={(s[k] as number | undefined) ?? ''} onChange={(e) => set({ [k]: e.target.value === '' ? undefined : Number(e.target.value) })} />
    </label>
  );

  switch (type) {
    case 'text':
    case 'encrypted':
      return <section className="card grid gap-4 p-5 sm:grid-cols-3">{num('length', 'Maximum length', 1, type === 'encrypted' ? 175 : 255)}</section>;
    case 'textarea':
      return <section className="card grid gap-4 p-5 sm:grid-cols-3">{num('lines', 'Visible lines', 2, 10)}</section>;
    case 'longtext':
    case 'richtext':
      return (
        <section className="card grid gap-4 p-5 sm:grid-cols-3">
          {num('length', 'Maximum length', 256, 131072)}
          {num('lines', 'Visible lines', 2, 50)}
        </section>
      );
    case 'number':
    case 'currency':
    case 'percent':
      return (
        <section className="card grid gap-4 p-5 sm:grid-cols-3">
          {num('scale', 'Decimal places', 0, type === 'currency' ? 4 : 8)}
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Default value</span>
            <input type="number" className="field-input" value={(s.defaultValue as number | undefined) ?? ''} onChange={(e) => set({ defaultValue: e.target.value === '' ? undefined : Number(e.target.value) })} />
          </label>
        </section>
      );
    case 'checkbox':
      return (
        <section className="card p-5">
          <label className="inline-flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={Boolean(s.defaultValue)} onChange={(e) => set({ defaultValue: e.target.checked })} />
            Ticked by default
          </label>
        </section>
      );
    case 'picklist':
    case 'multipicklist':
      return <PicklistSettings s={s} set={set} p={p} type={type} />;
    case 'lookup':
    case 'masterdetail':
      return (
        <section className="card grid gap-4 p-5 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Links to *</span>
            <select className="field-input" value={s.referenceTo || ''} disabled={editing} onChange={(e) => set({ referenceTo: e.target.value })}>
              <option value="">Choose an object…</option>
              {type === 'lookup' && <option value="User">User</option>}
              {p.objects.map((o) => (
                <option key={o.apiName} value={o.apiName}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Related list name on the linked record</span>
            <input className="field-input" value={s.relationshipLabel || ''} placeholder={p.objectLabel + 's'} onChange={(e) => set({ relationshipLabel: e.target.value })} />
          </label>
          {type === 'masterdetail' && (
            <p className="text-xs text-muted sm:col-span-2">
              A Parent Link makes each {p.objectLabel.toLowerCase()} belong to its parent: it is always required, it is deleted with the parent, and the parent can total its children.
            </p>
          )}
        </section>
      );
    case 'autonumber':
      return (
        <section className="card grid gap-4 p-5 sm:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Display format *</span>
            <input className="field-input font-mono" value={s.displayFormat || ''} onChange={(e) => set({ displayFormat: e.target.value })} placeholder="WR-{YYYY}-{0000}" />
          </label>
          {!editing && num('startingNumber', 'Starting number', 0, 1e9)}
          <p className="text-xs text-muted sm:col-span-3">{'{0000}'} is the running number (zeros set the width). {'{YYYY}'}, {'{YY}'} and {'{MM}'} insert the date.</p>
        </section>
      );
    case 'formula':
      return <FormulaSettings s={s} set={set} p={p} />;
    case 'rollup':
      return <RollupSettings s={s} set={set} p={p} editing={editing} />;
    default:
      return null;
  }
}

function PicklistSettings({ s, set, p, type }: { s: FieldSettings; set: (x: Partial<FieldSettings>) => void; p: FieldEditorProps; type: FieldType }) {
  const values = s.values || [];
  const [bulk, setBulk] = useState('');
  const update = (i: number, patch: Partial<PicklistValue>) => set({ values: values.map((v, j) => (j === i ? { ...v, ...patch } : patch.isDefault ? { ...v, isDefault: false } : v)) });
  const move = (i: number, d: number) => {
    const next = [...values];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x);
    set({ values: next });
  };
  const controllers = p.fields.filter((f) => (f.type === 'picklist' || f.type === 'checkbox') && f.apiName !== p.initial?.apiName);
  const ctl = p.fields.find((f) => f.apiName === s.controllingField);
  const ctlValues = ctl ? (ctl.type === 'checkbox' ? ['true', 'false'] : (ctl.settings.values || []).map((v) => v.value)) : [];
  const active = values.filter((v) => v.value.trim());

  return (
    <section className="card space-y-4 p-5">
      <div className="flex items-center justify-between">
        <h3 className="font-semibold">Dropdown values</h3>
        <span className="text-xs text-muted">Inactive values stay on old records but can&apos;t be chosen.</span>
      </div>
      <ul className="space-y-1.5">
        {values.map((v, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2">
            <input className="field-input max-w-xs" value={v.value} placeholder="Value" aria-label={`Value ${i + 1}`} onChange={(e) => update(i, { value: e.target.value })} />
            <input type="color" className="h-9 w-9 cursor-pointer rounded border border-line" value={v.color || '#94a3b8'} onChange={(e) => update(i, { color: e.target.value })} title="Colour" aria-label={`Colour of ${v.value || `value ${i + 1}`}`} />
            {type === 'picklist' && (
              <label className="inline-flex items-center gap-1 text-xs">
                <input type="radio" name="default" checked={Boolean(v.isDefault)} onChange={() => update(i, { isDefault: true })} /> Default
              </label>
            )}
            <label className="inline-flex items-center gap-1 text-xs">
              <input type="checkbox" checked={v.isActive !== false} onChange={(e) => update(i, { isActive: e.target.checked })} /> Active
            </label>
            <button type="button" className="btn-ghost !p-1.5" disabled={i === 0} onClick={() => move(i, -1)} aria-label="Move up">
              <ArrowUp className="h-4 w-4" />
            </button>
            <button type="button" className="btn-ghost !p-1.5" disabled={i === values.length - 1} onClick={() => move(i, 1)} aria-label="Move down">
              <ArrowDown className="h-4 w-4" />
            </button>
            <button type="button" className="btn-ghost !p-1.5 !text-red-600" onClick={() => set({ values: values.filter((_, j) => j !== i) })} aria-label="Remove">
              <Trash2 className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary" onClick={() => set({ values: [...values, { value: '' }] })}>
          + Add value
        </button>
        <textarea className="field-input max-w-sm" rows={1} value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder="Or paste many, one per line" aria-label="Paste many values, one per line" />
        {bulk.trim() && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              const add = bulk
                .split(/\r?\n/)
                .map((x) => x.trim())
                .filter(Boolean)
                .map((value) => ({ value }));
              set({ values: [...values.filter((v) => v.value.trim()), ...add] });
              setBulk('');
            }}
          >
            Add these
          </button>
        )}
      </div>

      {type === 'picklist' && (
        <div className="border-t border-line pt-4">
          <h3 className="font-semibold">Dependent dropdown</h3>
          <p className="mb-2 text-xs text-muted">Limit this dropdown&apos;s values by the value of another field, e.g. City by State.</p>
          <select className="field-input max-w-xs" value={s.controllingField || ''} onChange={(e) => set({ controllingField: e.target.value || undefined, dependencies: {} })} aria-label="Controlling field">
            <option value="">Not dependent</option>
            {controllers.map((f) => (
              <option key={f.apiName} value={f.apiName}>
                Controlled by {f.label}
              </option>
            ))}
          </select>
          {ctl && (
            <div className="mt-3 overflow-x-auto">
              <table className="text-xs">
                <thead>
                  <tr>
                    <th className="px-2 py-1 text-left">{ctl.label} →</th>
                    {ctlValues.map((cv) => (
                      <th key={cv} className="whitespace-nowrap px-2 py-1">
                        {ctl.type === 'checkbox' ? (cv === 'true' ? 'Ticked' : 'Not ticked') : cv}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {active.map((v) => (
                    <tr key={v.value} className="border-t border-line">
                      <td className="px-2 py-1 font-medium">{v.value}</td>
                      {ctlValues.map((cv) => {
                        const list = s.dependencies?.[cv] || [];
                        const on = list.includes(v.value);
                        return (
                          <td key={cv} className="px-2 py-1 text-center">
                            <input
                              type="checkbox"
                              aria-label={`${v.value} when ${cv}`}
                              checked={on}
                              onChange={() => set({ dependencies: { ...(s.dependencies || {}), [cv]: on ? list.filter((x) => x !== v.value) : [...list, v.value] } })}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function FormulaSettings({ s, set, p }: { s: FieldSettings; set: (x: Partial<FieldSettings>) => void; p: FieldEditorProps }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [fn, setFn] = useState('');
  const insert = (text: string) => {
    const el = ref.current;
    const cur = s.formula || '';
    const at = el ? el.selectionStart : cur.length;
    const next = cur.slice(0, at) + text + cur.slice(el ? el.selectionEnd : at);
    set({ formula: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(at + text.length, at + text.length);
    });
  };
  const fnInfo = FORMULA_FUNCTIONS.find((f) => f.name === fn);
  return (
    <section className="card space-y-4 p-5">
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Result type</span>
          <select className="field-input" value={s.returnType || 'text'} onChange={(e) => set({ returnType: e.target.value })}>
            {['text', 'number', 'currency', 'percent', 'date', 'checkbox'].map((t) => (
              <option key={t} value={t}>
                {t === 'checkbox' ? 'Checkbox (true/false)' : t[0].toUpperCase() + t.slice(1)}
              </option>
            ))}
          </select>
        </label>
        {NUMERIC.includes(s.returnType || '') && (
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Decimal places</span>
            <input type="number" min={0} max={8} className="field-input" value={s.scale ?? 2} onChange={(e) => set({ scale: Number(e.target.value) })} />
          </label>
        )}
      </div>
      <FormulaBox value={s.formula || ''} onChange={(v) => set({ formula: v })} textareaRef={ref} />
      <div className="flex flex-wrap gap-2">
        <select className="field-input max-w-xs" value="" onChange={(e) => e.target.value && insert(e.target.value)} aria-label="Insert field">
          <option value="">Insert field…</option>
          {p.fields.map((f) => (
            <option key={f.apiName} value={f.apiName}>
              {f.label} ({f.apiName})
            </option>
          ))}
          <option value="$Org.State">Company: State</option>
          <option value="$User.Name">Current user: Name</option>
        </select>
        <select className="field-input max-w-xs" value={fn} onChange={(e) => setFn(e.target.value)} aria-label="Function">
          <option value="">Insert function…</option>
          {FORMULA_FUNCTIONS.map((f) => (
            <option key={f.name} value={f.name}>
              {f.group}: {f.name}
            </option>
          ))}
        </select>
        {fnInfo && (
          <button type="button" className="btn-secondary" onClick={() => insert(fnInfo.syntax.replace(/\(.*\)/, '()').replace('()', '('))}>
            Insert {fnInfo.name}
          </button>
        )}
      </div>
      {fnInfo && (
        <p className="text-xs text-muted">
          <span className="font-mono text-ink">{fnInfo.syntax}</span> — {fnInfo.help}
        </p>
      )}
    </section>
  );
}

export function FormulaBox({ value, onChange, textareaRef, placeholder }: { value: string; onChange: (v: string) => void; textareaRef?: React.RefObject<HTMLTextAreaElement | null>; placeholder?: string }) {
  return (
    <textarea
      ref={textareaRef}
      className="field-input min-h-28 font-mono text-[13px]"
      spellCheck={false}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder || 'e.g. IF(amount > 100000, "Large", "Standard")'}
    />
  );
}

function RollupSettings({ s, set, p, editing }: { s: FieldSettings; set: (x: Partial<FieldSettings>) => void; p: FieldEditorProps; editing: boolean }) {
  const r = s.rollup || { childObject: '', relationshipField: '', operation: 'count' as const };
  const child = p.children.find((c) => c.apiName === r.childObject);
  const totalable = useMemo(
    () => (child?.fields || []).filter((f) => NUMERIC.includes(f.type) || f.type === 'date' || (f.type === 'formula' && NUMERIC.includes(String(f.settings.returnType)))),
    [child],
  );
  const upd = (patch: Partial<typeof r>) => set({ rollup: { ...r, ...patch } });
  const filters = r.filters || [];
  return (
    <section className="card space-y-4 p-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Child object *</span>
          <select
            className="field-input"
            value={r.childObject && r.relationshipField ? `${r.childObject}.${r.relationshipField}` : ''}
            disabled={editing}
            onChange={(e) => {
              const [childObject, relationshipField] = e.target.value.split('.');
              upd({ childObject, relationshipField, field: undefined, filters: [] });
            }}
          >
            <option value="">Choose…</option>
            {p.children.flatMap((c) =>
              c.relationships.map((rel) => (
                <option key={`${c.apiName}.${rel.apiName}`} value={`${c.apiName}.${rel.apiName}`}>
                  {c.label} (by {rel.label})
                </option>
              )),
            )}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Calculation</span>
          <select className="field-input" value={r.operation} onChange={(e) => upd({ operation: e.target.value as 'count' })}>
            <option value="count">Count of records</option>
            <option value="sum">Sum</option>
            <option value="min">Minimum</option>
            <option value="max">Maximum</option>
          </select>
        </label>
        {r.operation !== 'count' && (
          <label className="block">
            <span className="mb-1 block text-xs font-medium">Field to total *</span>
            <select className="field-input" value={r.field || ''} onChange={(e) => upd({ field: e.target.value })}>
              <option value="">Choose…</option>
              {totalable.map((f) => (
                <option key={f.apiName} value={f.apiName}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {child && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Only include child records where</h3>
          {filters.map((f, i) => (
            <div key={i} className="mb-2 flex flex-wrap gap-2">
              <select className="field-input max-w-[12rem]" value={f.field} onChange={(e) => upd({ filters: filters.map((x, j) => (j === i ? { ...x, field: e.target.value } : x)) })} aria-label={`Condition ${i + 1}: field`}>
                {child.fields.map((cf) => (
                  <option key={cf.apiName} value={cf.apiName}>
                    {cf.label}
                  </option>
                ))}
              </select>
              <select className="field-input max-w-[10rem]" value={f.operator} onChange={(e) => upd({ filters: filters.map((x, j) => (j === i ? { ...x, operator: e.target.value as FilterCondition['operator'] } : x)) })} aria-label={`Condition ${i + 1}: operator`}>
                {OPS.map((o) => (
                  <option key={o.v} value={o.v}>
                    {o.l}
                  </option>
                ))}
              </select>
              {!['isBlank', 'isNotBlank'].includes(f.operator) && (
                <input className="field-input max-w-[12rem]" value={f.value || ''} onChange={(e) => upd({ filters: filters.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} aria-label={`Condition ${i + 1}: value`} />
              )}
              <button type="button" className="btn-ghost !text-red-600" onClick={() => upd({ filters: filters.filter((_, j) => j !== i) })}>
                Remove
              </button>
            </div>
          ))}
          <button type="button" className="btn-secondary" onClick={() => upd({ filters: [...filters, { field: child.fields[0]?.apiName || 'name', operator: 'equals', value: '' }] })}>
            + Add condition
          </button>
          {!filters.length && (
            <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted">
              <Check className="h-3 w-3" /> All child records are included.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
