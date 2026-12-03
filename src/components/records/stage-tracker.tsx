import { Check } from 'lucide-react';

/** Chevron progress bar for a record's stage / status dropdown. */
export function StageTracker({ steps, current, lostValues, label }: { steps: string[]; current: string; lostValues: string[]; label: string }) {
  const lost = lostValues.includes(current);
  const path = steps.filter((s) => !lostValues.includes(s) || s === current);
  const idx = path.indexOf(current);
  return (
    <nav aria-label={label} className="card overflow-x-auto p-2">
      <ol className="flex min-w-max gap-1">
        {path.map((s, i) => {
          const done = idx >= 0 && i < idx;
          const now = i === idx;
          const tone = now ? (lost ? 'bg-red-600 text-white' : 'bg-el text-white') : done ? 'bg-el-tint text-el-dark' : 'bg-gray-100 text-gray-500';
          return (
            <li
              key={s}
              aria-current={now ? 'step' : undefined}
              className={`flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap px-4 py-1.5 text-xs font-medium first:rounded-l-full last:rounded-r-full ${tone}`}
              style={{ clipPath: i === path.length - 1 ? undefined : 'polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)', marginLeft: i ? -6 : 0 }}
            >
              {done && <Check className="h-3.5 w-3.5" />}
              {s}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
