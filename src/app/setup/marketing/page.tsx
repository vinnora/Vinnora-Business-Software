import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { MarketingSettingsForm } from '@/components/setup/marketing-settings-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { addSmsCredits, saveMarketingSettings } from '@/lib/marketing/actions';
import { mkt } from '@/lib/marketing/common';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Marketing Settings' };

export default function MarketingSettingsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Marketing />
    </Suspense>
  );
}

async function Marketing() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/marketing');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const m = mkt(cu.org.settings);
  const origin = await siteOrigin();
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Marketing</h1>
        <p className="text-sm text-muted">Sending addresses, the mail server and SMS gateway for campaigns, SMS credits, and your Meta app for social accounts. WhatsApp numbers are set up on the WhatsApp page of the Marketing app.</p>
      </div>
      <MarketingSettingsForm
        initial={{
          aliases: m.aliases ?? [],
          footer: m.footer ?? '',
          mailServerFrom: m.mailServer?.from ?? '',
          hasMailServer: Boolean(m.mailServer?.apiKey),
          smsProvider: m.sms?.provider ?? '',
          twilioSid: m.sms?.accountSid ?? '',
          twilioFrom: m.sms?.from ?? '',
          hasTwilioToken: Boolean(m.sms?.authToken),
          smsWebhookUrl: m.sms?.webhookUrl ?? '',
          hasWebhookToken: Boolean(m.sms?.webhookToken),
          metaAppId: m.metaApp?.appId ?? '',
          hasMetaSecret: Boolean(m.metaApp?.appSecret),
        }}
        save={saveMarketingSettings}
        addCredits={addSmsCredits}
      />
      <section className="card p-5 text-sm">
        <h2 className="font-semibold">SMS credits: {m.smsCredits ?? 0}</h2>
        {(m.creditLog ?? []).length ? (
          <table className="mt-2 w-full text-sm">
            <tbody>
              {(m.creditLog ?? []).slice(0, 30).map((l, i) => (
                <tr key={i} className="border-t border-line">
                  <td className="py-1">{l.at.slice(0, 16).replace('T', ' ')}</td>
                  <td className="py-1 text-right tabular-nums">{l.change > 0 ? `+${l.change}` : l.change}</td>
                  <td className="py-1 pl-4">{l.note}</td>
                  <td className="py-1 text-muted">{l.by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="mt-1 text-xs text-muted">No purchases yet.</p>
        )}
      </section>
      <section className="card space-y-2 p-5 text-sm">
        <h2 className="font-semibold">Addresses for the providers</h2>
        <p>
          Email delivery reports (Resend webhook, events delivered, bounced, complained): <code className="break-all">{origin}/api/m/resend</code>. Set RESEND_WEBHOOK_SECRET on the server to the webhook’s signing secret.
        </p>
        <p>
          Sending without anyone in the app: call <code className="break-all">{origin}/api/cron/marketing</code> every few minutes with the header Authorization: Bearer CRON_SECRET.
        </p>
        <p className="text-xs text-muted">Replies to campaign emails are counted when the inbound mail address (Settings → Sales) receives them.</p>
      </section>
    </div>
  );
}
