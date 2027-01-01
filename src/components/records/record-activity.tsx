'use client';

/** Activity timeline, comments (with @mentions), files and field history on a record page. */
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { Activity, ArrowRight, FileText, History, Loader2, MessageSquare, Paperclip, Pencil, Trash2, Upload } from 'lucide-react';
import { ActivityTimeline } from '@/components/records/activity-timeline';
import type { TimelineItem } from '@/lib/crm/timeline';
import { FieldValue, type DisplayField } from '@/components/records/field-value';
import { addComment, deleteComment, deleteFile, editComment } from '@/lib/data/collab-actions';
import type { CommentView, FileView } from '@/lib/data/collab';
import { DOCUMENT_KINDS, OTHER_DOCUMENT } from '@/lib/data/file-labels';
import type { HistoryEntry } from '@/lib/data/history';
import { formatDateTimeIN } from '@/lib/india';

type Tab = 'activity' | 'comments' | 'files' | 'history';

export function RecordActivity({
  object,
  objectLabel,
  recordId,
  canEdit,
  canModerate,
  currentUserId,
  comments,
  files,
  history,
  historyEnabled,
  historySettingsHref,
  fields,
  appHref,
  timeline,
  canLog,
}: {
  object: string;
  objectLabel: string;
  recordId: string;
  canEdit: boolean;
  /** Modify All: may delete anyone's comments. */
  canModerate: boolean;
  currentUserId: string;
  comments: CommentView[];
  files: FileView[];
  history: HistoryEntry[];
  historyEnabled: boolean;
  /** Settings link to switch history on (admins only). */
  historySettingsHref?: string;
  fields: Record<string, DisplayField & { label: string }>;
  appHref: string;
  /** Calls, follow-ups, meetings and messages. */
  timeline: TimelineItem[];
  /** May log calls, follow-ups and meetings here. */
  canLog: boolean;
}) {
  const [tab, setTab] = useState<Tab>('activity');
  const tabs: { key: Tab; label: string; icon: typeof MessageSquare; count?: number }[] = [
    { key: 'activity', label: 'Activity', icon: Activity },
    { key: 'comments', label: 'Comments', icon: MessageSquare, count: comments.length },
    { key: 'files', label: 'Files', icon: Paperclip, count: files.length },
    { key: 'history', label: 'History', icon: History },
  ];
  return (
    <section className="card">
      <div role="tablist" aria-label="Activity" className="flex border-b border-line px-2">
        {tabs.map((t) => (
          <button
            key={t.key}
            role="tab"
            type="button"
            id={`act-tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls={`act-panel-${t.key}`}
            onClick={() => setTab(t.key)}
            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-sm ${tab === t.key ? 'border-[var(--el-primary)] font-medium text-el-dark' : 'border-transparent text-gray-600 hover:text-ink'}`}
          >
            <t.icon className="h-4 w-4 phone:hidden" /> {t.label}
            {t.count !== undefined && t.count > 0 && <span className="rounded-full bg-gray-100 px-1.5 text-xs">{t.count}</span>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`act-panel-${tab}`} aria-labelledby={`act-tab-${tab}`} className="p-4">
        {tab === 'activity' && <ActivityTimeline items={timeline} object={object} recordId={recordId} appHref={appHref} canLog={canLog} />}
        {tab === 'comments' && <Comments recordId={recordId} object={object} comments={comments} currentUserId={currentUserId} canModerate={canModerate} />}
        {tab === 'files' && <Files object={object} recordId={recordId} files={files} canEdit={canEdit} currentUserId={currentUserId} />}
        {tab === 'history' &&
          (historyEnabled || history.length ? (
            <HistoryList history={history} fields={fields} appHref={appHref} objectLabel={objectLabel} />
          ) : (
            <p className="text-sm text-muted">
              Field history is switched off for this object.{' '}
              {historySettingsHref && (
                <Link href={historySettingsHref} className="text-el hover:underline">
                  Turn it on in Settings
                </Link>
              )}
            </p>
          ))}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Comments                                                            */
/* ------------------------------------------------------------------ */

/** Comment text with @mentions highlighted. */
function CommentBody({ c }: { c: CommentView }) {
  if (!c.mentions.length) return <p className="whitespace-pre-wrap break-words text-sm">{c.body}</p>;
  const names = c.mentions.map((m) => `@${m.name}`).sort((a, b) => b.length - a.length);
  const re = new RegExp(`(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'g');
  return (
    <p className="whitespace-pre-wrap break-words text-sm">
      {c.body.split(re).map((part, i) =>
        names.includes(part) ? (
          <span key={i} className="rounded bg-el-tint px-0.5 font-medium text-el-dark">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </p>
  );
}

function Comments({ object, recordId, comments, currentUserId, canModerate }: { object: string; recordId: string; comments: CommentView[]; currentUserId: string; canModerate: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-4">
      <Composer
        key="new"
        placeholder="Write a comment… type @ to mention someone"
        submitLabel="Comment"
        onSubmit={async (body, mentions) => {
          const r = await addComment(object, recordId, body, mentions);
          if (!r.ok) return r.error;
          router.refresh();
          return null;
        }}
      />
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {comments.length === 0 ? (
        <p className="text-sm text-muted">No comments yet.</p>
      ) : (
        <ul className="space-y-3">
          {comments.map((c) => (
            <li key={c.id} className="rounded-lg border border-line p-3">
              <div className="mb-1 flex items-center gap-2 text-xs text-muted">
                <span className="grid h-6 w-6 place-items-center rounded-full bg-el text-[11px] font-semibold text-white" aria-hidden>
                  {c.author.slice(0, 1).toUpperCase()}
                </span>
                <span className="font-medium text-ink">{c.author}</span>
                <span>{formatDateTimeIN(c.at)}</span>
                {c.edited && <span>(edited)</span>}
                <span className="ml-auto flex gap-1">
                  {c.authorId === currentUserId && editing !== c.id && (
                    <button type="button" className="btn-ghost !p-1" onClick={() => setEditing(c.id)} aria-label="Edit comment">
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  )}
                  {(c.authorId === currentUserId || canModerate) && (
                    <button
                      type="button"
                      className="btn-ghost !p-1 !text-red-600"
                      disabled={pending}
                      aria-label="Delete comment"
                      onClick={() =>
                        confirm('Delete this comment?') &&
                        start(async () => {
                          const r = await deleteComment(c.id);
                          if (!r.ok) setError(r.error);
                          else router.refresh();
                        })
                      }
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </span>
              </div>
              {editing === c.id ? (
                <Composer
                  initial={c.body}
                  initialMentions={c.mentions}
                  submitLabel="Save"
                  onCancel={() => setEditing(null)}
                  onSubmit={async (body, mentions) => {
                    const r = await editComment(c.id, body, mentions);
                    if (!r.ok) return r.error;
                    setEditing(null);
                    router.refresh();
                    return null;
                  }}
                />
              ) : (
                <CommentBody c={c} />
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Text box with @mention suggestions (people in the workspace). */
function Composer({
  initial = '',
  initialMentions = [],
  placeholder,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: string;
  initialMentions?: { id: string; name: string }[];
  placeholder?: string;
  submitLabel: string;
  /** Returns an error message, or null when saved. */
  onSubmit: (body: string, mentions: string[]) => Promise<string | null>;
  onCancel?: () => void;
}) {
  const [text, setText] = useState(initial);
  const [mentions, setMentions] = useState(initialMentions);
  const [query, setQuery] = useState<{ q: string; start: number } | null>(null);
  const [people, setPeople] = useState<{ id: string; name: string; sub?: string }[]>([]);
  const [active, setActive] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const lookFor = (q: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      const r = await fetch(`/api/lookup?object=User&q=${encodeURIComponent(q)}`);
      setPeople(r.ok ? await r.json() : []);
      setActive(0);
    }, 150);
  };

  const onChange = (value: string, caret: number) => {
    setText(value);
    // An @ at the start or after a space, followed by up to 30 name characters, opens suggestions.
    const m = /(^|\s)@([^\s@]{0,30})$/.exec(value.slice(0, caret));
    if (m) {
      const q = m[2];
      setQuery({ q, start: caret - q.length - 1 });
      lookFor(q);
    } else setQuery(null);
  };

  const pick = (p: { id: string; name: string }) => {
    if (!query) return;
    const before = text.slice(0, query.start);
    const after = text.slice(query.start + 1 + query.q.length);
    const next = `${before}@${p.name} ${after}`;
    setText(next);
    setMentions((ms) => (ms.some((m) => m.id === p.id) ? ms : [...ms, { id: p.id, name: p.name }]));
    setQuery(null);
    requestAnimationFrame(() => {
      const pos = before.length + p.name.length + 2;
      box.current?.focus();
      box.current?.setSelectionRange(pos, pos);
    });
  };

  const submit = () =>
    start(async () => {
      setError(null);
      const err = await onSubmit(
        text,
        mentions.filter((m) => text.includes(`@${m.name}`)).map((m) => m.id),
      );
      if (err) setError(err);
      else if (!onCancel) {
        setText('');
        setMentions([]);
      }
    });

  return (
    <div className="relative">
      <textarea
        ref={box}
        value={text}
        rows={onCancel ? 3 : 2}
        placeholder={placeholder}
        aria-label={placeholder || 'Comment'}
        className="field-input min-h-16 resize-y"
        onChange={(e) => onChange(e.target.value, e.target.selectionStart)}
        onKeyDown={(e) => {
          if (query && people.length) {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              return setActive((a) => Math.min(a + 1, people.length - 1));
            }
            if (e.key === 'ArrowUp') {
              e.preventDefault();
              return setActive((a) => Math.max(a - 1, 0));
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              e.preventDefault();
              return pick(people[active]);
            }
          }
          if (e.key === 'Escape') setQuery(null);
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) submit();
        }}
        onBlur={() => setTimeout(() => setQuery(null), 150)}
      />
      {query && people.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-56 w-64 overflow-auto rounded-md border border-line bg-white py-1 shadow-lg" role="listbox" aria-label="People">
          {people.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === active}>
              <button type="button" className={`w-full px-3 py-1.5 text-left text-sm ${i === active ? 'bg-el-tint' : 'hover:bg-el-tint'}`} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p)}>
                <div>{p.name}</div>
                {p.sub && <div className="text-xs text-muted">{p.sub}</div>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-600">
          {error}
        </p>
      )}
      <div className="mt-2 flex items-center justify-end gap-2">
        <span className="mr-auto text-xs text-muted phone:invisible">Ctrl+Enter to send</span>
        {onCancel && (
          <button type="button" className="btn-secondary !py-1" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" className="btn-primary !py-1" disabled={pending || !text.trim()} onClick={submit}>
          {pending ? 'Saving…' : submitLabel}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Files                                                               */
/* ------------------------------------------------------------------ */

const sizeText = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(0)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

function Files({ object, recordId, files, canEdit, currentUserId }: { object: string; recordId: string; files: FileView[]; canEdit: boolean; currentUserId: string }) {
  const router = useRouter();
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [pending, start] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  // Objects with named documents (a vehicle's RC, a driver's licence, a fuel bill): which one is being attached.
  const docs = DOCUMENT_KINDS[object];
  const have = new Set(files.map((f) => f.label).filter(Boolean));
  const [kind, setKind] = useState(docs?.kinds.find((k) => !have.has(k)) ?? docs?.kinds[0] ?? '');

  const upload = (list: FileList | File[]) => {
    const arr = [...list];
    if (!arr.length) return;
    const big = arr.find((f) => f.size > 10 * 1024 * 1024);
    if (big) return setError(`“${big.name}” is larger than 10 MB`);
    setError(null);
    const fd = new FormData();
    fd.set('object', object);
    fd.set('recordId', recordId);
    if (docs && kind) fd.set('label', kind);
    for (const f of arr) fd.append('file', f);
    // XMLHttpRequest reports upload progress; fetch doesn't.
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files');
    xhr.upload.onprogress = (e) => e.lengthComputable && setProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      setProgress(null);
      let body: { error?: string } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 400) setError(body.error || 'Upload failed');
      else router.refresh();
    };
    xhr.onerror = () => {
      setProgress(null);
      setError('Upload failed. Check your connection and try again.');
    };
    setProgress(0);
    xhr.send(fd);
  };

  return (
    <div className="space-y-3">
      {docs && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {docs.kinds
            .filter((k) => k !== OTHER_DOCUMENT)
            .map((k, i) => (
              <span key={k} className={`rounded-full border px-2 py-0.5 text-xs ${have.has(k) ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : i < docs.expected ? 'border-red-200 bg-red-50 font-medium text-red-700' : 'border-line text-muted'}`}>
                {k}
                {have.has(k) ? ' ✓' : i < docs.expected ? ' missing' : ''}
              </span>
            ))}
          {canEdit && (
            <label className="ml-auto flex items-center gap-2 text-muted">
              Attach as
              <select className="field-input !w-auto" value={kind} onChange={(e) => setKind(e.target.value)}>
                {docs.kinds.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {canEdit && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            upload(e.dataTransfer.files);
          }}
          className={`rounded-lg border-2 border-dashed px-4 py-5 text-center text-sm ${drag ? 'border-[var(--el-primary)] bg-el-tint' : 'border-line'}`}
        >
          {progress !== null ? (
            <div className="space-y-1.5">
              <p className="text-muted">Uploading… {progress}%</p>
              <div className="mx-auto h-1.5 w-48 overflow-hidden rounded-full bg-gray-200">
                <div className="h-full bg-el transition-all" style={{ width: `${progress}%` }} />
              </div>
            </div>
          ) : (
            <>
              <Upload className="mx-auto h-5 w-5 text-muted" />
              <p className="mt-1 text-muted">
                <span className="phone:hidden">Drop files here or </span>
                <button type="button" className="font-medium text-el hover:underline" onClick={() => input.current?.click()}>
                  choose files
                </button>
              </p>
              <p className="text-xs text-muted">Up to 10 MB each</p>
            </>
          )}
          <input ref={input} type="file" multiple className="sr-only" onChange={(e) => e.target.files && upload(e.target.files)} tabIndex={-1} aria-hidden />
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}
      {files.length === 0 ? (
        <p className="text-sm text-muted">No files yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {files.map((f) => (
            <li key={f.id} className="flex items-center gap-3 py-2">
              {f.contentType.startsWith('image/') ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={`/api/files/${f.id}`} alt="" className="h-10 w-10 shrink-0 rounded border border-line object-cover" loading="lazy" />
              ) : (
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded border border-line bg-gray-50">
                  <FileText className="h-5 w-5 text-muted" />
                </span>
              )}
              <div className="min-w-0 flex-1">
                <a href={`/api/files/${f.id}`} target="_blank" rel="noopener" className="block truncate text-sm font-medium text-el hover:underline">
                  {f.fileName}
                </a>
                <p className="text-xs text-muted">
                  {f.label && <span className="mr-1.5 rounded bg-el-tint px-1.5 py-0.5 font-medium text-el">{f.label}</span>}
                  {sizeText(f.size)} · {f.uploadedBy} · {formatDateTimeIN(f.at)}
                </p>
              </div>
              <a href={`/api/files/${f.id}?download=1`} className="btn-ghost !p-1 text-xs" aria-label={`Download ${f.fileName}`}>
                Download
              </a>
              {(canEdit || f.uploadedById === currentUserId) && (
                <button
                  type="button"
                  className="btn-ghost !p-1 !text-red-600"
                  disabled={pending}
                  aria-label={`Delete ${f.fileName}`}
                  onClick={() =>
                    confirm(`Delete “${f.fileName}”?`) &&
                    start(async () => {
                      const r = await deleteFile(object, f.id);
                      if (!r.ok) setError(r.error);
                      else router.refresh();
                    })
                  }
                >
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

function HistoryList({ history, fields, appHref, objectLabel }: { history: HistoryEntry[]; fields: Record<string, DisplayField & { label: string }>; appHref: string; objectLabel: string }) {
  if (!history.length) return <p className="text-sm text-muted">No changes recorded yet. Changes made from now on will show here.</p>;
  return (
    <ol className="space-y-2.5">
      {history.map((h) => {
        const f = h.field ? fields[h.field] : undefined;
        return (
          <li key={h.id} className="border-l-2 border-line pl-3 text-sm">
            <p className="text-xs text-muted">
              {formatDateTimeIN(h.at)} · {h.by}
            </p>
            {h.event === 'created' && <p>Created this {objectLabel.toLowerCase()}.</p>}
            {h.event === 'deleted' && <p>Moved this {objectLabel.toLowerCase()} to the recycle bin.</p>}
            {h.event === 'merged' && <p>Merged in {typeof h.newValue === 'string' ? h.newValue : 'duplicate records'}.</p>}
            {h.event === 'updated' && (
              <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                <span className="font-medium">{f?.label || h.field}</span>
                {f?.type === 'encrypted' ? (
                  <span className="text-muted">changed</span>
                ) : (
                  <>
                    <span className="text-muted">
                      {f ? <FieldValue field={f} value={h.oldValue} refName={h.oldName} appHref={appHref} /> : String(h.oldValue ?? '—')}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-muted" aria-label="changed to" />
                    <span>{f ? <FieldValue field={f} value={h.newValue} refName={h.newName} appHref={appHref} /> : String(h.newValue ?? '—')}</span>
                  </>
                )}
              </p>
            )}
          </li>
        );
      })}
    </ol>
  );
}
