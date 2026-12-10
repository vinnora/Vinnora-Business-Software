'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Trash2 } from 'lucide-react';
import type { ActionResult } from '@/lib/sales/actions';
import type { MarketingSettingsInput } from '@/lib/marketing/actions';

interface Props {
  initial: {
    aliases: { email: string; name: string; replyTo?: string }[];
    footer: string;
    mailServerFrom: string;
    hasMailServer: boolean;
    smsProvider: '' | 'twilio' | 'webhook';
    twilioSid: string;
    twilioFrom: string;
    hasTwilioToken: boolean;
    smsWebhookUrl: string;
    hasWebhookToken: boolean;
    metaAppId: string;
    hasMetaSecret: boolean;
  };
  save: (input: MarketingSettingsInput) => Promise<ActionResult>;
  addCredits: (amount: number, note: string) => Promise<ActionResult>;
}

export function MarketingSettingsForm({ initial, save, addCredits }: Props) {
  const router = useRouter();
  const [aliases, setAliases] = useState(initial.aliases.length ? initial.aliases : [{ email: '', name: '', replyTo: '' }]);
  const [footer, setFooter] = useState(initial.footer);
  const [mailKey, setMailKey] = useState('');
  const [mailFrom, setMailFrom] = useState(initial.mailServerFrom);
  const [clearMail, setClearMail] = useState(false);
  const [sms, setSms] = useState(initial.smsProvider);
  const [sid, setSid] = useState(initial.twilioSid);
  const [token, setToken] = useState('');
  const [from, setFrom] = useState(initial.twilioFrom);
  const [hook, setHook] = useState(initial.smsWebhookUrl);
  const [hookToken, setHookToken] = useState('');
  const [appId, setAppId] = useState(initial.metaAppId);
  const [appSecret, setAppSecret] = useState('');
  const [credits, setCredits] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<ActionResult>) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: r.message ?? 'Saved' } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });
  const lbl = 'block text-sm';
  const sub = 'block text-xs text-muted';
  return (
    <div className="space-y-4">
      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Sending addresses (Send From / Reply To)</h2>
        <p className="text-xs text-muted">Campaigns can be sent from these addresses. Each must be on a domain verified with the email service; replies go to the reply-to address.</p>
        {aliases.map((a, i) => (
          <div key={i} className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className={sub}>Send from (email)</span>
              <input className="field-input w-56" placeholder="offers@yourcompany.in" value={a.email} onChange={(e) => setAliases(aliases.map((x, k) => (k === i ? { ...x, email: e.target.value } : x)))} />
            </label>
            <label className="block">
              <span className={sub}>Name shown</span>
              <input className="field-input w-44" value={a.name} onChange={(e) => setAliases(aliases.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} />
            </label>
            <label className="block">
              <span className={sub}>Reply to (optional)</span>
              <input className="field-input w-56" placeholder="support@yourcompany.in" value={a.replyTo ?? ''} onChange={(e) => setAliases(aliases.map((x, k) => (k === i ? { ...x, replyTo: e.target.value } : x)))} />
            </label>
            <button type="button" className="mb-2" aria-label={`Remove address ${i + 1}`} onClick={() => setAliases(aliases.filter((_, k) => k !== i))}>
              <Trash2 className="h-4 w-4 text-red-700" />
            </button>
          </div>
        ))}
        <button type="button" className="text-xs text-el underline" onClick={() => setAliases([...aliases, { email: '', name: '', replyTo: '' }])}>
          + Add address
        </button>
        <label className={lbl}>
          <span className={sub}>Footer of every marketing email (your company name and postal address)</span>
          <textarea className="field-input w-full" rows={3} value={footer} onChange={(e) => setFooter(e.target.value)} />
        </label>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Mail server for mass mailings</h2>
        <p className="text-xs text-muted">Optional: your own Resend account for campaigns, so bulk email doesn’t share the reputation of everyday emails. {initial.hasMailServer ? 'A key is saved.' : 'Without it, the server’s email settings are used.'}</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className={sub}>Resend API key</span>
            <input className="field-input w-72" type="password" placeholder={initial.hasMailServer ? '•••••• (saved: paste to replace)' : 'Resend API key (re_…)'} value={mailKey} onChange={(e) => setMailKey(e.target.value)} />
          </label>
          <label className="block">
            <span className={sub}>Default From address</span>
            <input className="field-input w-64" placeholder="offers@yourcompany.in" value={mailFrom} onChange={(e) => setMailFrom(e.target.value)} />
          </label>
          {initial.hasMailServer && (
            <label className="mb-2 flex items-center gap-1 text-sm">
              <input type="checkbox" checked={clearMail} onChange={(e) => setClearMail(e.target.checked)} /> Stop using it
            </label>
          )}
        </div>
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">SMS gateway</h2>
        <label className="block">
          <span className={sub}>SMS provider</span>
          <select className="field-input w-64" value={sms} onChange={(e) => setSms(e.target.value as Props['initial']['smsProvider'])}>
            <option value="">Not set up</option>
            <option value="twilio">Twilio</option>
            <option value="webhook">Another gateway (webhook)</option>
          </select>
        </label>
        {sms === 'twilio' && (
          <div className="flex flex-wrap gap-2">
            <label className="block">
              <span className={sub}>Account SID</span>
              <input className="field-input w-72" placeholder="Account SID (AC…)" value={sid} onChange={(e) => setSid(e.target.value)} />
            </label>
            <label className="block">
              <span className={sub}>Auth token</span>
              <input className="field-input w-56" type="password" placeholder={initial.hasTwilioToken ? '•••••• (saved)' : 'Auth token'} value={token} onChange={(e) => setToken(e.target.value)} />
            </label>
            <label className="block">
              <span className={sub}>From number / sender</span>
              <input className="field-input w-44" value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
          </div>
        )}
        {sms === 'webhook' && (
          <>
            <div className="flex flex-wrap gap-2">
              <label className="block">
                <span className={sub}>Gateway URL</span>
                <input className="field-input w-96" placeholder="https://your-gateway.example/send" value={hook} onChange={(e) => setHook(e.target.value)} />
              </label>
              <label className="block">
                <span className={sub}>Bearer token (optional)</span>
                <input className="field-input w-56" type="password" placeholder={initial.hasWebhookToken ? '•••••• (saved)' : 'Bearer token (optional)'} value={hookToken} onChange={(e) => setHookToken(e.target.value)} />
              </label>
            </div>
            <p className="text-xs text-muted">Vinnora POSTs JSON {'{ to, text, senderId, dltTemplateId, category, statusUrl }'} and expects {'{ id }'} back. Indian gateways (MSG91, Gupshup, Kaleyra…) need the DLT template ID set on each SMS campaign. POST delivery reports to statusUrl as {'{ status: "delivered" | "failed", error }'}.</p>
          </>
        )}
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Your Meta developer app (Facebook &amp; Instagram)</h2>
        <p className="text-xs text-muted">With your own app, page tokens are exchanged for long-lived ones and API limits are yours. Create it at developers.facebook.com (type Business).</p>
        <div className="flex flex-wrap gap-2">
          <label className="block">
            <span className={sub}>App ID</span>
            <input className="field-input w-56" value={appId} onChange={(e) => setAppId(e.target.value)} />
          </label>
          <label className="block">
            <span className={sub}>App secret</span>
            <input className="field-input w-64" type="password" placeholder={initial.hasMetaSecret ? '•••••• (saved)' : 'App secret'} value={appSecret} onChange={(e) => setAppSecret(e.target.value)} />
          </label>
        </div>
      </section>

      <div className="flex items-center gap-3">
        <button
          type="button"
          className="btn-primary"
          disabled={pending}
          onClick={() =>
            run(() =>
              save({
                aliases: aliases.filter((a) => a.email.trim()),
                footer,
                mailServerKey: mailKey || undefined,
                mailServerFrom: mailFrom,
                clearMailServer: clearMail,
                smsProvider: sms,
                twilioSid: sid,
                twilioToken: token || undefined,
                twilioFrom: from,
                smsWebhookUrl: hook,
                smsWebhookToken: hookToken || undefined,
                metaAppId: appId,
                metaAppSecret: appSecret || undefined,
              }),
            )
          }
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
        {msg && <span role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</span>}
      </div>

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Add SMS credits</h2>
        <p className="text-xs text-muted">One credit per SMS part. After buying credits from your SMS provider, add them here; campaigns stop when credits run out.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block">
            <span className={sub}>Credits</span>
            <input className="field-input w-32" type="number" placeholder="1000" value={credits} onChange={(e) => setCredits(e.target.value)} />
          </label>
          <label className="block">
            <span className={sub}>Note (optional)</span>
            <input className="field-input w-72" placeholder="Note, e.g. Invoice 123 from the provider" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <button type="button" className="btn-secondary" disabled={pending || !Number(credits)} onClick={() => run(() => addCredits(Number(credits), note))}>
            Add credits
          </button>
        </div>
      </section>
    </div>
  );
}
