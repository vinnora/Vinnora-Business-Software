'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { updateRecordField } from '@/lib/data/grid-actions';

/**
 * Chevron progress bar for a record's stage / status dropdown. When `edit` is given, clicking a
 * stage saves it straight away (with the record's usual checks), so there is no need to open the form.
 */
export function StageTracker({
  steps,
  current,
  lostValues,
  label,
  edit,
}: {
  steps: string[];
  current: string;
  lostValues: string[];
  label: string;
  edit?: {
    object: string;
    id: string;
    field: string;
    /** Steps that open a page instead of saving (e.g. Converted → the convert screen). */
    links?: Record<string, string>;
  };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Shown at once while the save runs; the server's value takes over after the refresh.
  const [optimistic, setOptimistic] = useState<string | null>(null);
  const shown = pending && optimistic !== null ? optimistic : current;

  const lost = lostValues.includes(shown);
  const path = steps.filter((s) => !lostValues.includes(s) || s === shown);
  const lostChoices = steps.filter((s) => lostValues.includes(s) && s !== shown);
  const idx = path.indexOf(shown);

  const choose = (value: string) => {
    if (!edit || value === shown || pending) return;
    setError(null);
    setSaving(value);
    setOptimistic(value);
    start(async () => {
      const r = await updateRecordField(edit.object, edit.id, edit.field, value);
      if (!r.ok) setError(r.error);
      setSaving(null);
      router.refresh();
    });
  };

  return (
    <nav aria-label={label} className="card p-2 phone:px-4 phone:py-3">
      {/* Phones: one dropdown instead of the row of steps. */}
      <label className="flex items-center gap-3 text-sm font-medium desk:hidden">
        {label}
        {edit ? (
          <select
            className={`field-input min-w-0 flex-1 font-medium ${lost ? '!text-red-700' : ''}`}
            value={shown}
            disabled={pending}
            onChange={(e) => {
              const link = edit.links?.[e.target.value];
              if (link) router.push(link);
              else choose(e.target.value);
            }}
          >
            {!steps.includes(shown) && <option value={shown}>{shown || 'Not set'}</option>}
            {steps.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        ) : (
          <span className={`ml-auto rounded-full px-3 py-1 text-white ${lost ? 'bg-red-600' : 'bg-el'}`}>{shown || 'Not set'}</span>
        )}
      </label>
      <div className="flex items-center gap-2 phone:hidden">
        <ol className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
          {path.map((s, i) => {
            const done = idx >= 0 && i < idx;
            const now = i === idx;
            const tone = now ? (lost ? 'bg-red-600 text-white' : 'bg-el text-white') : done ? 'bg-el-tint text-el-dark' : 'bg-gray-100 text-gray-500';
            const link = edit?.links?.[s];
            const clickable = Boolean(edit) && !now;
            const content = (
              <>
                {saving === s ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : done && <Check className="h-3.5 w-3.5" />}
                {s}
              </>
            );
            const cls = `flex w-full items-center justify-center gap-1.5 whitespace-nowrap px-4 py-1.5 text-xs font-medium ${tone} ${clickable ? 'cursor-pointer transition hover:brightness-95 hover:ring-1 hover:ring-inset hover:ring-el/40' : ''}`;
            return (
              <li
                key={s}
                aria-current={now ? 'step' : undefined}
                className="flex min-w-max flex-1 overflow-hidden first:rounded-l-full last:rounded-r-full"
                style={{ clipPath: i === path.length - 1 ? undefined : 'polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)', marginLeft: i ? -6 : 0 }}
              >
                {clickable && link ? (
                  <Link href={link} className={cls} title={`${s}…`}>
                    {content}
                  </Link>
                ) : clickable ? (
                  <button type="button" className={cls} disabled={pending} onClick={() => choose(s)} title={`Set ${label.toLowerCase()} to ${s}`}>
                    {content}
                  </button>
                ) : (
                  <span className={cls}>{content}</span>
                )}
              </li>
            );
          })}
        </ol>
        {edit && lostChoices.length > 0 && (
          <select
            className="field-input !w-auto shrink-0 !py-1 text-xs"
            value=""
            disabled={pending}
            onChange={(e) => e.target.value && choose(e.target.value)}
            aria-label={`Close this ${label.toLowerCase()} as…`}
          >
            <option value="">Mark as…</option>
            {lostChoices.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700">
          {error}
        </p>
      )}
    </nav>
  );
}
