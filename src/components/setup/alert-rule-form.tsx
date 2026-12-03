'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { CircleAlert, CircleCheck, PanelTop, MessageSquare, Trash2 } from 'lucide-react';
import { FORMULA_FUNCTIONS } from '@/lib/formula/engine';
import { checkFormula, deleteValidationRule, saveValidationRule, type ValidationRuleInput } from '@/lib/setup/actions';
import { FormulaBox } from './field-editor';

const TYPES = [
  {
    value: 'error' as const,
    label: 'Error',
    hint: 'Stops the save. Shown in red and the field is highlighted.',
    icon: CircleAlert,
    on: 'border-red-400 bg-red-50',
    iconCls: 'text-red-600',
  },
  {
    value: 'success' as const,
    label: 'Success',
    hint: 'Shown in green after the record is saved.',
    icon: CircleCheck,
    on: 'border-emerald-400 bg-emerald-50',
    iconCls: 'text-emerald-600',
  },
];

const DISPLAYS = [
  { value: 'banner' as const, label: 'Message at top', hint: 'Stays pinned at the top while the user scrolls', icon: PanelTop },
  { value: 'toast' as const, label: 'Toast', hint: 'Pops up in the corner', icon: MessageSquare },
];

export function AlertRuleForm({
  objectApi,
  id,
  initial,
  fields,
}: {
  objectApi: string;
  id: string | null;
  initial: ValidationRuleInput;
  fields: { apiName: string; label: string }[];
}) {
  const router = useRouter();
  const [v, setV] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ref = useRef<HTMLTextAreaElement>(null);
  const back = `/setup/objects/${objectApi}/alert-rules`;
  const isError = v.messageType === 'error';

  const insert = (text: string) => {
    const el = ref.current;
    const at = el ? el.selectionStart : v.formula.length;
    setV({ ...v, formula: v.formula.slice(0, at) + text + v.formula.slice(el ? el.selectionEnd : at) });
    requestAnimationFrame(() => el?.focus());
  };

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="sticky top-2 z-30 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700 shadow-md">
          {error}
        </p>
      )}
      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Rule name *</span>
          <input className="field-input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder={isError ? 'e.g. Discount needs approval note' : 'e.g. Order confirmed'} />
        </label>
        <label className="inline-flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" className="h-4 w-4 accent-[var(--el-primary)]" checked={v.isActive} onChange={(e) => setV({ ...v, isActive: e.target.checked })} /> Active
        </label>
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-medium">Description</span>
          <input className="field-input" value={v.description || ''} onChange={(e) => setV({ ...v, description: e.target.value })} />
        </label>
      </section>

      <section className="card space-y-3 p-5">
        <h3 className="font-semibold">Message type</h3>
        <div className="grid gap-2 sm:grid-cols-2">
          {TYPES.map((t) => (
            <label key={t.value} className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition ${v.messageType === t.value ? t.on : 'border-line hover:bg-gray-50'}`}>
              <input type="radio" name="messageType" className="sr-only" checked={v.messageType === t.value} onChange={() => setV({ ...v, messageType: t.value })} />
              <t.icon className={`mt-0.5 h-5 w-5 shrink-0 ${t.iconCls}`} aria-hidden />
              <span>
                <span className="block text-sm font-medium">{t.label}</span>
                <span className="block text-xs text-muted">{t.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      <section className="card space-y-3 p-5">
        <div>
          <h3 className="font-semibold">Condition</h3>
          <p className="text-xs text-muted">
            {isError ? (
              <>
                Write a formula that is <strong>TRUE when the record is wrong</strong>. Example: <span className="font-mono">AND(discount &gt; 20, ISBLANK(description))</span>
              </>
            ) : (
              <>
                Write a formula that is <strong>TRUE when the message should show</strong>. Example: <span className="font-mono">ISPICKVAL(status, &quot;Won&quot;)</span>
              </>
            )}
          </p>
        </div>
        <FormulaBox value={v.formula} onChange={(formula) => setV({ ...v, formula })} textareaRef={ref} placeholder="e.g. closeDate < TODAY()" />
        <div className="flex flex-wrap gap-2">
          <select className="field-input max-w-xs" value="" onChange={(e) => e.target.value && insert(e.target.value)} aria-label="Insert field">
            <option value="">Insert field…</option>
            {fields.map((f) => (
              <option key={f.apiName} value={f.apiName}>
                {f.label} ({f.apiName})
              </option>
            ))}
          </select>
          <select className="field-input max-w-xs" value="" onChange={(e) => e.target.value && insert(`${e.target.value}(`)} aria-label="Insert function">
            <option value="">Insert function…</option>
            {FORMULA_FUNCTIONS.map((f) => (
              <option key={f.name} value={f.name}>
                {f.group}: {f.syntax}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              start(async () => {
                setError(null);
                setNotice(null);
                const r = await checkFormula(objectApi, v.formula);
                if (r.ok) setNotice('No syntax errors.');
                else setError(r.error);
              })
            }
          >
            Check Syntax
          </button>
          {notice && <span className="self-center text-sm text-emerald-700">{notice}</span>}
        </div>
      </section>

      <section className="card space-y-4 p-5">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Message *</span>
          <input
            className="field-input"
            value={v.errorMessage}
            onChange={(e) => setV({ ...v, errorMessage: e.target.value })}
            placeholder={isError ? 'e.g. Add a reason when the discount is above 20%.' : 'e.g. Great! The order is confirmed — remember to raise the invoice.'}
          />
        </label>

        <div>
          <span className="mb-1 block text-xs font-medium">Show as</span>
          <div className="grid gap-2 sm:grid-cols-2">
            {DISPLAYS.map((d) => (
              <label key={d.value} className={`flex cursor-pointer gap-3 rounded-lg border p-3 transition ${v.display === d.value ? 'border-[var(--el-primary)] bg-el-tint' : 'border-line hover:bg-gray-50'}`}>
                <input type="radio" name="display" className="sr-only" checked={v.display === d.value} onChange={() => setV({ ...v, display: d.value })} />
                <d.icon className="mt-0.5 h-5 w-5 shrink-0 text-el" aria-hidden />
                <span>
                  <span className="block text-sm font-medium">{d.label}</span>
                  <span className="block text-xs text-muted">{d.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </div>

        {isError && (
          <label className="block max-w-md">
            <span className="mb-1 block text-xs font-medium">Highlight field</span>
            <select className="field-input" value={v.errorField || ''} onChange={(e) => setV({ ...v, errorField: e.target.value || null })}>
              <option value="">No field</option>
              {fields.map((f) => (
                <option key={f.apiName} value={f.apiName}>
                  {f.label}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-muted">This field is outlined in red, with a “Go to field” link in the message.</span>
          </label>
        )}

        <Preview type={v.messageType} display={v.display} text={v.errorMessage} field={fields.find((f) => f.apiName === v.errorField)?.label} />
      </section>

      <div className="flex gap-2">
        <Link href={back} className="btn-secondary">
          Cancel
        </Link>
        <button
          className="btn-primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await saveValidationRule(objectApi, id, v);
              if (!r.ok) return setError(r.error);
              router.push(back);
              router.refresh();
            })
          }
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
        {id && (
          <button
            className="btn-danger ml-auto"
            disabled={pending}
            onClick={() =>
              start(async () => {
                if (!confirm('Delete this alert rule?')) return;
                const r = await deleteValidationRule(objectApi, id);
                if (!r.ok) return setError(r.error);
                router.push(back);
                router.refresh();
              })
            }
          >
            <Trash2 className="h-4 w-4" /> Delete
          </button>
        )}
      </div>
    </div>
  );
}

/** What users will see. */
function Preview({ type, display, text, field }: { type: 'error' | 'success'; display: 'banner' | 'toast'; text: string; field?: string }) {
  const err = type === 'error';
  const Icon = err ? CircleAlert : CircleCheck;
  const box = err ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800';
  return (
    <div>
      <span className="mb-1 block text-xs font-medium text-muted">Preview</span>
      <div className="rounded-lg border border-dashed border-line bg-gray-50 p-3">
        <div className={`flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm ${box} ${display === 'toast' ? 'ml-auto max-w-sm shadow-lg' : ''}`}>
          <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${err ? 'text-red-600' : 'text-emerald-600'}`} aria-hidden />
          <span>
            {err && display === 'banner' && <span className="block font-semibold">Couldn&apos;t save</span>}
            {text || 'Your message'}
            {err && field && <span className="font-medium underline underline-offset-2"> Go to {field}</span>}
          </span>
        </div>
      </div>
    </div>
  );
}
