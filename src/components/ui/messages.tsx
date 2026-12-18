'use client';

import { useEffect } from 'react';
import { CircleAlert, CircleCheck, X } from 'lucide-react';
import { mascotReact } from '@/lib/mascot-events';

export type Tone = 'error' | 'success';

export interface MessageItem {
  id: string;
  text: string;
  /** Field to jump to (input id `fld-<field>`). */
  field?: string;
  fieldLabel?: string;
}

const TONES: Record<Tone, { box: string; icon: typeof CircleAlert; iconCls: string }> = {
  error: { box: 'border-red-200 bg-red-50 text-red-800', icon: CircleAlert, iconCls: 'text-red-600' },
  success: { box: 'border-emerald-200 bg-emerald-50 text-emerald-800', icon: CircleCheck, iconCls: 'text-emerald-600' },
};

/** Messages the pangolin companion already reacted to, so a re-render doesn't repeat it. */
const reacted = new Set<string>();
function useMascotReaction(tone: Tone, ids: string[]) {
  const key = ids.join('|');
  useEffect(() => {
    if (!key || reacted.has(key)) return;
    reacted.add(key);
    mascotReact(tone === 'error' ? { mood: 'sad', say: 'Oops, something needs a look.' } : { mood: 'happy', say: 'Saved!' });
  }, [tone, key]);
}

export function focusField(field: string) {
  const el = document.getElementById(`fld-${field}`);
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  (el as HTMLElement).focus({ preventScroll: true });
}

/** Message bar pinned to the top of the page while scrolling. */
export function MessageBar({ tone, title, items, onClose }: { tone: Tone; title?: string; items: MessageItem[]; onClose?: () => void }) {
  useMascotReaction(tone, items.map((i) => i.id + i.text));
  if (!items.length && !title) return null;
  const t = TONES[tone];
  return (
    <div role={tone === 'error' ? 'alert' : 'status'} className={`sticky top-[calc(var(--shell-h,0px)+0.5rem)] z-30 scroll-mt-[calc(var(--shell-h,0px)+1rem)] rounded-lg border px-4 py-3 text-sm shadow-md ${t.box}`}>
      <div className="flex items-start gap-2.5">
        <t.icon className={`mt-0.5 h-4 w-4 shrink-0 ${t.iconCls}`} aria-hidden />
        <div className="min-w-0 flex-1">
          {title && <div className="font-semibold">{title}</div>}
          {items.length === 1 && !title ? (
            <MessageLine item={items[0]} />
          ) : (
            <ul className={title ? 'mt-1 space-y-0.5' : 'space-y-0.5'}>
              {items.map((i) => (
                <li key={i.id}>
                  <MessageLine item={i} />
                </li>
              ))}
            </ul>
          )}
        </div>
        {onClose && (
          <button type="button" onClick={onClose} className="rounded p-0.5 opacity-70 hover:opacity-100" aria-label="Dismiss">
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

function MessageLine({ item }: { item: MessageItem }) {
  return (
    <span>
      {item.text}
      {item.field && (
        <>
          {' '}
          <button type="button" onClick={() => focusField(item.field!)} className="font-medium underline underline-offset-2">
            Go to {item.fieldLabel || 'field'}
          </button>
        </>
      )}
    </span>
  );
}

export interface ToastItem extends MessageItem {
  tone: Tone;
}

/** Pop-up messages in the top-right corner. Success fades after 5 s; errors stay until closed. */
export function Toasts({ items, onClose }: { items: ToastItem[]; onClose: (id: string) => void }) {
  const newest = items[items.length - 1];
  useMascotReaction(newest?.tone ?? 'success', newest ? [newest.id] : []);
  useEffect(() => {
    const timers = items.filter((i) => i.tone === 'success').map((i) => setTimeout(() => onClose(i.id), 5000));
    return () => timers.forEach(clearTimeout);
  }, [items, onClose]);
  if (!items.length) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-4 z-50 flex w-[22rem] max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-col gap-2" aria-live="polite">
      {items.map((i) => {
        const t = TONES[i.tone];
        return (
          <div key={i.id} role={i.tone === 'error' ? 'alert' : 'status'} className={`pointer-events-auto flex items-start gap-2.5 rounded-lg border px-4 py-3 text-sm shadow-lg ${t.box}`}>
            <t.icon className={`mt-0.5 h-4 w-4 shrink-0 ${t.iconCls}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <MessageLine item={i} />
            </div>
            <button type="button" onClick={() => onClose(i.id)} className="rounded p-0.5 opacity-70 hover:opacity-100" aria-label="Dismiss">
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
