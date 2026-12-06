'use client';

import { useState } from 'react';
import { Download } from 'lucide-react';

/** Pick the fields and the file type, then download every record of the object. */
export function ExportForm({ object, pluralLabel, fields, total }: { object: string; pluralLabel: string; fields: { apiName: string; label: string }[]; total: number }) {
  const [chosen, setChosen] = useState<string[]>(fields.map((f) => f.apiName));
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const all = chosen.length === fields.length;
  const href = `/api/records/export?${new URLSearchParams({ object, format, fields: fields.filter((f) => chosen.includes(f.apiName)).map((f) => f.apiName).join(',') })}`;

  return (
    <div className="space-y-4">
      <section className="card">
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <div>
            <h2 className="font-semibold">Fields</h2>
            <p className="text-xs text-muted">
              {chosen.length} of {fields.length} chosen. Each row also gets its Record ID, which lets you update records by importing the file back.
            </p>
          </div>
          <button type="button" className="btn-ghost ml-auto !py-1 text-sm" onClick={() => setChosen(all ? [] : fields.map((f) => f.apiName))}>
            {all ? 'Clear all' : 'Select all'}
          </button>
        </div>
        <ul className="grid max-h-[50vh] gap-x-6 overflow-y-auto px-5 py-2 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((f) => (
            <li key={f.apiName}>
              <label className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-[var(--el-primary)]"
                  checked={chosen.includes(f.apiName)}
                  onChange={() => setChosen((c) => (c.includes(f.apiName) ? c.filter((x) => x !== f.apiName) : [...c, f.apiName]))}
                />
                {f.label}
              </label>
            </li>
          ))}
        </ul>
      </section>

      <section className="card flex flex-wrap items-center gap-4 p-5">
        <fieldset className="flex items-center gap-4 text-sm">
          <legend className="sr-only">File type</legend>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="radio" name="format" checked={format === 'xlsx'} onChange={() => setFormat('xlsx')} className="accent-[var(--el-primary)]" /> Excel (.xlsx)
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="radio" name="format" checked={format === 'csv'} onChange={() => setFormat('csv')} className="accent-[var(--el-primary)]" /> CSV
          </label>
        </fieldset>
        {chosen.length ? (
          <a href={href} className="btn-primary ml-auto">
            <Download className="h-4 w-4" /> Export {total.toLocaleString('en-IN')} {pluralLabel.toLowerCase()}
          </a>
        ) : (
          <span className="ml-auto text-sm text-red-700">Choose at least one field.</span>
        )}
      </section>
    </div>
  );
}
