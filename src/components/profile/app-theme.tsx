'use client';

import { Check } from 'lucide-react';
import { ElementIcon } from '@/components/icons';
import { ELEMENTS, type ElementKey } from '@/lib/elements';

const THEMES: ElementKey[] = ['fire', 'water', 'air', 'earth', 'sky', 'core'];

/** Colour theme picker: the five elements plus the neutral core theme. */
export function ThemePicker({ value, onChange }: { value: string; onChange: (v: ElementKey) => void }) {
  return (
    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6" role="radiogroup" aria-label="Colour theme">
      {THEMES.map((k) => {
        const t = ELEMENTS[k];
        const on = value === k;
        return (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(k)}
            className={`relative flex flex-col items-center gap-1.5 rounded-lg border p-2.5 text-xs transition ${on ? 'border-slate-900 ring-2 ring-slate-900/10' : 'border-line hover:bg-gray-50'}`}
          >
            <span className="grid h-9 w-9 place-items-center rounded-lg text-white" style={{ background: t.gradient }}>
              <ElementIcon element={k} className="h-4 w-4" />
            </span>
            {t.name}
            {on && (
              <span className="absolute right-1.5 top-1.5 grid h-4 w-4 place-items-center rounded-full bg-slate-900 text-white">
                <Check className="h-3 w-3" />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** The app's launcher card, as users will see it. */
export function LauncherCardPreview({ label, description, element }: { label: string; description: string; element: string }) {
  const t = ELEMENTS[(element as ElementKey) in ELEMENTS ? (element as ElementKey) : 'core'];
  return (
    <div className="card relative overflow-hidden p-6">
      <div className="absolute inset-x-0 top-0 h-1.5" style={{ background: t.gradient }} />
      <div className="flex items-start justify-between">
        <span className="grid h-12 w-12 place-items-center rounded-xl text-white" style={{ background: t.gradient }}>
          <ElementIcon element={t.key} className="h-6 w-6" />
        </span>
        <span className="rounded-full px-2.5 py-1 text-[11px] font-medium" style={{ background: t.tint, color: t.dark }}>
          {t.name}
        </span>
      </div>
      <h2 className="mt-4 text-lg font-semibold">{label || 'Your app'}</h2>
      <p className="mt-1 text-sm text-muted">{description || 'A short line about what this app is for.'}</p>
      <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium" style={{ color: t.primary }}>
        Open <span aria-hidden>→</span>
      </span>
    </div>
  );
}
