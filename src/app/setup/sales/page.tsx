import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { SalesSettingsForm } from '@/components/setup/sales-settings-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { inboundPath } from '@/lib/finance/capture/inbound';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Sales Settings' };

export default function SalesSettingsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Sales />
    </Suspense>
  );
}

/** Records that set up the sales process, managed from their own lists. */
const SETUP_OBJECTS: [string, string, string][] = [
  ['SalesTeam', 'Sales Teams', 'Teams, leaders and members with monthly enquiry quotas. A salesperson can be in several teams.'],
  ['AssignmentRule', 'Assignment Rules', 'Which team gets a new enquiry by source, state, country, industry or value; the team hands it to the member furthest below quota.'],
  ['StageGuide', 'Stage Guides', 'What each deal stage means and what must be done to move on, shown on deals.'],
  ['EmailTemplate', 'Email Templates', 'Emails with merge fields for the Send email button, the call queue and product onboarding emails.'],
  ['QuotationTemplate', 'Quotation Templates', 'Standard offers with optional extras, validity and terms.'],
  ['Promotion', 'Promotions & Coupons', 'Coupon codes and automatic discounts.'],
  ['GiftCard', 'Gift Cards & eWallets', 'Prepaid value customers pay with.'],
  ['DeliveryMethod', 'Delivery Methods', 'Freight by weight, volume, quantity or value, free above an amount, tracking links.'],
  ['PriceList', 'Price Lists', 'Prices by customer, segment, state, quantity and dates.'],
];

async function Sales() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/sales');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication')) redirect('/setup');
  const s = cu.org.settings?.sales ?? {};
  const origin = await siteOrigin();
  // The website script is served from /api/track; the other endpoints live under /api/inbound.
  const url = (kind: 'leads' | 'mail' | 'calls' | 'track') => `${origin}${inboundPath(cu.org.id, kind).replace('/api/inbound/track/', '/api/track/')}`;
  const endpoints: [string, string, string][] = [
    ['Lead forms', url('leads'), 'POST leads as JSON from Facebook, Instagram or LinkedIn lead forms (through Zapier or Make), event registrations, a helpdesk or any tool: { "name", "email", "mobile", "company", "source": "Facebook", "message" }.'],
    ['Mail gateway', url('mail'), 'Point an inbound email service (Postmark, SendGrid Inbound Parse, Mailgun) here and forward or BCC sales mail to it. Mail with a document number in the subject is filed on that record; mail from known people on their enquiry, deal or contact; anyone else becomes an enquiry. Mail sent to a team’s email alias goes to that team.'],
    ['Phone calls', url('calls'), 'Set as the “call ended” webhook of Exotel, Knowlarity, MyOperator, Twilio or similar. Calls are logged on the caller’s record; missed calls queue a call back; new callers become enquiries.'],
  ];
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Sales</h1>
        <p className="text-sm text-muted">Teams and assignment, templates, offers and delivery, and the ways enquiries reach you: lead forms, email, calls, website visits and chat.</p>
      </div>

      <section className="card">
        <h2 className="border-b border-line px-5 py-3 font-semibold">Sales set-up</h2>
        <ul className="divide-y divide-line">
          {SETUP_OBJECTS.map(([api, label, what]) => (
            <li key={api} className="flex flex-wrap items-baseline gap-x-3 px-5 py-2.5 text-sm">
              <Link href={`/app/crm/${api}`} className="font-medium text-el hover:underline">
                {label}
              </Link>
              <span className="text-muted">{what}</span>
            </li>
          ))}
        </ul>
      </section>

      <SalesSettingsForm
        initial={{
          loyalty: Boolean(s.loyalty?.enabled),
          rupeesPerPoint: s.loyalty?.rupeesPerPoint ?? 100,
          pointValue: s.loyalty?.pointValue ?? 1,
          tracking: Boolean(s.tracking?.enabled),
          geoLookup: Boolean(s.tracking?.geoLookup),
          chat: Boolean(s.chat?.enabled),
          greeting: s.chat?.greeting ?? 'Hi! How can we help you?',
          offlineMessage: s.chat?.offlineMessage ?? 'Thanks, our team will reply soon.',
          rules: s.chat?.rules ?? [
            { keywords: 'price, cost, rate, quote', reply: 'Happy to send you a quotation. What do you need, and how many? Please share your email or mobile number too.' },
            { keywords: 'demo, visit, meet', reply: 'We would love to show you. Share your mobile number and a good time to call.' },
          ],
          countries: (s.chat?.countries ?? []).join(', '),
          pages: (s.chat?.pages ?? []).join(', '),
          predictive: s.predictive?.enabled !== false,
          portalCoupons: s.portal?.coupons !== false,
          portalQuantities: Boolean(s.portal?.editQuantities),
          payOnAccept: Boolean(s.portal?.payOnAccept),
        }}
      />

      <section className="card space-y-3 p-5">
        <h2 className="font-semibold">Where enquiries come in</h2>
        <p className="text-sm text-muted">Private addresses for this workspace. Anyone with one can send enquiries to it, so keep them in your tools’ settings only.</p>
        {endpoints.map(([label, href, what]) => (
          <div key={label} className="text-sm">
            <p className="font-medium">{label}</p>
            <p className="text-muted">{what}</p>
            <input readOnly value={href} className="field-input mt-1 w-full font-mono text-xs" aria-label={`${label} address`} />
          </div>
        ))}
        <div className="text-sm">
          <p className="font-medium">Website script (visits and chat)</p>
          <p className="text-muted">Add before &lt;/body&gt; on every page of your website, once Website visits or Live chat is on.</p>
          <input readOnly value={`<script src="${url('track')}" async></script>`} className="field-input mt-1 w-full font-mono text-xs" aria-label="Website script" />
        </div>
      </section>
    </div>
  );
}
