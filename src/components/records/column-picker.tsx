'use client';

/**
 * Choose the columns of a list: which fields show as column headings and in what order. Saved on
 * the list view. A view shared with everyone is changed for everyone by people who may customise
 * the application; anyone else gets their own copy of it.
 */
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { ArrowDown, ArrowUp, Columns3, X } from 'lucide-react';
import { Popover } from '@/components/ui/popover';
import { saveViewColumns } from '@/lib/prefs/actions';

const MAX = 15;

export function ColumnPicker({ objectApi, viewId, columns: initial, fields, baseHref, note }: { objectApi: string; viewId: string; columns: string[]; fields: { apiName: string; label: string; inlineEdit?: boolean }[]; baseHref: string; /** Who the change is for: everyone, only me, or my own copy. */ note: string }) {
  const router = useRouter();
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [cols, setCols] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const label = (api: string) => fields.find((f) => f.apiName === api)?.label ?? api;
  const free = fields.filter((f) => !cols.includes(f.apiName)).sort((a, b) => a.label.localeCompare(b.label));
  const swap = (i: number, j: number) => setCols(cols.map((c, k) => (k === i ? cols[j] : k === j ? cols[i] : c)));

  const save = () =>
    start(async () => {
      setError(null);
      const r = await saveViewColumns(objectApi, viewId, cols);
      if (!r.ok) return setError(r.error);
      setOpen(false);
      router.push(`${baseHref}?view=${r.id}`);
      router.refresh();
    });

  return (
    <>
      <button ref={anchor} type="button" className="btn-secondary" onClick={() => (setCols(initial), setOpen(!open))} aria-expanded={open}>
        <Columns3 className="h-4 w-4" /> Columns
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} align="right" label="Columns of this list" className="w-80 rounded-lg border border-line bg-white p-3 shadow-lg">
        <p className="text-sm font-semibold">Columns</p>
        <p className="text-xs text-muted">{note}</p>
        <ul className="mt-2 max-h-72 space-y-1 overflow-y-auto">
          {cols.map((c, i) => (
            <li key={c} className="flex items-center gap-1 rounded border border-line px-2 py-1 text-sm">
              <span className="min-w-0 flex-1 truncate">
                {label(c)}
                {fields.find((f) => f.apiName === c)?.inlineEdit && <span className="ml-1.5 rounded bg-el-tint px-1 text-[10px] font-medium text-el">editable</span>}
              </span>
              <button type="button" className="btn-ghost !p-0.5" disabled={i === 0} onClick={() => swap(i, i - 1)} aria-label={`Move ${label(c)} left`}>
                <ArrowUp className="h-3.5 w-3.5" />
              </button>
              <button type="button" className="btn-ghost !p-0.5" disabled={i === cols.length - 1} onClick={() => swap(i, i + 1)} aria-label={`Move ${label(c)} right`}>
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
              <button type="button" className="btn-ghost !p-0.5 !text-red-600" disabled={cols.length === 1} onClick={() => setCols(cols.filter((x) => x !== c))} aria-label={`Remove ${label(c)}`}>
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
        <select className="field-input mt-2" value="" disabled={cols.length >= MAX || !free.length} onChange={(e) => e.target.value && setCols([...cols, e.target.value])} aria-label="Add a column">
          <option value="">{cols.length >= MAX ? `Up to ${MAX} columns` : '+ Add a column…'}</option>
          {free.map((f) => (
            <option key={f.apiName} value={f.apiName}>
              {f.label}
            </option>
          ))}
        </select>
        {error && (
          <p role="alert" className="mt-2 text-xs text-red-600">
            {error}
          </p>
        )}
        <div className="mt-3 flex justify-end gap-2">
          <button type="button" className="btn-secondary !py-1" onClick={() => setOpen(false)}>
            Cancel
          </button>
          <button type="button" className="btn-primary !py-1" disabled={pending} onClick={save}>
            {pending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </Popover>
    </>
  );
}
