'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Copy, KeyRound, Plus, Send, Trash2, Webhook } from 'lucide-react';
import { ActiveSwitch } from '@/components/ui/status-toggle';
import { createApiKey, createWebhook, deleteWebhook, retryDelivery, revokeApiKey, setWebhookActive, testWebhook, type SettingsResult } from '@/lib/crm/settings-actions';
import { formatDateTimeIN } from '@/lib/india';

function useRunner() {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<SettingsResult>, after?: (r: SettingsResult) => void) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? (r.message ? { ok: true, text: r.message } : null) : { ok: false, text: r.error });
      after?.(r);
      if (r.ok) router.refresh();
    });
  const status = msg && (
    <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
      {msg.text}
    </p>
  );
  return { run, pending, status };
}

/** A secret shown once, with a copy button. */
function OneTimeSecret({ label, value, onClose }: { label: string; value: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm">
      <p className="font-medium text-amber-900">{label} Copy it now: it won’t be shown again.</p>
      <div className="mt-2 flex gap-2">
        <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded border border-amber-200 bg-white px-2 py-1.5 text-xs">{value}</code>
        <button type="button" className="btn-secondary !py-1" onClick={() => void navigator.clipboard.writeText(value).then(() => setCopied(true))}>
          <Copy className="h-3.5 w-3.5" /> {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="btn-ghost !py-1 text-xs" onClick={onClose}>
          Done
        </button>
      </div>
    </div>
  );
}

const when = (iso: string | null) => (iso ? formatDateTimeIN(iso) : 'never');

export function ApiKeysPanel({ base, keys }: { base: string; keys: { id: string; name: string; prefix: string; user: string; createdAt: string; lastUsedAt: string | null; revoked: boolean }[] }) {
  const { run, pending, status } = useRunner();
  const [name, setName] = useState('');
  const [fresh, setFresh] = useState<string | null>(null);
  const active = keys.filter((k) => !k.revoked);
  return (
    <section className="card space-y-4 p-5">
      <div className="flex items-start gap-3">
        <KeyRound className="mt-0.5 h-5 w-5 text-el" />
        <div>
          <h2 className="font-semibold">API keys</h2>
          <p className="text-sm text-muted">A key acts with your permissions. Create one per connected app, so you can revoke it on its own.</p>
        </div>
      </div>
      {fresh && <OneTimeSecret label="Your new API key." value={fresh} onClose={() => setFresh(null)} />}
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            async () => {
              const r = await createApiKey(name);
              if (r.ok && r.key) setFresh(r.key);
              return r;
            },
            (r) => r.ok && setName(''),
          );
        }}
      >
        <input className="field-input max-w-xs" value={name} onChange={(e) => setName(e.target.value)} placeholder="What will use it? e.g. Tally sync" aria-label="Key name" maxLength={80} />
        <button className="btn-primary" disabled={pending}>
          <Plus className="h-4 w-4" /> Create key
        </button>
      </form>
      {status}
      {active.length > 0 && (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {active.map((k) => (
            <li key={k.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{k.name}</div>
                <div className="text-xs text-muted">
                  <code>{k.prefix}…</code> · acts as {k.user} · last used {when(k.lastUsedAt)}
                </div>
              </div>
              <button type="button" className="btn-ghost text-xs text-red-700" disabled={pending} onClick={() => confirm(`Revoke “${k.name}”? Apps using it stop working.`) && run(() => revokeApiKey(k.id))}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
      <details className="rounded-lg bg-gray-50 p-3 text-sm">
        <summary className="cursor-pointer font-medium">How to use the API</summary>
        <div className="mt-2 space-y-2 text-gray-700">
          <p>
            Send the key in a header: <code>Authorization: Bearer vnr_…</code>
          </p>
          <pre className="overflow-x-auto rounded bg-white p-2 text-xs">{`GET    ${base}/objects                      objects and their fields
GET    ${base}/objects/Enquiry?pageSize=50  list (also ?search=, ?where[status]=New)
POST   ${base}/objects/Enquiry              create  {"name":"Asha Rao","company":"Rao Traders","mobile":"9876543210"}
GET    ${base}/objects/Enquiry/{id}         read
PATCH  ${base}/objects/Enquiry/{id}         update  {"status":"Contacted"}
DELETE ${base}/objects/Enquiry/{id}         move to recycle bin`}</pre>
          <p>
            Send a quotation, sales order, invoice, purchase order or journal entry together with its lines: <code>{'{"customer":"…","invoiceDate":"2026-12-01","status":"Issued","lines":[{"product":"…","quantity":2,"unitPrice":500,"gstRate":"18"}]}'}</code>. Either all of it is saved or nothing.
          </p>
          <p>
            When you create records, send an <code>Idempotency-Key</code> header with a value of your own for each new record. If no answer comes back, send the same request with the same key: it is never saved twice.
          </p>
          <p>Use field API names from the first call. Validation, duplicate and alert rules, lead routing and automations all apply, as they do in the app.</p>
        </div>
      </details>
    </section>
  );
}

const EVENTS = [
  ['created', 'Created'],
  ['updated', 'Updated'],
  ['deleted', 'Deleted'],
] as const;

export function WebhooksPanel({
  objects,
  hooks,
  failed,
}: {
  objects: { apiName: string; label: string }[];
  hooks: { id: string; name: string; url: string; objects: string[]; events: string[]; isActive: boolean; lastStatus: string | null; lastDeliveredAt: string | null }[];
  failed: { id: string; hook: string; event: string; object: string; record: string; failedAt: string; error: string }[];
}) {
  const { run, pending, status } = useRunner();
  const [adding, setAdding] = useState(false);
  const [v, setV] = useState({ name: '', url: '', objects: [] as string[], events: ['created', 'updated', 'deleted'] });
  const [secret, setSecret] = useState<string | null>(null);
  const label = new Map(objects.map((o) => [o.apiName, o.label]));
  const flip = (list: string[], x: string) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);

  return (
    <section className="card space-y-4 p-5">
      <div className="flex items-start gap-3">
        <Webhook className="mt-0.5 h-5 w-5 text-el" />
        <div className="flex-1">
          <h2 className="font-semibold">Webhooks</h2>
          <p className="text-sm text-muted">
            When a record changes, Vinnora POSTs it as JSON to your address, signed in the <code>X-Vinnora-Signature</code> header (HMAC-SHA256 of the body with the webhook&apos;s secret).
          </p>
        </div>
        {!adding && (
          <button type="button" className="btn-secondary" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" /> Add webhook
          </button>
        )}
      </div>
      {secret && <OneTimeSecret label="Webhook created. Its signing secret:" value={secret} onClose={() => setSecret(null)} />}
      {adding && (
        <form
          className="space-y-3 rounded-lg border border-line p-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              async () => {
                const r = await createWebhook(v);
                if (r.ok && r.secret) setSecret(r.secret);
                return r;
              },
              (r) => {
                if (!r.ok) return;
                setAdding(false);
                setV({ name: '', url: '', objects: [], events: ['created', 'updated', 'deleted'] });
              },
            );
          }}
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-xs font-medium">Name</span>
              <input className="field-input" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Zoho Books invoices" required maxLength={80} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium">Address (https)</span>
              <input className="field-input" type="url" value={v.url} onChange={(e) => setV({ ...v, url: e.target.value })} placeholder="https://hooks.zapier.com/…" required />
            </label>
          </div>
          <fieldset>
            <legend className="mb-1 text-xs font-medium">When records are</legend>
            <div className="flex gap-3">
              {EVENTS.map(([k, l]) => (
                <label key={k} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={v.events.includes(k)} onChange={() => setV({ ...v, events: flip(v.events, k) })} className="h-4 w-4 accent-slate-900" /> {l}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-1 text-xs font-medium">Objects (none ticked = all)</legend>
            <div className="grid max-h-40 gap-1 overflow-y-auto sm:grid-cols-3">
              {objects.map((o) => (
                <label key={o.apiName} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={v.objects.includes(o.apiName)} onChange={() => setV({ ...v, objects: flip(v.objects, o.apiName) })} className="h-4 w-4 accent-slate-900" /> {o.label}
                </label>
              ))}
            </div>
          </fieldset>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button className="btn-primary" disabled={pending}>
              {pending ? 'Saving…' : 'Save webhook'}
            </button>
          </div>
        </form>
      )}
      {status}
      {hooks.length === 0 && !adding ? (
        <p className="text-sm text-muted">No webhooks yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {hooks.map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <div className="font-medium">{h.name}</div>
                <div className="truncate text-xs text-muted">{h.url}</div>
                <div className="text-xs text-muted">
                  {h.objects.length ? h.objects.map((o) => label.get(o) ?? o).join(', ') : 'All objects'} · {h.events.join(', ')} · last delivery {h.lastDeliveredAt ? `${when(h.lastDeliveredAt)} (${h.lastStatus})` : 'never'}
                </div>
              </div>
              <ActiveSwitch checked={h.isActive} onChange={(on) => run(() => setWebhookActive(h.id, on))} disabled={pending} label={h.name} />
              <button type="button" className="btn-ghost text-xs" disabled={pending} onClick={() => run(() => testWebhook(h.id))} title="Send a test event">
                <Send className="h-3.5 w-3.5" /> Test
              </button>
              <button type="button" className="btn-ghost text-xs text-red-700" disabled={pending} onClick={() => confirm(`Delete the webhook “${h.name}”?`) && run(() => deleteWebhook(h.id))} aria-label={`Delete ${h.name}`}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {failed.length > 0 && (
        <div>
          <h3 className="text-sm font-medium">Not delivered</h3>
          <p className="text-xs text-muted">Tried for about a day without success. They stay here for 30 days. The <code>X-Vinnora-Delivery</code> header is the same as before, so your server can skip one it already has.</p>
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line">
            {failed.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
                <div className="min-w-0 flex-1">
                  <div className="truncate">
                    {label.get(d.object) ?? d.object} {d.event}
                    {d.record && `: ${d.record}`}
                  </div>
                  <div className="truncate text-xs text-muted">
                    {hooks.find((h) => h.id === d.hook)?.name ?? 'Deleted webhook'} · {when(d.failedAt)} · {d.error}
                  </div>
                </div>
                <button type="button" className="btn-ghost text-xs" disabled={pending} onClick={() => run(() => retryDelivery(d.id))}>
                  <Send className="h-3.5 w-3.5" /> Send again
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
