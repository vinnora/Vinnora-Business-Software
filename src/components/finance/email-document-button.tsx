'use client';

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { Mail } from 'lucide-react';
import { documentRecipient, emailDocument } from '@/lib/finance/email-document';
import { Popover } from '@/components/ui/popover';

/** Email a quotation, order or invoice to the customer, with links to view it and to pay. */
export function EmailDocumentButton({ object, id, appHref, label }: { object: string; id: string; appHref: string; label: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const toggle = () => {
    setMsg(null);
    if (open) return setOpen(false);
    setOpen(true);
    if (!to) start(async () => setTo(await documentRecipient(object, id)));
  };

  return (
    <span className="relative inline-flex">
      <button ref={btn} type="button" className="btn-secondary" onClick={toggle} aria-expanded={open} aria-haspopup="dialog" title={`Email this ${label.toLowerCase()} with links to view and pay`}>
        <Mail className="h-4 w-4" /> Email
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={btn} align="right" label={`Email this ${label.toLowerCase()}`} className="w-80 max-w-[92vw]">
        <form
          className="space-y-2 p-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await emailDocument(object, id, to, appHref, note);
              setMsg(r.ok ? { ok: true, text: r.message } : { ok: false, text: r.error });
              if (r.ok) router.refresh();
            });
          }}
        >
          <label className="block text-sm font-medium" htmlFor="email-doc-to">
            Send to
          </label>
          <input id="email-doc-to" className="field-input w-full" value={to} onChange={(e) => setTo(e.target.value)} placeholder="accounts@customer.in" autoFocus />
          <p className="text-xs text-muted">Separate several addresses with commas. Replies come to you.</p>
          <label className="block text-sm font-medium" htmlFor="email-doc-note">
            Message <span className="font-normal text-muted">(optional)</span>
          </label>
          <textarea id="email-doc-note" className="field-input w-full" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex items-center gap-2">
            <button className="btn-primary" disabled={pending}>
              {pending ? 'Sending…' : 'Send'}
            </button>
            <button type="button" className="btn-secondary" onClick={() => setOpen(false)}>
              Close
            </button>
          </div>
          {msg && (
            <p role="status" className={`text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
              {msg.text}
            </p>
          )}
        </form>
      </Popover>
    </span>
  );
}
