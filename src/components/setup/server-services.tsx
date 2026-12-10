/**
 * Which services this server has settings for (never the values). A service without them stays off:
 * see .env.example for what each needs. Server-only.
 */
import { connection } from 'next/server';
import { emailConfigured } from '@/lib/automation/senders';
import { googleConfigured } from '@/lib/auth/google';
import { razorpayConfigured } from '@/lib/billing/razorpay';
import { aiConfigured } from '@/lib/finance/capture/ai';

export async function ServerServices() {
  await connection();
  const env = process.env;
  const rows = [
    { name: 'Email', on: emailConfigured(), off: 'Password reset, email templates, automations and campaigns don’t send.', needs: 'RESEND_API_KEY, EMAIL_FROM' },
    {
      name: 'Online payments',
      on: razorpayConfigured(),
      off: 'Plans can’t be paid online.',
      needs: 'RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET',
      warn: razorpayConfigured() && !env.RAZORPAY_WEBHOOK_SECRET ? 'Add RAZORPAY_WEBHOOK_SECRET so a payment counts even if the payer closes the window early.' : null,
    },
    { name: 'Sign in with Google', on: googleConfigured(), off: 'The Google buttons are hidden.', needs: 'GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET' },
    { name: 'WhatsApp', on: Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID), off: 'WhatsApp messages are logged, not sent.', needs: 'WHATSAPP_TOKEN, WHATSAPP_PHONE_NUMBER_ID' },
    { name: 'Reading bills with AI', on: aiConfigured(), off: 'Only e-invoice QR codes and embedded data are read.', needs: 'ANTHROPIC_API_KEY' },
    { name: 'Public address', on: Boolean(env.APP_URL), off: 'Links in emails use the address of whoever triggered them.', needs: 'APP_URL' },
  ];
  return (
    <section className="card p-5 text-sm">
      <h2 className="font-semibold">Server services</h2>
      <p className="text-muted">Set on the server that runs Vinnora. A service without its settings stays off.</p>
      <ul className="mt-3 divide-y divide-line">
        {rows.map((r) => (
          <li key={r.name} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2">
            <span className={`mt-0.5 rounded-full px-2 py-0.5 text-xs font-medium ${r.on ? 'bg-emerald-50 text-emerald-800' : 'bg-gray-100 text-gray-600'}`}>{r.on ? 'On' : 'Off'}</span>
            <div className="min-w-0 flex-1">
              <div className="font-medium">{r.name}</div>
              {!r.on && (
                <div className="text-xs text-muted">
                  {r.off} Needs <code className="font-mono">{r.needs}</code>.
                </div>
              )}
              {r.warn && <div className="text-xs text-amber-800">{r.warn}</div>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
