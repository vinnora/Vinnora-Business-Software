'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Undo2 } from 'lucide-react';
import { undoImport } from '@/lib/import/actions';

/** Takes back everything an import created, after asking. */
export function UndoImport({ importId, count, what, onDone }: { importId: string; count: number; what: string; onDone?: () => void }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);

  async function run() {
    setBusy(true);
    let removed = 0;
    const kept: { name: string; error: string }[] = [];
    try {
      for (;;) {
        const r = await undoImport(importId, kept.length);
        if (!r.ok) {
          setSaid({ ok: false, text: r.error });
          return;
        }
        removed += r.removed;
        kept.push(...r.kept);
        if (r.done) break;
      }
      setSaid({ ok: !kept.length, text: `${removed.toLocaleString('en-IN')} moved to the recycle bin.${kept.length ? ` ${kept.length} could not be removed: ${kept.slice(0, 5).map((k) => k.error).join(' ')}` : ''}` });
      onDone?.();
      router.refresh();
    } catch {
      setSaid({ ok: false, text: `The connection was interrupted after ${removed} were removed. Try again to remove the rest.` });
    } finally {
      setBusy(false);
      setAsking(false);
    }
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-sm">
      {asking ? (
        <>
          <span>
            Move {count.toLocaleString('en-IN')} {what} to the recycle bin?
          </span>
          <button type="button" className="btn-danger" disabled={busy} onClick={run}>
            {busy ? 'Removing…' : 'Yes, take it back'}
          </button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => setAsking(false)}>
            Keep them
          </button>
        </>
      ) : (
        !(said?.ok) && (
          <button type="button" className="btn-secondary" onClick={() => setAsking(true)}>
            <Undo2 className="h-4 w-4" /> Undo this import
          </button>
        )
      )}
      {said && (
        <span role="status" className={said.ok ? 'text-emerald-700' : 'text-red-700'}>
          {said.text}
        </span>
      )}
    </span>
  );
}
