'use client';

import { useRef, useState, useTransition } from 'react';
import { Share2, Trash2, X } from 'lucide-react';
import { recordSharing, shareRecord, unshareRecord } from '@/lib/security/actions';
import { useDialogFocus } from '@/components/ui/popover';

type Data = NonNullable<Awaited<ReturnType<typeof recordSharing>>>;

const DEFAULTS: Record<string, string> = {
  private: 'Private: only the owner, the roles above them and the people below',
  read: 'Public Read Only: everyone can see it; only the owner and above can change it',
  readwrite: 'Public Read/Write: everyone can see and change it',
};

/** Share one record with particular users, on top of the object's sharing default. */
export function ShareButton({ object, id, label }: { object: string; id: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<Data | null>(null);
  const [userId, setUserId] = useState('');
  const [access, setAccess] = useState('read');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const load = () =>
    start(async () => {
      const d = await recordSharing(object, id);
      setData(d);
    });
  const act = (fn: () => ReturnType<typeof shareRecord>) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: r.message || 'Saved.' } : { ok: false, text: r.error });
      if (r.ok) {
        setUserId('');
        setData(await recordSharing(object, id));
      }
    });
  const shared = new Set(data?.shares.map((s) => s.userId));

  return (
    <>
      <button
        type="button"
        className="btn-secondary"
        onClick={() => {
          setOpen(true);
          setMsg(null);
          load();
        }}
        title={`Share this ${label.toLowerCase()} with particular people`}
      >
        <Share2 className="h-4 w-4" /> Share
      </button>
      {open && (
        <ShareDialog label={label} onClose={() => setOpen(false)}>
            {!data ? (
              <p className="text-sm text-muted">{pending ? 'Loading…' : 'You can’t see this record’s sharing.'}</p>
            ) : (
              <>
                <p className="rounded-md bg-gray-50 px-3 py-2 text-xs text-muted">Everyone: {DEFAULTS[data.defaultSharing] ?? data.defaultSharing}</p>
                <div>
                  <h3 className="mb-1 text-sm font-medium">Also shared with</h3>
                  {data.shares.length === 0 ? (
                    <p className="text-sm text-muted">Nobody yet.</p>
                  ) : (
                    <ul className="divide-y divide-line rounded-md border border-line">
                      {data.shares.map((s) => (
                        <li key={s.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                          <span className="font-medium">{s.name}</span>
                          <span className="text-muted">{s.access === 'edit' ? 'Read/Write' : 'Read Only'}</span>
                          {data.canManage && (
                            <button
                              type="button"
                              className="btn-ghost ml-auto !p-1 !text-red-600"
                              disabled={pending}
                              onClick={() => {
                                if (!window.confirm(`Stop sharing this ${label.toLowerCase()} with ${s.name}?`)) return;
                                act(() => unshareRecord(object, id, s.id));
                              }}
                              aria-label={`Stop sharing with ${s.name}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {data.canManage ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select className="field-input !w-56" value={userId} onChange={(e) => setUserId(e.target.value)} aria-label="User">
                      <option value="">Choose a user…</option>
                      {data.people
                        .filter((p) => !shared.has(p.id))
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </select>
                    <select className="field-input !w-36" value={access} onChange={(e) => setAccess(e.target.value)} aria-label="Access">
                      <option value="read">Read Only</option>
                      <option value="edit">Read/Write</option>
                    </select>
                    <button type="button" className="btn-primary" disabled={!userId || pending} onClick={() => act(() => shareRecord(object, id, userId, access))}>
                      Share
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-muted">Only the owner, their managers or someone with Modify All can change this.</p>
                )}
                {msg && (
                  <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
                    {msg.text}
                  </p>
                )}
              </>
            )}
        </ShareDialog>
      )}
    </>
  );
}

/** The modal frame: focus moves in on open, Escape or a click outside closes it. */
function ShareDialog({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, onClose);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/30 p-4" role="dialog" aria-modal="true" aria-labelledby="share-title" onClick={onClose}>
      <div ref={box} className="card w-full max-w-lg space-y-4 p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2">
          <h2 id="share-title" className="text-lg font-semibold">
            Share {label.toLowerCase()}
          </h2>
          <button type="button" className="btn-ghost ml-auto !p-1.5" onClick={onClose} aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
