'use client';

import { useEffect, useMemo, useState } from 'react';

export interface PublicQuestion {
  id: string;
  title: string;
  type: string;
  choices: string[];
  required: boolean;
  help: string;
  imageUrl: string;
  showIf: string | null;
  showIfAnswer: string[];
}
type Answers = Record<string, string | string[]>;

const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

function shown(q: PublicQuestion, a: Answers, byId: Map<string, PublicQuestion>, depth = 0): boolean {
  if (!q.showIf || depth > 20) return true;
  const p = byId.get(q.showIf);
  if (!p) return true;
  if (!shown(p, a, byId, depth + 1)) return false;
  const given = list(a[p.id]).map((x) => x.toLowerCase());
  return q.showIfAnswer.length ? given.some((g) => q.showIfAnswer.includes(g)) : given.length > 0;
}

/** A picture that opens full size when tapped. */
function Picture({ src, title }: { src: string; title: string }) {
  const [big, setBig] = useState(false);
  const alt = `Picture for “${title}”`;
  return (
    <>
      <button type="button" onClick={() => setBig(true)} className="mt-2 block cursor-zoom-in rounded-md" aria-label={`${alt}: open full size`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} className="max-h-56 rounded-md border border-slate-200 object-contain" />
      </button>
      {big && (
        <button type="button" onClick={() => setBig(false)} className="fixed inset-0 z-50 flex cursor-zoom-out items-center justify-center bg-black/80 p-4" aria-label="Close picture">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt={alt} className="max-h-full max-w-full rounded" />
        </button>
      )}
    </>
  );
}

/** Types answered with a group of choices or buttons (labelled as a group, not a single field). */
const GROUPED = ['Single choice', 'Multiple choice', 'Score 0–10', 'Stars 1–5'];

/** The question's title: a <label> for one field, else the name of the group (by id). */
function Title({ q, base, className }: { q: { title: string; type: string; required?: boolean }; base: string; className: string }) {
  const body = (
    <>
      {q.title}
      {q.required && <span className="text-rose-600"> *</span>}
    </>
  );
  return GROUPED.includes(q.type) ? (
    <p id={`${base}-title`} className={className}>
      {body}
    </p>
  ) : (
    <label id={`${base}-title`} htmlFor={`${base}-field`} className={`block ${className}`}>
      {body}
    </label>
  );
}

function Field({ q, base, value, set }: { q: PublicQuestion; base: string; value: string | string[] | undefined; set: (v: string | string[]) => void }) {
  const input = 'mt-2 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none';
  const v = list(value);
  const id = `${base}-field`;
  const titled = `${base}-title`;
  const help = q.help ? `${base}-help` : undefined;
  switch (q.type) {
    case 'Single choice':
      return (
        <fieldset className="mt-2 space-y-1.5" aria-labelledby={titled} aria-describedby={help}>
          {q.choices.map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm text-slate-800">
              <input type="radio" name={base} checked={v[0] === c} onChange={() => set(c)} /> {c}
            </label>
          ))}
        </fieldset>
      );
    case 'Multiple choice':
      return (
        <fieldset className="mt-2 space-y-1.5" aria-labelledby={titled} aria-describedby={help}>
          {q.choices.map((c) => (
            <label key={c} className="flex items-center gap-2 text-sm text-slate-800">
              <input type="checkbox" checked={v.includes(c)} onChange={(e) => set(e.target.checked ? [...v, c] : v.filter((x) => x !== c))} /> {c}
            </label>
          ))}
        </fieldset>
      );
    case 'Dropdown':
      return (
        <select id={id} aria-describedby={help} className={input} value={v[0] ?? ''} onChange={(e) => set(e.target.value)}>
          <option value="">Choose…</option>
          {q.choices.map((c) => (
            <option key={c}>{c}</option>
          ))}
        </select>
      );
    case 'Score 0–10':
    case 'Stars 1–5': {
      const nums = q.type === 'Score 0–10' ? Array.from({ length: 11 }, (_, i) => i) : [1, 2, 3, 4, 5];
      return (
        <div role="group" aria-labelledby={titled} aria-describedby={help} className="mt-2 flex flex-wrap gap-1.5">
          {nums.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={v[0] === String(n)}
              aria-label={q.type === 'Stars 1–5' ? `${n} ${n === 1 ? 'star' : 'stars'}` : `${n} out of 10`}
              onClick={() => set(String(n))}
              className={`h-9 min-w-9 rounded-md border px-2 text-sm font-medium ${v[0] === String(n) ? 'border-slate-900 bg-slate-900 text-white' : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'}`}
            >
              {q.type === 'Stars 1–5' ? '★'.repeat(n) : n}
            </button>
          ))}
        </div>
      );
    }
    case 'Long text':
      return <textarea id={id} aria-describedby={help} className={input} rows={4} maxLength={5000} value={v[0] ?? ''} onChange={(e) => set(e.target.value)} />;
    default:
      return (
        <input
          id={id}
          aria-describedby={help}
          className={input}
          type={q.type === 'Number' ? 'number' : q.type === 'Date' ? 'date' : q.type === 'Email' ? 'email' : q.type === 'Mobile' ? 'tel' : 'text'}
          maxLength={500}
          value={v[0] ?? ''}
          onChange={(e) => set(e.target.value)}
        />
      );
  }
}

export function SurveyForm(p: { token: string; live: boolean; open: boolean; onePerPage: boolean; endMessage: string; questions: PublicQuestion[] }) {
  if (p.live) return <LiveSession token={p.token} />;
  if (!p.open) return <p className="text-sm text-slate-600">This survey is not open at the moment.</p>;
  return <Form {...p} />;
}

function Form({ token, onePerPage, endMessage, questions }: { token: string; onePerPage: boolean; endMessage: string; questions: PublicQuestion[] }) {
  const [a, setA] = useState<Answers>({});
  const [page, setPage] = useState(0);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const byId = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  // Pages: split at page breaks, or one question each.
  const pages = useMemo(() => {
    const out: PublicQuestion[][] = [[]];
    for (const q of questions) {
      if (q.type === 'Page break') {
        if (out[out.length - 1].length) out.push([]);
      } else if (onePerPage && out[out.length - 1].length) out.push([q]);
      else out[out.length - 1].push(q);
    }
    return out.filter((x) => x.length);
  }, [questions, onePerPage]);
  const visible = (pages[page] ?? []).filter((q) => shown(q, a, byId));
  const lastPage = pages.slice(page + 1).every((pg) => !pg.some((q) => shown(q, a, byId)));

  function missing() {
    const q = visible.find((x) => x.required && !list(a[x.id]).filter(Boolean).length);
    return q ? `Please answer “${q.title}”` : '';
  }
  async function submit() {
    const m = missing();
    if (m) return setError(m);
    setBusy(true);
    setError('');
    const res = await fetch(`/api/survey/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ answers: a }) }).catch(() => null);
    const r = res ? ((await res.json().catch(() => null)) as { ok: boolean; message?: string; error?: string } | null) : null;
    setBusy(false);
    if (r?.ok) setDone(r.message || endMessage || 'Thank you!');
    else setError(r?.error || 'Could not send your answers. Please try again.');
  }
  function next() {
    const m = missing();
    if (m) return setError(m);
    setError('');
    let n = page + 1;
    while (n < pages.length && !pages[n].some((q) => shown(q, a, byId))) n++;
    setPage(n);
  }

  if (done) return <p className="whitespace-pre-line text-base text-slate-800">{done}</p>;
  return (
    <div className="space-y-6">
      {pages.length > 1 && (
        <div className="h-1.5 overflow-hidden rounded bg-slate-100">
          <div className="h-full bg-slate-800 transition-all" style={{ width: `${Math.round(((page + 1) / pages.length) * 100)}%` }} />
        </div>
      )}
      {visible.map((q) => (
        <div key={q.id}>
          <Title q={q} base={`q-${q.id}`} className="text-sm font-medium text-slate-900" />
          {q.help && (
            <p id={`q-${q.id}-help`} className="mt-0.5 text-xs text-slate-500">
              {q.help}
            </p>
          )}
          {q.imageUrl && <Picture src={q.imageUrl} title={q.title} />}
          <Field q={q} base={`q-${q.id}`} value={a[q.id]} set={(v) => setA((x) => ({ ...x, [q.id]: v }))} />
        </div>
      ))}
      {error && (
        <p role="alert" className="text-sm text-rose-700">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        {page > 0 && (
          <button type="button" onClick={() => setPage((n) => Math.max(0, n - 1))} className="rounded-md border border-slate-300 px-4 py-2 text-sm">
            Back
          </button>
        )}
        {lastPage ? (
          <button type="button" disabled={busy} onClick={submit} className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {busy ? 'Sending…' : 'Submit'}
          </button>
        ) : (
          <button type="button" onClick={next} className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white">
            Next
          </button>
        )}
      </div>
    </div>
  );
}

interface Live {
  status: string;
  title: string;
  endMessage: string;
  code: string;
  index: number;
  total: number;
  question: { id: string; title: string; type: string; choices: string[]; help: string; imageUrl: string } | null;
  results: { answered: number; counts: { label: string; n: number }[]; average: number | null; texts: string[] } | null;
}

/** A live session: the host moves everyone from question to question and shows the results after each. */
function LiveSession({ token }: { token: string }) {
  const [s, setS] = useState<Live | null>(null);
  const [session] = useState(() => {
    if (typeof window === 'undefined') return '';
    const k = `vn-survey-${token}`;
    const have = window.localStorage.getItem(k);
    if (have) return have;
    const id = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
    window.localStorage.setItem(k, id);
    return id;
  });
  // Answer and error belong to the question they were typed for.
  const [typed, setTyped] = useState<{ q: string; v: string | string[]; error: string }>({ q: '', v: '', error: '' });
  const [sent, setSent] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      const r = await fetch(`/api/survey/${token}`, { cache: 'no-store' }).catch(() => null);
      const j = r?.ok ? ((await r.json()) as Live) : null;
      if (!stop && j) setS(j);
    };
    tick();
    const t = setInterval(tick, 2000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [token]);
  const qid = s?.question?.id ?? '';
  const value = typed.q === qid ? typed.v : '';
  const error = typed.q === qid ? typed.error : '';
  const setValue = (v: string | string[]) => setTyped({ q: qid, v, error: '' });
  const setError = (e: string) => setTyped({ q: qid, v: value, error: e });

  async function answer() {
    if (!s?.question || sending) return;
    setSending(true);
    const res = await fetch(`/api/survey/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ live: { session, question: s.question.id, answer: value } }) }).catch(() => null);
    const r = res ? ((await res.json().catch(() => null)) as { ok: boolean; error?: string } | null) : null;
    setSending(false);
    if (r?.ok) setSent(s.question.id);
    else setError(r?.error || 'Could not send. Try again.');
  }

  if (!s) return <p className="text-sm text-slate-500">Joining…</p>;
  if (s.status === 'Ended') return <p className="whitespace-pre-line text-base text-slate-800">{s.endMessage}</p>;
  if (s.status === 'Waiting' || !s.question)
    return (
      <div className="py-8 text-center">
        <p className="text-sm text-slate-600">You’re in. The first question appears here when the host starts.</p>
        {s.code && <p className="mt-3 text-xs text-slate-400">Session {s.code}</p>}
      </div>
    );
  const q = s.question;
  const max = Math.max(1, ...(s.results?.counts.map((c) => c.n) ?? [1]));
  return (
    <div className="space-y-4">
      <p className="text-xs text-slate-500">
        Question {s.index} of {s.total}
      </p>
      <Title q={q} base={`live-${q.id}`} className="text-base font-medium text-slate-900" />
      {q.help && (
        <p id={`live-${q.id}-help`} className="text-xs text-slate-500">
          {q.help}
        </p>
      )}
      {q.imageUrl && /^https:\/\//.test(q.imageUrl) && <Picture src={q.imageUrl} title={q.title} />}
      {s.status === 'Results' && s.results ? (
        <div className="space-y-2">
          {s.results.counts.map((c) => (
            <div key={c.label} className="text-sm">
              <div className="flex justify-between text-slate-700">
                <span>{c.label}</span>
                <span className="tabular-nums">{c.n}</span>
              </div>
              <div className="mt-0.5 h-2 rounded bg-slate-100">
                <div className="h-2 rounded bg-slate-800" style={{ width: `${(c.n / max) * 100}%` }} />
              </div>
            </div>
          ))}
          {s.results.average !== null && <p className="text-sm text-slate-700">Average: {s.results.average}</p>}
          {s.results.texts.slice(-10).map((t, i) => (
            <p key={i} className="rounded bg-slate-50 px-3 py-2 text-sm text-slate-700">
              {t}
            </p>
          ))}
          <p className="text-xs text-slate-500">{s.results.answered} answered</p>
        </div>
      ) : sent === q.id ? (
        <p className="text-sm text-slate-600">Answer sent. Results come up when the host shows them.</p>
      ) : (
        <>
          <Field q={{ ...q, required: false, showIf: null, showIfAnswer: [] }} base={`live-${q.id}`} value={value} set={setValue} />
          {error && (
            <p role="alert" className="text-sm text-rose-700">
              {error}
            </p>
          )}
          <button type="button" onClick={answer} disabled={sending} className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
            {sending ? 'Sending…' : 'Send'}
          </button>
        </>
      )}
    </div>
  );
}
