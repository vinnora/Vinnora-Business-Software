'use client';

import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import { createContext, lazy, startTransition, Suspense, useActionState, useContext, useEffect, useRef, useState } from 'react';
import { Info, Plus, Search, X } from 'lucide-react';
import { focusField, MessageBar, Toasts, type MessageItem, type ToastItem } from '@/components/ui/messages';
import { Popover } from '@/components/ui/popover';
import { newRequestKey, NO_ANSWER } from '@/components/ui/use-once';
import { saveRecordAction, type SaveState } from '@/lib/data/actions';
import { STATES } from '@/lib/india';
import { COPY_RULES } from '@/lib/metadata/field-rules';
import { phoneFields } from '@/lib/data/phone-fields';
import { formInput } from '@/lib/data/form-input';
import { formFields, keepChanges, openedFields } from '@/lib/data/form-diff';
import type { SaveMessage } from '@/lib/data/records';
import { useLookup, type LookupMatch } from './use-lookup';

// On demand: most visits to a form never open it (and it uses the inputs below).
const QuickCreate = lazy(() => import('./quick-create').then((m) => ({ default: m.QuickCreate })));

/** Start of the inputs' ids: different for a form shown over another one. */
export const FieldIds = createContext('fld-');

export interface FormField {
  apiName: string;
  label: string;
  type: string;
  required: boolean;
  editable: boolean;
  helpText?: string | null;
  settings: {
    length?: number;
    scale?: number;
    lines?: number;
    referenceTo?: string;
    values?: { value: string; label?: string; isActive?: boolean }[];
    controllingField?: string;
    dependencies?: Record<string, string[]>;
    /** New records only: the value a dropdown starts with, or 'true' for a box that starts ticked. */
    defaultValue?: string;
  };
  /** New records only: a required dropdown with no default starts on its first value. */
  prefillFirst?: boolean;
}

export interface FormSection {
  id: string;
  label: string;
  columns: 1 | 2;
  fields: FormField[][];
}

/** Record forms on screen now (the record page can show one over another). */
let formsOpen = 0;

export function RecordForm({
  app,
  object,
  objectLabel,
  id,
  sections: layoutSections,
  values,
  refNames,
  returnTo,
  cancelHref,
  recordTypeId,
  inline,
}: {
  app: string;
  object: string;
  objectLabel: string;
  id: string | null;
  sections: FormSection[];
  values: Record<string, unknown>;
  refNames: Record<string, string>;
  returnTo?: string;
  cancelHref: string;
  recordTypeId?: string | null;
  /** Shown in place of the details on the record page: the Save bar stays inside its column. */
  inline?: boolean;
}) {
  // Sent with a new record, and the same until it is saved: sending the form again never makes two.
  const requestKey = useRef<string | null>(null);
  const [state, action, pending] = useActionState<SaveState, FormData>(async (prev, fd) => {
    if (!id) fd.set('requestKey', (requestKey.current ??= newRequestKey()));
    try {
      return await saveRecordAction(prev, fd);
    } catch (e) {
      try {
        unstable_rethrow(e);
      } catch (next) {
        // Saved, and on to the next page: whatever this form sends after this is another record.
        requestKey.current = null;
        throw next;
      }
      return { error: NO_ANSWER, values: formInput(fd) };
    }
  }, undefined);
  // Fields that are not on the page layout but need attention join the form.
  const onLayout = new Set(layoutSections.flatMap((s) => s.fields.flat()).map((f) => f.apiName));
  const extra = (state?.extra ?? []).filter((f) => !onLayout.has(f.apiName));
  const sections = extra.length ? [...layoutSections.slice(0, 1), { id: 'extra', label: 'Also needed', columns: 2 as const, fields: [extra.filter((_, i) => i % 2 === 0), extra.filter((_, i) => i % 2 === 1)] }, ...layoutSections.slice(1)] : layoutSections;
  const current = startValues(sections.flatMap((s) => s.fields.flat()), { ...values, ...(state?.values || {}) }, !id && !state);
  const errors = state?.fieldErrors || {};
  // Phones start with the few fields that matter; the others wait under "More details", and come out by
  // themselves when one of them needs attention. They are in the form all along, so their defaults are saved.
  const allFields = sections.flatMap((s) => rowMajor(s.fields));
  const first = phoneFields(object, allFields, values);
  for (const f of extra) first.add(f.apiName);
  const waiting = allFields.filter((f) => f.editable && f.type !== 'spacer' && !first.has(f.apiName));
  const [more, setMore] = useState(false);
  const unfolded = more || waiting.some((f) => errors[f.apiName]);
  // Values of controlling dropdowns, so dependent dropdowns can filter as the user changes them.
  const [live, setLive] = useState<Record<string, string>>({});
  const errorRef = useRef<HTMLDivElement>(null);

  // Error messages: alert rules choose a bar pinned at the top or a toast; other errors use the bar.
  const labelOf = new Map(sections.flatMap((s) => s.fields.flat()).map((f) => [f.apiName, f.label]));
  const messages: SaveMessage[] = state?.messages?.length ? state.messages : state?.error && !state.duplicates ? [{ text: state.error, display: 'banner' }] : [];
  const barItems: MessageItem[] = messages
    .filter((m) => m.display === 'banner')
    .map((m, i) => ({ id: String(i), text: m.text, field: m.field && labelOf.has(m.field) ? m.field : undefined, fieldLabel: m.field ? labelOf.get(m.field) : undefined }));
  // Errors of fields that can't be changed on this form are told in words.
  for (const [k, text] of Object.entries(errors)) if (!labelOf.has(k) && !messages.some((m) => m.text === text)) barItems.push({ id: k, text });
  // Toasts come from the latest save attempt; closing one only hides it for that attempt.
  const [dismissed, setDismissed] = useState<{ for: SaveState; ids: string[] }>({ for: undefined, ids: [] });
  const hidden = dismissed.for === state ? dismissed.ids : [];
  const toasts: ToastItem[] = messages
    .map((m, i) => ({ m, id: String(i) }))
    .filter(({ m, id }) => m.display === 'toast' && !hidden.includes(id))
    .map(({ m, id }) => ({ id, text: m.text, tone: 'error', field: m.field, fieldLabel: m.field ? labelOf.get(m.field) : undefined }));
  const closeToast = (tid: string) => setDismissed((d) => ({ for: state, ids: [...(d.for === state ? d.ids : []), tid] }));

  useEffect(() => {
    if (!state?.error) return;
    // Bring the message bar into view; with only toasts, jump to the first highlighted field.
    if (errorRef.current) errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else {
      const first = Object.keys(state.fieldErrors || {})[0];
      if (first) focusField(first);
    }
  }, [state]);

  // The values the form opened with: only changed fields are sent, so a change someone else saved in
  // the meantime to another field stays. After a clash, the other person's value becomes the base, so
  // saving again is a deliberate choice.
  const formRef = useRef<HTMLFormElement>(null);
  const opened = useRef<Record<string, string[]> | null>(null);
  useEffect(() => {
    if (formRef.current) opened.current = openedFields(formRef.current);
  }, []);
  useEffect(() => {
    if (state?.theirs && opened.current) Object.assign(opened.current, state.theirs);
  }, [state]);

  // Tells the phone tab bar and the mascot to make room for the Save bar. Not a CSS :has() rule: Next keeps
  // earlier pages in the document, hidden, and only effects are undone when this form is one of them.
  useEffect(() => {
    const root = document.documentElement;
    formsOpen++;
    root.toggleAttribute('data-form-open', true);
    return () => {
      formsOpen--;
      root.toggleAttribute('data-form-open', formsOpen > 0);
    };
  }, []);

  // Ask before typed values are lost: closing the tab, or following a link.
  useEffect(() => {
    if (pending) return;
    const unsaved = () => {
      if (!formRef.current || !opened.current) return false;
      const base = opened.current;
      const now = formFields(new FormData(formRef.current));
      return Object.keys(now).some((k) => JSON.stringify(now[k]) !== JSON.stringify(base[k]));
    };
    const onUnload = (e: BeforeUnloadEvent) => {
      if (unsaved()) e.preventDefault();
    };
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download') || a.getAttribute('href')?.startsWith('#') || a.hasAttribute('data-discard')) return;
      if (unsaved() && !window.confirm('Leave without saving? What you typed will be lost.')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('beforeunload', onUnload);
    // Capture: before the link's own click handler starts the navigation.
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      document.removeEventListener('click', onClick, true);
    };
  }, [pending]);

  const actions = (
    <>
      <Link href={cancelHref} replace scroll={!inline} data-discard className="btn-secondary phone:flex-1 phone:!py-3">
        Cancel
      </Link>
      {!id && (
        <button name="saveAndNew" value="1" className="btn-secondary phone:hidden" disabled={pending}>
          Save &amp; New
        </button>
      )}
      <button className="btn-primary phone:flex-[2] phone:!py-3" disabled={pending}>
        {pending ? 'Saving…' : `Save ${objectLabel}`}
      </button>
    </>
  );

  return (
    <form
      ref={formRef}
      // Submit through onSubmit rather than `action`, so React doesn't reset the form after a failed
      // save (a reset would clear dropdowns the user had already chosen).
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
        if (id && opened.current) keepChanges(fd, opened.current);
        startTransition(() => action(fd));
      }}
      onChange={syncCopies}
      className={`${inline ? 'space-y-4' : 'space-y-5'} phone:space-y-4`}
      noValidate
    >
      <input type="hidden" name="app" value={app} />
      <input type="hidden" name="object" value={object} />
      <input type="hidden" name="id" value={id || ''} />
      {returnTo && <input type="hidden" name="returnTo" value={returnTo} />}
      {recordTypeId && <input type="hidden" name="recordTypeId" value={recordTypeId} />}

      {state?.duplicates && (
        <div ref={errorRef} role="alert" className="sticky top-[calc(var(--shell-h,0px)+0.5rem)] z-30 scroll-mt-[calc(var(--shell-h,0px)+1rem)] rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 shadow-md">
          <p className="font-semibold">{state.canOverride ? 'Possible duplicate' : 'Duplicate found'}</p>
          <p className="mt-0.5">{state.error}</p>
          <ul className="mt-1 list-disc pl-5">
            {state.duplicates.map((d) => (
              <li key={d.id}>
                {d.canView ? (
                  <Link href={`/app/${app}/${object}/${d.id}`} target="_blank" className="font-medium underline">
                    {d.name || '(no name)'}
                  </Link>
                ) : (
                  d.name
                )}
              </li>
            ))}
          </ul>
          {state.canOverride && (
            <button name="allowDuplicates" value="1" className="btn-secondary mt-2 !py-1" disabled={pending}>
              Save anyway
            </button>
          )}
        </div>
      )}

      {barItems.length > 0 && (
        <div ref={errorRef} className="sticky top-[calc(var(--shell-h,0px)+0.5rem)] z-30 scroll-mt-[calc(var(--shell-h,0px)+1rem)]">
          <MessageBar tone="error" title="Couldn't save" items={barItems} />
        </div>
      )}
      <Toasts items={toasts} onClose={closeToast} />

      {sections.map((s, n) => (
        <section
          key={s.id}
          // Folded on a phone: just the first fields, without the cards and headings around them.
          className={`card overflow-hidden ${unfolded ? (s.fields.flat().some((f) => f.editable) ? '' : 'phone:hidden') : s.fields.flat().some((f) => first.has(f.apiName)) ? 'phone:overflow-visible phone:rounded-none phone:border-0 phone:bg-transparent' : 'phone:hidden'}`}
        >
          <h2 className={`border-b border-line bg-el-tint/60 px-5 py-2.5 text-sm font-semibold text-el-dark phone:px-4 ${unfolded ? '' : 'phone:hidden'}`}>{s.label}</h2>
          {/* Row by row across the columns, so fields side by side line up and no column leaves a gap. */}
          <div className={`grid items-start gap-x-8 gap-y-4 p-5 ${s.columns === 2 ? 'md:grid-cols-2' : ''} ${unfolded ? 'phone:p-4' : 'phone:p-0'}`}>
            {rowMajor(s.fields).map((f) => (
              <FieldInput
                key={f.apiName}
                offPhone={!f.editable || !(unfolded || first.has(f.apiName))}
                field={f}
                value={current[f.apiName]}
                refName={refNames[f.apiName]}
                error={errors[f.apiName]}
                controllingValue={f.settings.controllingField ? (live[f.settings.controllingField] ?? String(current[f.settings.controllingField] ?? '')) : undefined}
                onChangeValue={(v) => setLive((l) => ({ ...l, [f.apiName]: v }))}
              />
            ))}
          </div>
          {/* In place on the record page: Cancel and Save are the foot of the last details card. */}
          {inline && n === sections.length - 1 && <div className="flex flex-wrap items-center justify-center gap-2 border-t border-line bg-gray-50 px-5 py-3 phone:hidden">{actions}</div>}
        </section>
      ))}

      {waiting.length > 0 && !unfolded && (
        <button type="button" className="btn-secondary w-full !py-3 desk:hidden" onClick={() => setMore(true)}>
          <Plus className="h-4 w-4" /> More details
        </button>
      )}

      <div className={`sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-white/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 phone:flex-nowrap phone:pb-[calc(0.75rem+env(safe-area-inset-bottom))] ${inline ? 'desk:hidden' : ''}`}>{actions}</div>
    </form>
  );
}

/** A section's fields row by row across its columns (same as rowMajor in lib/data/layout-view). */
function rowMajor<T>(cols: T[][]): T[] {
  const out: T[] = [];
  const rows = Math.max(0, ...cols.map((c) => c.length));
  for (let r = 0; r < rows; r++) for (const c of cols) if (c[r] !== undefined) out.push(c[r]);
  return out;
}

const isEmpty = (v: unknown) => v === undefined || v === null || v === '';

/**
 * What the form starts with. New records: boxes start ticked where that is their default (an unticked one
 * is sent as such, so the server can't tell it was never touched), and dropdowns start on their default value, or a required one on
 * its first value. Controlling dropdowns are filled before the ones that depend on them.
 */
export function startValues(fields: FormField[], values: Record<string, unknown>, isNew: boolean): Record<string, unknown> {
  const current = { ...values };
  // Also for a box that joins the form after a failed save; one that was there has its answer in `values`.
  for (const f of fields) if (f.type === 'checkbox' && f.settings.defaultValue === 'true' && current[f.apiName] === undefined) current[f.apiName] = true;
  if (!isNew) return current;
  for (const dependent of [false, true]) {
    for (const f of fields) {
      if (f.type !== 'picklist' || Boolean(f.settings.controllingField) !== dependent || !isEmpty(current[f.apiName])) continue;
      const v = initialPick(f, f.settings.controllingField ? String(current[f.settings.controllingField] ?? '') : undefined);
      if (v) current[f.apiName] = v;
    }
  }
  return current;
}

/** Active dropdown values, narrowed by the controlling dropdown's value when the field depends on one. */
function pickOptions(f: FormField, controllingValue: string | undefined, keep = '') {
  let opts = (f.settings.values || []).filter((v) => v.isActive !== false || v.value === keep);
  if (f.settings.controllingField && f.settings.dependencies && controllingValue !== undefined) {
    const allowed = f.settings.dependencies[controllingValue];
    if (allowed) opts = opts.filter((o) => allowed.includes(o.value) || o.value === keep);
  }
  return opts;
}

/** The value a dropdown starts with on a new record: its default, else (when required) its first value. */
function initialPick(f: FormField, controllingValue: string | undefined): string {
  const opts = pickOptions(f, controllingValue);
  const def = f.settings.defaultValue;
  if (def && opts.some((o) => o.value === def)) return def;
  return f.prefillFirst ? (opts[0]?.value ?? '') : '';
}

/**
 * Copy boxes: ticking "Mobile is on WhatsApp" or "Shipping same as Billing" copies the source fields
 * to the target fields, and while it stays ticked, edits to a source follow. Unticking leaves the
 * targets as they are; typing a different value in a target unticks the box, since it no longer holds.
 */
export function syncCopies(e: React.FormEvent<HTMLFormElement>) {
  const form = e.currentTarget;
  const el = e.target as HTMLInputElement;
  const changed = el.name?.startsWith('f:') ? el.name.slice(2) : '';
  if (!changed) return;
  const input = (api: string) => {
    const x = form.elements.namedItem(`f:${api}`);
    return x instanceof HTMLInputElement || x instanceof HTMLTextAreaElement || x instanceof HTMLSelectElement ? x : null;
  };
  const copy = (src: string, target: string) => {
    const from = input(src);
    const to = input(target);
    if (!from || !to || to.disabled || to.value === from.value) return;
    if (to instanceof HTMLSelectElement && from.value && ![...to.options].some((o) => o.value === from.value)) return;
    to.value = from.value;
  };
  for (const rule of COPY_RULES) {
    const box = input(rule.when);
    if (!(box instanceof HTMLInputElement) || box.type !== 'checkbox') continue;
    if (changed === rule.when) {
      if (box.checked) for (const [src, target] of rule.pairs) copy(src, target);
    } else if (box.checked) {
      const pair = rule.pairs.find(([src]) => src === changed);
      if (pair) copy(pair[0], pair[1]);
      else if (rule.pairs.some(([, target]) => target === changed)) box.checked = false;
    }
  }
}

/** Typing a GSTIN fills an empty State and Place of Supply from its first two digits (e.g. 33 → Tamil Nadu). */
function fillStateFromGstin(e: React.ChangeEvent<HTMLInputElement>) {
  const code = e.target.value.trim().slice(0, 2);
  const st = /^\d{2}$/.test(code) ? STATES.find((x) => x.code === code) : undefined;
  const form = e.target.form;
  if (!st || !form) return;
  for (const name of ['f:billingState', 'f:placeOfSupply']) {
    const el = form.elements.namedItem(name);
    if (el instanceof HTMLSelectElement && !el.value && [...el.options].some((o) => o.value === st.name)) {
      el.value = st.name;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
}

function Label({ f, htmlFor }: { f: FormField; htmlFor: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1 flex items-center gap-1 text-xs font-medium text-gray-700 phone:text-sm">
      {f.required && <span className="text-red-500" aria-hidden>*</span>}
      {f.label}
      {f.helpText && (
        <span title={f.helpText} className="text-gray-400">
          <Info className="h-3.5 w-3.5" aria-label={f.helpText} />
        </span>
      )}
    </label>
  );
}

export function FieldInput({
  field: f,
  value,
  refName,
  error,
  controllingValue,
  onChangeValue,
  offPhone,
}: {
  field: FormField;
  value: unknown;
  refName?: string;
  error?: string;
  controllingValue?: string;
  onChangeValue: (v: string) => void;
  /** Left out of a phone's form (still sent with it). */
  offPhone?: boolean;
}) {
  const wrap = offPhone ? 'phone:hidden' : undefined;
  const id = useContext(FieldIds) + f.apiName;
  const name = `f:${f.apiName}`;
  const str = value === null || value === undefined ? '' : String(value);
  const cls = `field-input ${error ? '!border-red-400 !ring-red-100' : ''}`;
  const describedBy = error ? `${id}-err` : undefined;
  const common = { id, name, 'aria-invalid': Boolean(error), 'aria-describedby': describedBy, disabled: !f.editable };

  // The empty cell beside Salutation on person records.
  if (f.type === 'spacer') return <div aria-hidden className="hidden md:block phone:hidden" />;
  let input: React.ReactNode;
  switch (f.type) {
    case 'checkbox':
      return (
        <div className={wrap}>
          <input type="hidden" name={`cb:${f.apiName}`} value="1" />
          <label className="inline-flex items-center gap-2 pt-5 text-sm phone:w-full phone:py-2 phone:text-base">
            <input type="checkbox" {...common} value="true" defaultChecked={value === true || value === 'true'} className="h-4 w-4 accent-[var(--el-primary)]" />
            {f.label}
          </label>
          {error && <p id={`${id}-err`} className="mt-1 text-xs text-red-600">{error}</p>}
        </div>
      );
    case 'textarea':
    case 'longtext':
    case 'richtext':
      input = <textarea {...common} rows={f.settings.lines || (f.type === 'textarea' ? 2 : 4)} defaultValue={str} className={cls} />;
      break;
    case 'number':
    case 'currency':
    case 'percent':
      input = (
        <div className="relative">
          {f.type === 'currency' && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted">₹</span>}
          <input {...common} type="number" inputMode="decimal" step={f.settings.scale ? 1 / 10 ** f.settings.scale : f.type === 'currency' ? '0.01' : 'any'} defaultValue={str} className={`${cls} tabular-nums ${f.type === 'currency' ? 'pl-7' : ''} ${f.type === 'percent' ? 'pr-8' : ''}`} />
          {f.type === 'percent' && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted">%</span>}
        </div>
      );
      break;
    case 'date':
      input = <input {...common} type="date" defaultValue={str.slice(0, 10)} className={cls} />;
      break;
    case 'datetime':
      input = <input {...common} type="datetime-local" defaultValue={str ? toLocalInput(str) : ''} className={cls} />;
      break;
    case 'time':
      input = <input {...common} type="time" defaultValue={str} className={cls} />;
      break;
    case 'email':
      input = <input {...common} type="email" autoComplete="off" defaultValue={str} className={cls} />;
      break;
    case 'phone':
      input = <input {...common} type="tel" inputMode="tel" placeholder="+91 98765 43210" defaultValue={str} className={cls} />;
      break;
    case 'url':
      input = <input {...common} type="url" inputMode="url" placeholder="www.example.in" defaultValue={str} className={cls} />;
      break;
    case 'gstin':
      input = <input {...common} maxLength={15} placeholder="27ABCDE1234F1Z5" defaultValue={str} onChange={fillStateFromGstin} className={`${cls} font-mono uppercase tracking-wide`} />;
      break;
    case 'pan':
      input = <input {...common} maxLength={10} placeholder="ABCDE1234F" defaultValue={str} className={`${cls} font-mono uppercase tracking-wide`} />;
      break;
    case 'pincode':
      input = <input {...common} inputMode="numeric" maxLength={6} pattern="[1-9][0-9]{5}" placeholder="400001" defaultValue={str} className={cls} />;
      break;
    case 'encrypted':
      input = <input {...common} type="text" autoComplete="off" placeholder={str ? 'Leave as is to keep the saved value' : ''} defaultValue={str} className={`${cls} font-mono`} />;
      break;
    case 'picklist': {
      const opts = pickOptions(f, controllingValue, f.prefillFirst ? '' : str);
      // A required dropdown on a new record keeps a value when its controlling dropdown changes.
      const start = f.prefillFirst && !opts.some((o) => o.value === str) ? initialPick(f, controllingValue) : str;
      input = (
        <select key={f.prefillFirst ? controllingValue : undefined} {...common} defaultValue={start} className={cls} onChange={(e) => onChangeValue(e.target.value)}>
          <option value="">--None--</option>
          {opts.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label || o.value}
            </option>
          ))}
        </select>
      );
      break;
    }
    case 'multipicklist':
      input = <MultiSelect field={f} value={Array.isArray(value) ? (value as string[]) : str ? str.split(';') : []} invalid={Boolean(error)} />;
      break;
    case 'lookup':
    case 'masterdetail':
      input = <LookupInput field={f} value={str} refName={refName} invalid={Boolean(error)} />;
      break;
    case 'geolocation':
      input = <GeoInput field={f} value={value as { lat?: number; lng?: number } | null} invalid={Boolean(error)} />;
      break;
    default:
      input = <input {...common} type="text" maxLength={f.settings.length || 255} defaultValue={str} className={cls} />;
  }

  return (
    <div className={wrap}>
      <Label f={f} htmlFor={id} />
      {input}
      {error && (
        <p id={`${id}-err`} className="mt-1 text-xs text-red-600">
          {error}
        </p>
      )}
    </div>
  );
}

/** ISO → value for <input type="datetime-local"> in IST. */
function toLocalInput(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000);
  return ist.toISOString().slice(0, 16);
}

function MultiSelect({ field: f, value, invalid }: { field: FormField; value: string[]; invalid: boolean }) {
  const [sel, setSel] = useState<string[]>(value);
  const [draft, setDraft] = useState('');
  const inputId = useContext(FieldIds) + f.apiName;
  const opts = (f.settings.values || []).filter((v) => v.isActive !== false);
  const free = opts.length === 0;
  return (
    <div className={`rounded-md border bg-white p-2 ${invalid ? 'border-red-400' : 'border-line'}`}>
      <input type="hidden" name={`multi:${f.apiName}`} value="1" />
      <input type="hidden" name={`f:${f.apiName}`} value="" />
      {sel.map((v) => (
        <input key={v} type="hidden" name={`f:${f.apiName}`} value={v} />
      ))}
      <div className="flex flex-wrap gap-1.5">
        {sel.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-full bg-el-tint px-2 py-0.5 text-xs text-el-dark">
            {v}
            {f.editable && (
              <button type="button" onClick={() => setSel(sel.filter((x) => x !== v))} aria-label={`Remove ${v}`}>
                <X className="h-3 w-3" />
              </button>
            )}
          </span>
        ))}
      </div>
      {f.editable &&
        (free ? (
          <input
            id={inputId}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && draft.trim()) {
                e.preventDefault();
                if (!sel.includes(draft.trim())) setSel([...sel, draft.trim()]);
                setDraft('');
              }
            }}
            placeholder="Type and press Enter"
            className="mt-1.5 w-full text-sm outline-none"
          />
        ) : (
          <select
            id={inputId}
            value=""
            onChange={(e) => e.target.value && !sel.includes(e.target.value) && setSel([...sel, e.target.value])}
            className="mt-1.5 w-full bg-transparent text-sm text-muted outline-none"
          >
            <option value="">+ Add…</option>
            {opts
              .filter((o) => !sel.includes(o.value))
              .map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label || o.value}
                </option>
              ))}
          </select>
        ))}
    </div>
  );
}

/** The line under the matches of a Link field. */
export function CreateOption({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <li role="option" aria-selected={active} className="border-t border-line first:border-t-0">
      <button type="button" className={`flex w-full items-center gap-1.5 px-3 py-2 text-left text-sm font-medium text-el ${active ? 'bg-el-tint' : 'hover:bg-el-tint'}`} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
        <Plus className="h-4 w-4" aria-hidden /> Create {label}
      </button>
    </li>
  );
}

function LookupInput({ field: f, value, refName, invalid }: { field: FormField; value: string; refName?: string; invalid: boolean }) {
  const [selected, setSelected] = useState<{ id: string; name: string } | null>(value ? { id: value, name: refName || 'Selected record' } : null);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const { results, create, loading, active, move, chosen } = useLookup(f.settings.referenceTo, q, open);
  const inputId = useContext(FieldIds) + f.apiName;
  const listId = `${inputId}-list`;
  const box = useRef<HTMLDivElement>(null);
  const pick = (r: LookupMatch | 'create' | null) => {
    if (!r) return;
    setOpen(false);
    if (r === 'create') return setCreating(true);
    setSelected(r);
    setQ('');
  };

  return (
    <div className="relative">
      <input type="hidden" name={`f:${f.apiName}`} value={selected?.id || ''} />
      {selected ? (
        <div className={`field-input flex items-center justify-between ${invalid ? '!border-red-400' : ''}`}>
          <span className="truncate">{selected.name}</span>
          {f.editable && (
            <button type="button" onClick={() => setSelected(null)} className="text-gray-400 hover:text-ink" aria-label={`Clear ${f.label}`}>
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      ) : (
        <div className="relative" ref={box}>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            id={inputId}
            disabled={!f.editable}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={(e) => {
              // Enter picks the highlighted match instead of submitting the whole form.
              if (e.key === 'Enter') {
                e.preventDefault();
                if (open) pick(chosen());
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setOpen(true);
                move(1);
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                move(-1);
              } else if (e.key === 'Escape' && open) {
                e.preventDefault();
                setOpen(false);
              }
            }}
            placeholder={`Search ${f.label.toLowerCase()}…`}
            autoComplete="off"
            role="combobox"
            aria-expanded={open}
            aria-controls={listId}
            className={`field-input pl-9 ${invalid ? '!border-red-400' : ''}`}
          />
        </div>
      )}
      {/* Drawn on top of the page, or the card around the field would cut it off. Pressing its scrollbar keeps it open. */}
      <Popover open={open && !selected} onClose={() => setOpen(false)} anchor={box} role="none" manageFocus={false} dismiss={false} matchWidth>
        <ul id={listId} className="max-h-64 overflow-y-auto py-1" role="listbox" aria-label={f.label} onMouseDown={(e) => e.preventDefault()}>
          {loading && !results.length && <li className="px-3 py-2 text-sm text-muted">Searching…</li>}
          {!loading && !results.length && <li className="px-3 py-2 text-sm text-muted">No matches</li>}
          {results.map((r, i) => (
            <li key={r.id} role="option" aria-selected={i === active}>
              <button type="button" className={`w-full px-3 py-2 text-left text-sm ${i === active ? 'bg-el-tint' : 'hover:bg-el-tint'}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}>
                <div>{r.name || '(no name)'}</div>
                {r.sub && <div className="text-xs text-muted">{r.sub}</div>}
              </button>
            </li>
          ))}
          {create && <CreateOption label={create} active={active === results.length} onClick={() => pick('create')} />}
        </ul>
      </Popover>
      {creating && (
        <Suspense>
          <QuickCreate
            object={f.settings.referenceTo!}
            label={create}
            typed={q}
            onClose={() => setCreating(false)}
            onCreated={(r) => {
              setCreating(false);
              pick(r);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

function GeoInput({ field: f, value, invalid }: { field: FormField; value: { lat?: number; lng?: number } | null; invalid: boolean }) {
  const [lat, setLat] = useState(value?.lat?.toString() || '');
  const [lng, setLng] = useState(value?.lng?.toString() || '');
  const inputId = useContext(FieldIds) + f.apiName;
  const json = lat || lng ? JSON.stringify({ lat, lng }) : '';
  return (
    <div>
      <input type="hidden" name={`f:${f.apiName}`} value={json} />
      <div className="grid grid-cols-2 gap-2">
        <input id={inputId} disabled={!f.editable} value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude" inputMode="decimal" className={`field-input ${invalid ? '!border-red-400' : ''}`} />
        <input disabled={!f.editable} value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Longitude" inputMode="decimal" className={`field-input ${invalid ? '!border-red-400' : ''}`} aria-label={`${f.label} longitude`} />
      </div>
      {f.editable && typeof navigator !== 'undefined' && 'geolocation' in navigator && (
        <button
          type="button"
          className="mt-1 text-xs text-el hover:underline"
          onClick={() =>
            navigator.geolocation.getCurrentPosition((p) => {
              setLat(p.coords.latitude.toFixed(6));
              setLng(p.coords.longitude.toFixed(6));
            })
          }
        >
          Use my current location
        </button>
      )}
    </div>
  );
}
