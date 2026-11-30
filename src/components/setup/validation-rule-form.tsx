'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { Trash2 } from 'lucide-react';
import { FORMULA_FUNCTIONS } from '@/lib/formula/engine';
import { checkFormula, deleteValidationRule, saveValidationRule, type ValidationRuleInput } from '@/lib/setup/actions';
import { FormulaBox } from './field-editor';

export function ValidationRuleForm({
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
  const back = `/setup/objects/${objectApi}/validation-rules`;

  const insert = (text: string) => {
    const el = ref.current;
    const at = el ? el.selectionStart : v.formula.length;
    setV({ ...v, formula: v.formula.slice(0, at) + text + v.formula.slice(el ? el.selectionEnd : at) });
    requestAnimationFrame(() => el?.focus());
  };

  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Rule name *</span>
          <input className="field-input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Discount needs approval note" />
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
        <div>
          <h3 className="font-semibold">Error condition</h3>
          <p className="text-xs text-muted">
            Write a formula that is <strong>TRUE when the record is wrong</strong>. Example: <span className="font-mono">AND(discount &gt; 20, ISBLANK(description))</span>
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
      <section className="card grid gap-4 p-5 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1 block text-xs font-medium">Error message *</span>
          <input className="field-input" value={v.errorMessage} onChange={(e) => setV({ ...v, errorMessage: e.target.value })} placeholder="e.g. Add a reason when the discount is above 20%." />
        </label>
        <label className="block">
          <span className="mb-1 block text-xs font-medium">Show the error</span>
          <select className="field-input" value={v.errorField || ''} onChange={(e) => setV({ ...v, errorField: e.target.value || null })}>
            <option value="">At the top of the page</option>
            {fields.map((f) => (
              <option key={f.apiName} value={f.apiName}>
                Next to {f.label}
              </option>
            ))}
          </select>
        </label>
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
                if (!confirm('Delete this validation rule?')) return;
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
