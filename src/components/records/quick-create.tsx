'use client';

/**
 * "+ Create Employee" in a Link field: a small form over the page with the fields a new record needs.
 * Once saved, the record is picked in the field. The page underneath keeps what was typed.
 */
import { useEffect, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { quickCreate, quickCreateForm, type QuickForm, type QuickSaved } from '@/lib/data/quick-create-actions';
import { FieldIds, FieldInput, startValues, syncCopies, type FormField } from './record-form';

const stop = (e: React.SyntheticEvent) => e.stopPropagation();
/** React passes events of a portal on to the components around it: the form underneath must not get them. */
const CONTAINED = { onChange: stop, onInput: stop, onClick: stop, onMouseDown: stop, onFocus: stop, onBlur: stop, onPaste: stop, onDoubleClick: stop };
const FOCUSABLE = 'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])';
let opened = 0;

export function QuickCreate({ object, label, typed, onCreated, onClose }: { object: string; label: string; typed: string; onCreated: (r: { id: string; name: string }) => void; onClose: () => void }) {
  const [form, setForm] = useState<QuickForm | null>(null);
  const [state, setState] = useState<Extract<QuickSaved, { id?: undefined }> | null>(null);
  const [live, setLive] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const [uid] = useState(() => `qc${++opened}-`);
  // Shown outside the app's own element, so it takes the app's colours along.
  const [colours] = useState(() => {
    const from = getComputedStyle(document.activeElement ?? document.body);
    return Object.fromEntries(['--el-primary', '--el-dark', '--el-tint', '--el-gradient'].map((k) => [k, from.getPropertyValue(k)])) as React.CSSProperties;
  });

  const load = async (recordTypeId?: string) => {
    const f = await quickCreateForm(object, typed, recordTypeId).catch(() => ({ error: 'The form could not be opened. Please try again.' }));
    if ('error' in f) setState({ error: f.error });
    else setForm(f);
  };
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the form arrives later, from the server
    void load();
    return () => back?.focus?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when it opens
  }, []);
  useEffect(() => {
    (box.current?.querySelector<HTMLElement>('[data-fields] input:not([type="hidden"]), [data-fields] select') ?? box.current)?.focus();
  }, [form]);

  const fields: FormField[] = form ? [...form.fields, ...(state?.extra ?? []).filter((x) => !form.fields.some((f) => f.apiName === x.apiName))] : [];
  const values = startValues(fields, { ...form?.values, ...state?.values }, !state?.values);
  const errors = state?.fieldErrors ?? {};
  // Errors of fields that can't be changed here are told in words.
  const words = state?.messages?.length ? state.messages.map((m) => m.text) : [state?.error, ...Object.entries(errors).filter(([k]) => !fields.some((f) => f.apiName === k)).map(([, v]) => v)].filter(Boolean);

  const submit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter);
    start(async () => {
      const r = await quickCreate(fd).catch((): QuickSaved => ({ error: 'Something went wrong, so nothing was saved. Please try again.' }));
      if (r.id) onCreated({ id: r.id, name: r.name });
      else setState(r as Extract<QuickSaved, { id?: undefined }>);
    });
  };
  const keys = (e: React.KeyboardEvent) => {
    e.stopPropagation();
    if (e.key === 'Escape' && !e.defaultPrevented) return onClose();
    if (e.key !== 'Tab') return;
    const all = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const edge = e.shiftKey ? all[0] : all[all.length - 1];
    if (document.activeElement === edge) {
      e.preventDefault();
      (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/30 p-4 sm:pt-20" style={colours} {...CONTAINED} onKeyDown={keys}>
      <div ref={box} role="dialog" aria-modal aria-labelledby={`${uid}title`} tabIndex={-1} className="card w-full max-w-2xl shadow-xl outline-none">
        <div className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 id={`${uid}title`} className="text-lg font-semibold">New {form?.label ?? label}</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-gray-500 hover:bg-gray-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={submit} onChange={syncCopies} noValidate className="rounded-[inherit]">
          <input type="hidden" name="object" value={object} />
          {form?.recordTypeId && <input type="hidden" name="recordTypeId" value={form.recordTypeId} />}
          <div className="space-y-4 p-5">
            {words.length > 0 && !state?.duplicates && (
              <ul role="alert" className="rounded-lg border border-red-300 bg-red-50 px-4 py-2 text-sm text-red-800">
                {words.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            )}
            {state?.duplicates && (
              <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <p>{state.error}</p>
                <ul className="mt-2 space-y-1">
                  {state.duplicates.map((d) => (
                    <li key={d.id} className="flex items-center gap-2">
                      <span className="font-medium">{d.name || '(no name)'}</span>
                      {d.canView && (
                        <button type="button" className="text-el underline" onClick={() => onCreated({ id: d.id, name: d.name })}>
                          Use this one
                        </button>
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
            {!form && !state?.error && <div className="h-24 animate-pulse rounded bg-gray-100" />}
            {form && form.recordTypes.length > 1 && (
              <label className="block text-xs font-medium text-gray-700">
                Record type
                <select className="field-input mt-1" value={form.recordTypeId} onChange={(e) => void load(e.target.value)}>
                  {form.recordTypes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <FieldIds.Provider value={uid}>
              <div data-fields key={form?.recordTypeId} className="grid items-start gap-x-6 gap-y-4 md:grid-cols-2">
                {fields.map((f) => (
                  <FieldInput
                    key={f.apiName}
                    field={f}
                    value={values[f.apiName]}
                    error={errors[f.apiName]}
                    controllingValue={f.settings.controllingField ? (live[f.settings.controllingField] ?? String(values[f.settings.controllingField] ?? '')) : undefined}
                    onChangeValue={(v) => setLive((l) => ({ ...l, [f.apiName]: v }))}
                  />
                ))}
              </div>
            </FieldIds.Provider>
          </div>
          <div className="flex justify-end gap-2 rounded-b-[inherit] border-t border-line bg-gray-50 px-5 py-3">
            <button type="button" className="btn-secondary" onClick={onClose}>
              Cancel
            </button>
            <button className="btn-primary" disabled={pending || !form}>
              {pending ? 'Saving…' : `Save ${form?.label ?? label}`}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
