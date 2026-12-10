'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { Check, Eye, Mail, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { SavedDocTemplate } from '@/lib/db/schema';
import { addEmailTemplate, deleteDocTemplate, setActiveDocTemplate } from '@/lib/templates/actions';
import { DOC_SAMPLES, draftFromSample, type DocDraft } from '@/lib/templates/documents';
import type { EmailSample } from '@/lib/templates/email-samples';
import { DocPreview, type CompanyDetails } from './doc-preview';
import { useDialogFocus } from '@/components/ui/popover';

/** A page-size preview shrunk into a card. */
function Thumb({ draft, company }: { draft: DocDraft; company: CompanyDetails }) {
  return (
    <div className="pointer-events-none h-56 overflow-hidden rounded-t-lg border-b border-line bg-gray-100 p-2" aria-hidden>
      <div className="w-[250%] origin-top-left scale-[0.4] shadow-sm">
        <DocPreview draft={draft} company={company} />
      </div>
    </div>
  );
}

function PreviewDialog({ draft, company, title, onClose, actionHref }: { draft: DocDraft; company: CompanyDetails; title: string; onClose: () => void; actionHref: string }) {
  // Focus moves in on open, Escape closes, focus goes back to the Preview button after.
  const box = useRef<HTMLDivElement>(null);
  useDialogFocus(box, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div ref={box} className="my-8 w-full max-w-3xl rounded-xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-semibold">{title}</h2>
          <div className="flex items-center gap-2">
            <Link href={actionHref} className="btn-primary !py-1.5 text-sm">
              <Pencil className="h-4 w-4" /> Customise
            </Link>
            <button type="button" className="btn-ghost !px-2" onClick={onClose} aria-label="Close">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="bg-gray-100 p-4">
          <div className="shadow-sm">
            <DocPreview draft={draft} company={company} />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The document's templates: the active one, the workspace's saved ones and the ready-made samples,
 * each with a preview. "Customise" opens a sample (or saved template) in the editor.
 */
export function DocTemplateGallery({
  object,
  plural,
  saved,
  activeId,
  company,
  base,
  standard,
}: {
  object: string;
  plural: string;
  saved: SavedDocTemplate[];
  activeId: string;
  company: CompanyDetails;
  base: string;
  standard: { logoUrl?: string; footer?: string; signatory?: string };
}) {
  const router = useRouter();
  const [preview, setPreview] = useState<{ draft: DocDraft; title: string; href: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) setError(r.error ?? 'Something went wrong');
      router.refresh();
    });
  const active = saved.find((t) => t.id === activeId);

  return (
    <div className="space-y-6">
      <div className="card flex flex-wrap items-center gap-3 p-4 text-sm">
        <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-50 text-emerald-700">
          <Check className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">Active for all {plural}: {active ? active.name : 'Standard look'}</p>
          <p className="text-xs text-muted">{active ? 'Every print, PDF and customer link uses it.' : 'The look from Settings → Finance → Documents. Pick or customise a template below to change it.'}</p>
        </div>
        {active && (
          <button type="button" className="btn-ghost text-xs" disabled={pending} onClick={() => run(() => setActiveDocTemplate(object, ''))}>
            Use the standard look
          </button>
        )}
      </div>
      {error && <p className="text-sm text-red-700">{error}</p>}

      {saved.length > 0 && (
        <section>
          <h3 className="mb-2 font-semibold">Your templates</h3>
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {saved.map((t) => {
              const href = `${base}/document?id=${t.id}`;
              return (
                <li key={t.id} className={`card overflow-hidden ${t.id === activeId ? 'ring-2 ring-emerald-500' : ''}`}>
                  <Thumb draft={t} company={company} />
                  <div className="space-y-2 p-3 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{t.name}</span>
                      {t.id === activeId && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-800">Active</span>}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" className="btn-ghost !px-2 text-xs" onClick={() => setPreview({ draft: t, title: t.name, href })}>
                        <Eye className="h-3.5 w-3.5" /> Preview
                      </button>
                      <Link href={href} className="btn-ghost !px-2 text-xs">
                        <Pencil className="h-3.5 w-3.5" /> Edit
                      </Link>
                      {t.id !== activeId && (
                        <button type="button" className="btn-ghost !px-2 text-xs" disabled={pending} onClick={() => run(() => setActiveDocTemplate(object, t.id))}>
                          <Check className="h-3.5 w-3.5" /> Make active
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn-ghost !px-2 text-xs text-red-700"
                        disabled={pending}
                        onClick={() => {
                          if (confirm(`Delete the template “${t.name}”?`)) run(() => deleteDocTemplate(object, t.id));
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <h3 className="font-semibold">Ready-made templates</h3>
        <p className="mb-2 text-sm text-muted">Preview one, then Customise: put your business name, logo and address right on it and save it as your own.</p>
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {DOC_SAMPLES.map((s) => {
            const draft = draftFromSample(object, s.key, standard)!;
            const href = `${base}/document?sample=${s.key}`;
            return (
              <li key={s.key} className="card overflow-hidden">
                <Thumb draft={draft} company={company} />
                <div className="space-y-2 p-3 text-sm">
                  <p className="font-medium">{s.name}</p>
                  <p className="text-xs text-muted">{s.description}</p>
                  <div className="flex gap-1.5">
                    <button type="button" className="btn-ghost !px-2 text-xs" onClick={() => setPreview({ draft, title: s.name, href })}>
                      <Eye className="h-3.5 w-3.5" /> Preview
                    </button>
                    <Link href={href} className="btn-secondary !py-1 text-xs">
                      <Pencil className="h-3.5 w-3.5" /> Customise
                    </Link>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      {preview && <PreviewDialog draft={preview.draft} company={company} title={preview.title} actionHref={preview.href} onClose={() => setPreview(null)} />}
    </div>
  );
}

/** Ready-made email templates for the object: preview, then add to the workspace and open it to change. */
export function EmailSampleList({ object, samples, added, recordHref }: { object: string; samples: EmailSample[]; added: string[]; recordHref: string }) {
  const router = useRouter();
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; href?: string } | null>(null);
  const [pending, start] = useTransition();
  if (!samples.length) return <p className="text-sm text-muted">No ready-made email templates for this record yet. Create your own below.</p>;
  return (
    <div className="space-y-2">
      {msg && (
        <p className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}{' '}
          {msg.href && (
            <Link href={msg.href} className="font-medium underline">
              Open it to change the sender or recipients
            </Link>
          )}
        </p>
      )}
      <ul className="divide-y divide-line rounded-lg border border-line bg-white">
        {samples.map((s) => {
          const has = added.includes(s.name);
          return (
            <li key={s.key} className="p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Mail className="h-4 w-4 text-muted" />
                <span className="font-medium">{s.name}</span>
                <span className="text-xs text-muted">To: {s.sendTo === 'Record Contact' ? "the record's contact" : s.sendTo === 'Customer' ? 'the customer' : s.sendTo === 'Record Owner' ? 'the owner' : 'an address you set'}{s.ccOwner ? ' · CC the owner' : ''}</span>
                <span className="ml-auto flex gap-1.5">
                  <button type="button" className="btn-ghost !px-2 text-xs" onClick={() => setOpen(open === s.key ? null : s.key)} aria-expanded={open === s.key}>
                    <Eye className="h-3.5 w-3.5" /> {open === s.key ? 'Hide' : 'Preview'}
                  </button>
                  {has ? (
                    <span className="inline-flex items-center gap-1 px-2 text-xs text-emerald-700">
                      <Check className="h-3.5 w-3.5" /> Added
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-secondary !py-1 text-xs"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const r = await addEmailTemplate(object, s.key);
                          setMsg(r.ok ? { ok: true, text: r.message ?? 'Added.', href: r.id ? `${recordHref}/${r.id}` : undefined } : { ok: false, text: r.error });
                          router.refresh();
                        })
                      }
                    >
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  )}
                </span>
              </div>
              {open === s.key && (
                <div className="mt-2 rounded-md bg-gray-50 p-3">
                  <p className="text-xs text-muted">Subject</p>
                  <p className="font-medium">{s.subject}</p>
                  <p className="mt-2 text-xs text-muted">Message</p>
                  <p className="whitespace-pre-line">{s.body}</p>
                  <p className="mt-2 text-xs text-muted">Words in {'{{ }}'} are filled in from the record when the email is written.</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
