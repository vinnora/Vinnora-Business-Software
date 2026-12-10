'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { ObjectIcon } from '@/components/icons';
import { captureBill, rereadDocument } from '@/lib/finance/capture/actions';
import { captureReceipt } from '@/lib/finance/expense-actions';

const ACCEPT = 'application/pdf,image/jpeg,image/png,image/webp,image/gif';
const PARALLEL = 3;
const MAX_MB = 10;

interface Item {
  key: string;
  name: string;
  state: 'waiting' | 'uploading' | 'done' | 'error';
  note?: string;
}

/** Upload many bills (or expense receipts) at once (drag and drop or choose), or photograph one with the phone camera. */
export function BillCapture({ kind = 'bill' }: { kind?: 'bill' | 'receipt' }) {
  const noun = kind === 'receipt' ? 'receipt' : 'bill';
  const router = useRouter();
  const [items, setItems] = useState<Item[]>([]);
  const [over, setOver] = useState(false);
  const busy = items.some((i) => i.state === 'waiting' || i.state === 'uploading');
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);

  const set = (key: string, patch: Partial<Item>) => setItems((list) => list.map((i) => (i.key === key ? { ...i, ...patch } : i)));

  async function send(files: File[], source: 'Upload' | 'Camera Scan') {
    if (!files.length) return;
    const batch = files.map((f, n) => ({ file: f, item: { key: `${Date.now()}-${n}-${f.name}`, name: f.name || 'photo.jpg', state: 'waiting' as const } }));
    setItems((list) => [...batch.map((b) => b.item), ...list].slice(0, 500));
    const queue = [...batch];
    const worker = async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const { file, item } = next;
        if (file.size > MAX_MB * 1024 * 1024) {
          set(item.key, { state: 'error', note: `Larger than ${MAX_MB} MB` });
          continue;
        }
        set(item.key, { state: 'uploading' });
        try {
          const form = new FormData();
          form.set('file', file);
          form.set('source', source);
          if (kind === 'receipt') {
            const r = await captureReceipt(form);
            set(item.key, r.ok ? { state: 'done', note: r.message } : { state: 'error', note: r.error });
          } else {
            const r = await captureBill(form);
            set(item.key, r.ok ? { state: 'done', note: r.name } : { state: 'error', note: r.error });
          }
        } catch {
          set(item.key, { state: 'error', note: 'Upload failed. Check the connection and try again.' });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, batch.length) }, worker));
    router.refresh();
  }

  const done = items.filter((i) => i.state === 'done').length;
  const failed = items.filter((i) => i.state === 'error').length;

  return (
    <section className="card space-y-3 p-4">
      <div
        className={`flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed px-4 py-8 text-center transition ${over ? 'border-el bg-el-tint' : 'border-line'}`}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void send(Array.from(e.dataTransfer.files), 'Upload');
        }}
      >
        <ObjectIcon name="scan" className="h-8 w-8 text-el" />
        <p className="text-sm">
          Drop PDFs or photos of {noun}s here — one or hundreds at a time.
          <br />
          <span className="text-xs text-muted">PDF, JPEG, PNG or WebP, up to {MAX_MB} MB each. One {noun} per file.</span>
        </p>
        <div className="flex flex-wrap justify-center gap-2">
          <button type="button" className="btn-primary" onClick={() => camera.current?.click()}>
            <ObjectIcon name="smartphone" className="h-4 w-4" /> Scan with camera
          </button>
          <button type="button" className="btn-secondary" onClick={() => pick.current?.click()}>
            Choose files
          </button>
        </div>
        <input
          ref={pick}
          type="file"
          multiple
          accept={ACCEPT}
          className="hidden"
          onChange={(e) => {
            void send(Array.from(e.target.files ?? []), 'Upload');
            e.target.value = '';
          }}
        />
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            void send(Array.from(e.target.files ?? []), 'Camera Scan');
            e.target.value = '';
          }}
        />
      </div>

      {items.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs text-muted" aria-live="polite">
            {busy ? `Uploading… ${done} of ${items.length} added` : `${done} added${failed ? `, ${failed} not added` : ''}. They are read in the background; this page updates as they finish.`}
          </p>
          <ul className="max-h-48 space-y-1 overflow-y-auto text-xs">
            {items.map((i) => (
              <li key={i.key} className="flex items-center gap-2">
                <span
                  className={`inline-block h-2 w-2 shrink-0 rounded-full ${i.state === 'done' ? 'bg-emerald-500' : i.state === 'error' ? 'bg-red-500' : i.state === 'uploading' ? 'animate-pulse bg-blue-500' : 'bg-gray-300'}`}
                />
                <span className="truncate">{i.name}</span>
                {i.note && <span className={i.state === 'error' ? 'text-red-600' : 'text-muted'}>— {i.note}</span>}
              </li>
            ))}
          </ul>
          {!busy && (
            <button type="button" className="btn-ghost text-xs" onClick={() => setItems([])}>
              Clear list
            </button>
          )}
        </div>
      )}
    </section>
  );
}

/** Refreshes the page every few seconds while documents are being read. */
export function QueueWatcher({ waiting }: { waiting: number }) {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(t);
  }, [router]);
  return (
    <p className="flex items-center gap-2 border-b border-line bg-blue-50 px-4 py-2 text-xs text-blue-900" aria-live="polite">
      <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-blue-500" />
      Reading {waiting} document{waiting === 1 ? '' : 's'}…
    </p>
  );
}

export function DocumentActions({ id, appHref }: { id: string; appHref: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState('');
  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        className="btn-secondary whitespace-nowrap text-xs"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await rereadDocument(id, appHref);
            if (!r.ok) setError(r.error ?? 'Could not queue it');
            else router.refresh();
          })
        }
      >
        {pending ? 'Queuing…' : 'Read again'}
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </div>
  );
}
