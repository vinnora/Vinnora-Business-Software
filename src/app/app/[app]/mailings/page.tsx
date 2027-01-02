import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { FileDown } from 'lucide-react';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { isId, num, rawRecords, str } from '@/lib/finance/system';
import { formatDateTimeIN, formatINR } from '@/lib/india';
import { eqData } from '@/lib/inventory/stock';
import { mkt, percent } from '@/lib/marketing/common';
import { versionStats, type CampaignObject } from '@/lib/marketing/mailing';
import { campaignOutcomes, deliveryBy, rates, sumDelivery, undelivered, utmFunnel, type Delivery } from '@/lib/marketing/stats';
import { pickWinner } from '@/lib/marketing/actions';
import { ConfirmActionButton } from '@/components/marketing/confirm-action-button';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR, Tile } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Mailings' };

const VIEWS = [
  ['overview', 'Overview'],
  ['email', 'Email'],
  ['sms', 'SMS'],
  ['whatsapp', 'WhatsApp'],
  ['ab', 'A/B tests'],
  ['links', 'Link tracker'],
  ['utm', 'Visit to sale'],
  ['undelivered', 'Undelivered (24 h)'],
] as const;
const OBJECT_OF: Record<string, CampaignObject> = { email: 'EmailCampaign', sms: 'SmsCampaign', whatsapp: 'WhatsappCampaign' };

export default function MailingsPage(props: PageProps<'/app/[app]/mailings'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Mailings {...props} />
    </Suspense>
  );
}

const money = (n: number) => formatINR(n, { decimals: 0 });
const pct = (n: number) => `${n}%`;

async function Mailings({ params, searchParams }: PageProps<'/app/[app]/mailings'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'EmailCampaign').read) notFound();
  const orgId = cu.org.id;
  const appHref = `/app/${app}`;
  const base = `${appHref}/mailings`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'overview';
  const m = mkt(cu.org.settings);

  return (
    <div className="space-y-5">
      <Head
        title="Mailings"
        text="Email, SMS and WhatsApp campaigns: delivery, opens, clicks, the enquiries, orders and revenue they brought, and what failed."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href={`${appHref}/EmailCampaign/new`} className="btn-primary">
              New email
            </Link>
            <Link href={`${appHref}/SmsCampaign/new`} className="btn-secondary">
              New SMS
            </Link>
            <Link href={`${appHref}/WhatsappCampaign/new`} className="btn-secondary">
              New WhatsApp
            </Link>
          </div>
        }
      />
      <Tabs base={base} views={VIEWS} current={view} label="Mailing views" />
      {view === 'overview' && <Overview orgId={orgId} base={base} credits={m.smsCredits ?? 0} lastRun={m.lastRunAt} />}
      {OBJECT_OF[view] && <Campaigns canExport={hasSystemPermission(cu, 'exportReports')} orgId={orgId} appHref={appHref} object={OBJECT_OF[view]} show={one(sp.show)} base={`${base}?view=${view}`} />}
      {view === 'ab' && <AbTests orgId={orgId} appHref={appHref} canSend={objectAccess(cu, 'EmailCampaign').edit && hasSystemPermission(cu, 'sendBulkEmail')} />}
      {view === 'links' && <Links orgId={orgId} appHref={appHref} />}
      {view === 'utm' && <Funnel orgId={orgId} days={Math.min(365, Math.max(7, num(one(sp.days)) || 90))} base={base} />}
      {view === 'undelivered' && <Undelivered orgId={orgId} appHref={appHref} />}
    </div>
  );
}

/** The moment n days before this request (outside the component: reading the clock is not render work). */
const daysAgo = (n: number) => new Date(Date.now() - n * 86400_000);

async function Overview({ orgId, base, credits, lastRun }: { orgId: string; base: string; credits: number; lastRun?: string }) {
  const since = daysAgo(30);
  const [e, s, w, res] = await Promise.all([deliveryBy(orgId, 'EmailCampaign', since), deliveryBy(orgId, 'SmsCampaign', since), deliveryBy(orgId, 'WhatsappCampaign', since), campaignOutcomes(orgId)]);
  const email = sumDelivery(e.values());
  const sms = sumDelivery(s.values());
  const wa = sumDelivery(w.values());
  const re = rates(email);
  let leads = 0;
  let orders = 0;
  let revenue = 0;
  for (const [k, o] of res) {
    if (!k.startsWith('EmailCampaign:') && !k.startsWith('SmsCampaign:')) continue;
    leads += o.leads;
    orders += o.orders;
    revenue += o.invoiced;
  }
  const failed = (await undelivered(orgId, 24)).length;
  const sending = [...(await rawRecords(orgId, 'EmailCampaign', eqData('status', 'Sending'), 50)), ...(await rawRecords(orgId, 'SmsCampaign', eqData('status', 'Sending'), 50)), ...(await rawRecords(orgId, 'WhatsappCampaign', eqData('status', 'Sending'), 50))];
  const scheduled = [...(await rawRecords(orgId, 'EmailCampaign', eqData('status', 'Scheduled'), 50)), ...(await rawRecords(orgId, 'SmsCampaign', eqData('status', 'Scheduled'), 50)), ...(await rawRecords(orgId, 'WhatsappCampaign', eqData('status', 'Scheduled'), 50))];
  return (
    <div className="space-y-5">
      <p className="text-xs text-muted">Last 30 days. {lastRun ? `Sending queue last worked ${formatDateTimeIN(lastRun)}.` : 'Scheduled sends go out automatically every few minutes.'}</p>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Tile label="Emails sent" value={email.sent} hint={`${pct(re.delivery)} delivered`} href={`${base}?view=email`} />
        <Tile label="Open rate" value={pct(re.open)} hint={`${email.opened} opened`} />
        <Tile label="Click rate" value={pct(re.click)} hint={`${email.clicked} clicked`} />
        <Tile label="Bounce rate" value={pct(re.bounce)} warn={re.bounce > 5} hint={`${email.bounced} bounced`} />
        <Tile label="SMS sent" value={sms.sent} hint={`${credits} credits left`} href={`${base}?view=sms`} warn={credits < 100} />
        <Tile label="WhatsApp sent" value={wa.sent} hint={`${percent(wa.opened, wa.delivered)}% read`} href={`${base}?view=whatsapp`} />
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Tile label="Enquiries from campaigns" value={leads} hint="All time" />
        <Tile label="Orders" value={orders} />
        <Tile label="Revenue (invoiced)" value={money(revenue)} />
        <Tile label="Not delivered (24 h)" value={failed} warn={failed > 0} href={`${base}?view=undelivered`} />
      </div>
      <Section title="Going out now and scheduled">
        {sending.length + scheduled.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Campaign</th>
                <th className={TH}>Status</th>
                <th className={TH}>When</th>
              </tr>
            </thead>
            <tbody>
              {[...sending, ...scheduled].map((c) => (
                <tr key={c.id} className="border-t border-line">
                  <td className={TD}>{c.name}</td>
                  <td className={TD}>{str(c.data.status)}</td>
                  <td className={TD}>{formatDateTimeIN(c.data.scheduledAt) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="Nothing going out. Create an email, SMS or WhatsApp campaign to start." />
        )}
      </Section>
      <p className="text-xs text-muted">
        Open rates are estimates: some mail apps block the tracking picture, and some open every email automatically. Revenue is from invoices of orders whose deal came from an enquiry the campaign brought in.
      </p>
    </div>
  );
}

function Row({ d }: { d: Delivery }) {
  const r = rates(d);
  return (
    <>
      <td className={TDR}>{d.sent}</td>
      <td className={TDR}>{pct(r.delivery)}</td>
      <td className={TDR}>{pct(r.open)}</td>
      <td className={TDR}>{pct(r.click)}</td>
      <td className={TDR}>{pct(r.bounce)}</td>
    </>
  );
}

async function Campaigns({ canExport, orgId, appHref, object, show, base }: { canExport: boolean; orgId: string; appHref: string; object: CampaignObject; show: string; base: string }) {
  const [all, d, res] = await Promise.all([rawRecords(orgId, object, undefined, 2000), deliveryBy(orgId, object), campaignOutcomes(orgId)]);
  const list = all
    .filter((c) => (show === 'archived' ? c.data.archived === true : show === 'templates' ? c.data.isTemplate === true : c.data.archived !== true && c.data.isTemplate !== true))
    .sort((a, b) => (str(b.data.sentAt) || str(b.data.scheduledAt) || 'z').localeCompare(str(a.data.sentAt) || str(a.data.scheduledAt) || 'z'));
  const zero = sumDelivery([]);
  return (
    <Section
      title={object === 'EmailCampaign' ? 'Email campaigns' : object === 'SmsCampaign' ? 'SMS campaigns' : 'WhatsApp campaigns'}
      hint="Sent counts only real messages (tests left out). Enquiries, orders and revenue are from enquiries tied to the campaign."
      action={
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {object === 'EmailCampaign' && (
            <>
              <Link href={base} className={!show ? 'font-medium text-el' : 'text-muted'}>
                Campaigns
              </Link>
              <Link href={`${base}&show=templates`} className={show === 'templates' ? 'font-medium text-el' : 'text-muted'}>
                Templates
              </Link>
              <Link href={`${base}&show=archived`} className={show === 'archived' ? 'font-medium text-el' : 'text-muted'}>
                Archive
              </Link>
            </>
          )}
          {canExport && (
            <a href={`${appHref}/mailings/export?object=${object}`} className="btn-secondary">
              <FileDown className="h-4 w-4" /> Spreadsheet
            </a>
          )}
        </div>
      }
    >
      {list.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Campaign</th>
              <th className={TH}>Status</th>
              <th className={THR}>Sent</th>
              <th className={THR}>Delivered</th>
              <th className={THR}>{object === 'WhatsappCampaign' ? 'Read' : 'Opened'}</th>
              <th className={THR}>Clicked</th>
              <th className={THR}>Bounced</th>
              <th className={THR}>Enquiries</th>
              <th className={THR}>Orders</th>
              <th className={THR}>Revenue</th>
            </tr>
          </thead>
          <tbody>
            {list.map((c) => {
              const o = res.get(`${object}:${c.id}`);
              return (
                <tr key={c.id} className="border-t border-line">
                  <td className={TD}>
                    <Link href={`${appHref}/${object}/${c.id}`} className="text-el hover:underline">
                      {c.name}
                    </Link>
                    {isId(c.data.abVariantOf) && <span className="ml-1 text-xs text-muted">A/B version</span>}
                  </td>
                  <td className={TD}>{str(c.data.status)}</td>
                  <Row d={d.get(c.id) ?? zero} />
                  <td className={TDR}>{o?.leads ?? 0}</td>
                  <td className={TDR}>{o?.orders ?? 0}</td>
                  <td className={TDR}>{money(o?.invoiced ?? 0)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <Empty text={show === 'templates' ? 'No templates yet: open an email and choose “Save as template”.' : show === 'archived' ? 'Nothing archived.' : 'No campaigns yet.'} />
      )}
    </Section>
  );
}

async function AbTests({ orgId, appHref, canSend }: { orgId: string; appHref: string; canSend: boolean }) {
  const tests: { object: CampaignObject; c: Awaited<ReturnType<typeof rawRecords>>[number] }[] = [];
  for (const object of ['EmailCampaign', 'SmsCampaign'] as CampaignObject[]) for (const c of (await rawRecords(orgId, object, undefined, 2000)).filter((x) => x.data.abTest === true && !isId(x.data.abVariantOf))) tests.push({ object, c });
  if (!tests.length) return <Empty text="No A/B tests. Open an email or SMS campaign, tick A/B Test and use “Add A/B version”." />;
  return (
    <div className="space-y-4">
      {await Promise.all(
        tests.map(async ({ object, c }) => {
          const stats = await versionStats(orgId, object, c);
          const decided = stats.some((s) => s.v.data.abWinner === true);
          return (
            <Section key={c.id} title={c.name} hint={`${str(c.data.status)} · winner by ${str(c.data.abWinnerBy) || 'Opens'}${str(c.data.abDecideAt) ? ` on ${formatDateTimeIN(c.data.abDecideAt)}` : ''}`}>
              <table className="w-full text-sm">
                <thead className="bg-gray-50">
                  <tr>
                    <th className={TH}>Version</th>
                    <th className={THR}>Sent</th>
                    <th className={THR}>Opened</th>
                    <th className={THR}>Clicked</th>
                    <th className={THR}>Replied</th>
                    <th className={TH} />
                  </tr>
                </thead>
                <tbody>
                  {stats.map((s) => (
                    <tr key={s.v.id} className="border-t border-line">
                      <td className={TD}>
                        <Link href={`${appHref}/${object}/${s.v.id}`} className="text-el hover:underline">
                          {s.v.name}
                        </Link>
                        {s.v.data.abWinner === true && <span className="ml-2 rounded bg-emerald-50 px-1.5 text-xs text-emerald-800">Winner</span>}
                      </td>
                      <td className={TDR}>{s.sent}</td>
                      <td className={TDR}>
                        {s.opened} ({percent(s.opened, s.sent)}%)
                      </td>
                      <td className={TDR}>
                        {s.clicked} ({percent(s.clicked, s.sent)}%)
                      </td>
                      <td className={TDR}>{s.replied}</td>
                      <td className={TD}>{canSend && !decided && str(c.data.status) === 'Sending' && <ConfirmActionButton action={pickWinner.bind(null, object, c.id, s.v.id)} label="Send this to the rest" busy="Sending…" confirm={`Send “${s.v.name}” to everyone left in the audience now? This can't be undone.`} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Section>
          );
        }),
      )}
    </div>
  );
}

async function Links({ orgId, appHref }: { orgId: string; appHref: string }) {
  const [links, res] = await Promise.all([rawRecords(orgId, 'MarketingLink', undefined, 5000), campaignOutcomes(orgId)]);
  const sorted = links.sort((a, b) => num(b.data.clicks) - num(a.data.clicks));
  return (
    <Section title="Tracked links" hint="Every link in a campaign or post becomes a short tracked link. Add your own (for print, QR codes, ads) as a new Tracked Link." action={<Link href={`${appHref}/MarketingLink/new`} className="btn-secondary">New tracked link</Link>}>
      {sorted.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Link</th>
              <th className={TH}>Goes to</th>
              <th className={TH}>Short link</th>
              <th className={THR}>Clicks</th>
              <th className={THR}>Unique</th>
              <th className={THR}>Enquiries</th>
              <th className={THR}>Orders</th>
              <th className={THR}>Revenue</th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((l) => {
              const o = res.get(`MarketingLink:${l.id}`);
              return (
                <tr key={l.id} className="border-t border-line">
                  <td className={TD}>
                    <Link href={`${appHref}/MarketingLink/${l.id}`} className="text-el hover:underline">
                      {l.name}
                    </Link>
                  </td>
                  <td className={`${TD} max-w-xs truncate text-xs text-muted`}>{str(l.data.targetUrl)}</td>
                  <td className={`${TD} font-mono text-xs`}>/r/{str(l.data.code)}</td>
                  <td className={TDR}>{num(l.data.clicks)}</td>
                  <td className={TDR}>{num(l.data.uniqueClicks)}</td>
                  <td className={TDR}>{o?.leads ?? 0}</td>
                  <td className={TDR}>{o?.orders ?? 0}</td>
                  <td className={TDR}>{money(o?.invoiced ?? 0)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <Empty text="No tracked links yet: they are made when a campaign with links is sent." />
      )}
    </Section>
  );
}

async function Funnel({ orgId, days, base }: { orgId: string; days: number; base: string }) {
  const rows = await utmFunnel(orgId, days);
  return (
    <Section
      title="From website visit to sale"
      hint="Visits tagged with utm_source / utm_campaign (tracked links add them), the enquiries those visitors became, and their orders and invoices. Credit goes to the first tagged visit."
      action={
        <form action={base} className="flex items-center gap-2">
          <input type="hidden" name="view" value="utm" />
          <select name="days" defaultValue={String(days)} className="field-input w-auto" aria-label="Period">
            {[30, 90, 180, 365].map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </select>
          <button className="btn-secondary">Show</button>
        </form>
      }
    >
      {rows.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Source</th>
              <th className={TH}>Campaign</th>
              <th className={THR}>Visits</th>
              <th className={THR}>Visitors</th>
              <th className={THR}>Enquiries</th>
              <th className={THR}>Deals</th>
              <th className={THR}>Orders</th>
              <th className={THR}>Order value</th>
              <th className={THR}>Invoiced</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.source}|${r.campaign}`} className="border-t border-line">
                <td className={TD}>{r.source}</td>
                <td className={TD}>{r.campaign}</td>
                <td className={TDR}>{r.visits}</td>
                <td className={TDR}>{r.visitors}</td>
                <td className={TDR}>{r.leads}</td>
                <td className={TDR}>{r.deals}</td>
                <td className={TDR}>{r.orders}</td>
                <td className={TDR}>{money(r.orderValue)}</td>
                <td className={TDR}>{money(r.invoiced)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="No tagged visits. Turn on website tracking (Settings → Sales) and use tracked links or utm_ tags." />
      )}
    </Section>
  );
}

async function Undelivered({ orgId, appHref }: { orgId: string; appHref: string }) {
  const rows = await undelivered(orgId, 24);
  return (
    <Section title="Not delivered in the last 24 hours" hint="Campaign owners get an email about these, at most once an hour. Hard bounces and spam complaints go on the opt-out list.">
      {rows.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Message</th>
              <th className={TH}>To</th>
              <th className={TH}>Status</th>
              <th className={TH}>Why</th>
              <th className={TH}>When</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.id} className="border-t border-line">
                <td className={TD}>
                  <Link href={`${appHref}/MailingTrace/${t.id}`} className="text-el hover:underline">
                    {t.name}
                  </Link>
                </td>
                <td className={TD}>{str(t.data.email) || str(t.data.mobile)}</td>
                <td className={TD}>{str(t.data.status)}</td>
                <td className={`${TD} max-w-md text-xs text-muted`}>{str(t.data.error)}</td>
                <td className={TD}>{formatDateTimeIN(t.updatedAt.toISOString())}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="Everything sent in the last 24 hours was delivered (as far as the providers have reported)." />
      )}
    </Section>
  );
}
