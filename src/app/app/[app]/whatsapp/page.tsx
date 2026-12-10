import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { and, eq, inArray } from 'drizzle-orm';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { isId, rawRecords, str } from '@/lib/finance/system';
import { formatDateTimeIN } from '@/lib/india';
import { canMarket, recordSecret } from '@/lib/marketing/common';
import { accounts, mayUse, messagesOf, windowOpen } from '@/lib/marketing/whatsapp';
import { chatToEnquiry, connectWhatsapp, submitWhatsappTemplate, syncWhatsappTemplates, whatsappReply } from '@/lib/marketing/actions';
import { AutoRefresh, WhatsappComposer } from '@/components/marketing/controls';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { ActionButton } from '@/components/sales/sales-buttons';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'WhatsApp' };

const VIEWS = [
  ['inbox', 'Inbox'],
  ['templates', 'Templates'],
  ['accounts', 'Numbers & setup'],
] as const;

export default function WhatsappPage(props: PageProps<'/app/[app]/whatsapp'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Whatsapp {...props} />
    </Suspense>
  );
}

async function Whatsapp({ params, searchParams }: PageProps<'/app/[app]/whatsapp'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'WhatsappAccount').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/whatsapp`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'inbox';
  return (
    <div className="space-y-5">
      <Head title="WhatsApp" text="Conversations on your WhatsApp Business numbers, approved message templates, and setting up the numbers." />
      <Tabs base={base} views={VIEWS} current={view} label="WhatsApp views" />
      {view === 'inbox' && <Inbox cu={cu} appHref={appHref} base={base} convoId={one(sp.c)} />}
      {view === 'templates' && <Templates cu={cu} appHref={appHref} />}
      {view === 'accounts' && <Accounts cu={cu} appHref={appHref} />}
    </div>
  );
}

type CU = Awaited<ReturnType<typeof requireUser>>;
const TICK: Record<string, string> = { sent: '✓', delivered: '✓✓', read: '✓✓', failed: '!', 'not sent': '…' };

async function Inbox({ cu, appHref, base, convoId }: { cu: CU; appHref: string; base: string; convoId: string }) {
  const orgId = cu.org.id;
  const convos = (await rawRecords(orgId, 'ChatConversation', undefined, 5000))
    .filter((c) => str(c.data.channel) === 'WhatsApp')
    .map((c) => ({ c, last: messagesOf(c).at(-1) }))
    .sort((a, b) => str(b.last?.at).localeCompare(str(a.last?.at)))
    .slice(0, 200);
  const current = isId(convoId) ? convos.find((x) => x.c.id === convoId)?.c : convos[0]?.c;
  const templates = (await rawRecords(orgId, 'WhatsappTemplate', undefined, 500)).filter((t) => str(t.data.status) === 'Approved' && mayUse(cu, t) && (!current || !isId(current.data.whatsappAccount) || t.data.account === current.data.whatsappAccount));
  if (!convos.length)
    return (
      <Section title="No conversations yet">
        <Empty text="Messages to your WhatsApp number appear here once the number is connected (Numbers & setup). You can also start one from any contact, enquiry, quotation or invoice with the WhatsApp button." />
      </Section>
    );
  const msgs = current ? messagesOf(current) : [];
  const canWrite = objectAccess(cu, 'ChatConversation').edit;
  return (
    <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
      <AutoRefresh seconds={15} />
      <nav className="card max-h-[75vh] overflow-y-auto text-sm" aria-label="Conversations">
        {convos.map(({ c, last }) => (
          <Link key={c.id} href={`${base}?c=${c.id}`} className={`block border-b border-line px-3 py-2 ${c.id === current?.id ? 'bg-el/10' : 'hover:bg-gray-50'}`}>
            <span className="flex justify-between gap-2">
              <span className="truncate font-medium">{str(c.data.visitorName) || str(c.data.mobile)}</span>
              <span className="shrink-0 text-xs text-muted">{str(last?.at).slice(5, 16).replace('T', ' ')}</span>
            </span>
            <span className="block truncate text-xs text-muted">
              {last?.dir === 'out' ? '→ ' : ''}
              {last?.text}
            </span>
          </Link>
        ))}
      </nav>
      {current && (
        <section className="card flex max-h-[75vh] flex-col">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2">
            <div>
              <p className="font-medium">{str(current.data.visitorName) || str(current.data.mobile)}</p>
              <p className="text-xs text-muted">
                {str(current.data.mobile)} · {str(current.data.status)}
                {isId(current.data.contact) && (
                  <>
                    {' · '}
                    <Link className="underline" href={`${appHref}/Contact/${str(current.data.contact)}`}>
                      Contact
                    </Link>
                  </>
                )}
                {isId(current.data.enquiry) && (
                  <>
                    {' · '}
                    <Link className="underline" href={`${appHref}/Enquiry/${str(current.data.enquiry)}`}>
                      Enquiry
                    </Link>
                  </>
                )}
              </p>
            </div>
            <div className="flex gap-2">
              {!isId(current.data.enquiry) && !isId(current.data.contact) && objectAccess(cu, 'Enquiry').create && <ActionButton action={chatToEnquiry.bind(null, current.id)} label="Make enquiry" busy="Creating…" />}
              <Link href={`${appHref}/ChatConversation/${current.id}`} className="btn-secondary">
                Open record
              </Link>
            </div>
          </header>
          <ol className="flex-1 space-y-2 overflow-y-auto bg-[#efeae2] p-4">
            {msgs.map((m, i) => (
              <li key={i} className={`max-w-[80%] rounded-lg px-3 py-1.5 text-sm shadow-sm ${m.dir === 'out' ? 'ml-auto bg-[#d9fdd3]' : 'bg-white'}`}>
                {m.kind && !['text', 'template'].includes(m.kind) && <span className="block text-xs text-muted">[{m.kind}]</span>}
                {/^https:\/\//.test(str(m.media)) && m.kind === 'image' ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={str(m.media)} alt="" className="mb-1 max-h-48 rounded" />
                ) : null}
                <span className="whitespace-pre-line">{m.text}</span>
                <span className="mt-0.5 block text-right text-[10px] text-muted">
                  {m.dir === 'out' && m.by ? `${m.by} · ` : ''}
                  {formatDateTimeIN(m.at)}
                  {m.dir === 'out' && <span className={m.status === 'read' ? 'ml-1 text-blue-500' : m.status === 'failed' ? 'ml-1 text-red-700' : 'ml-1'}>{TICK[str(m.status)] ?? ''}</span>}
                </span>
              </li>
            ))}
            {!msgs.length && <li className="text-center text-xs text-muted">No messages yet.</li>}
          </ol>
          {canWrite && <WhatsappComposer convoId={current.id} windowOpen={windowOpen(current)} templates={templates.map((t) => ({ id: t.id, name: `${t.name} (${str(t.data.language)})` }))} send={whatsappReply} />}
        </section>
      )}
    </div>
  );
}

async function Templates({ cu, appHref }: { cu: CU; appHref: string }) {
  const orgId = cu.org.id;
  const list = await rawRecords(orgId, 'WhatsappTemplate', undefined, 500);
  const accts = await accounts(orgId);
  const edit = canMarket(cu) && objectAccess(cu, 'WhatsappTemplate').edit;
  return (
    <Section
      title="Message templates"
      hint="WhatsApp needs a template approved by Meta to message someone first, or 24 hours after their last message. Header, footer, buttons and {{1}}-style variables are supported, in any language Meta offers."
      action={
        <div className="flex flex-wrap gap-2">
          {edit && accts.filter((a) => recordSecret(a)).map((a) => <ActionButton key={a.id} action={syncWhatsappTemplates.bind(null, a.id)} label={`Sync from Meta${accts.length > 1 ? `: ${a.name}` : ''}`} busy="Syncing…" />)}
          <Link href={`${appHref}/WhatsappTemplate/new`} className="btn-secondary">
            New template
          </Link>
        </div>
      }
    >
      {list.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Template</th>
              <th className={TH}>Language</th>
              <th className={TH}>Category</th>
              <th className={TH}>Status</th>
              <th className={TH}>Who may use it</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id} className="border-t border-line">
                <td className={TD}>
                  <Link href={`${appHref}/WhatsappTemplate/${t.id}`} className="text-el hover:underline">
                    {t.name}
                  </Link>
                  <span className="block max-w-md truncate text-xs text-muted">{str(t.data.body)}</span>
                </td>
                <td className={TD}>{str(t.data.language)}</td>
                <td className={TD}>{str(t.data.category)}</td>
                <td className={TD}>
                  {str(t.data.status)}
                  {str(t.data.rejectedReason) && <span className="block text-xs text-red-700">{str(t.data.rejectedReason)}</span>}
                </td>
                <td className={`${TD} text-xs`}>{str(t.data.allowedUsers) ? str(t.data.allowedUsers).split(/\s+/).length + ' users' : 'Everyone'}</td>
                <td className={TD}>{edit && ['Draft', 'Rejected'].includes(str(t.data.status)) && <ActionButton action={submitWhatsappTemplate.bind(null, t.id)} label="Send to Meta" busy="Sending…" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="No templates yet: sync them from Meta, or write one and send it for approval." />
      )}
    </Section>
  );
}

async function Accounts({ cu, appHref }: { cu: CU; appHref: string }) {
  const orgId = cu.org.id;
  const list = await accounts(orgId);
  const members = await rawRecords(orgId, 'WhatsappAccountUser', undefined, 1000);
  const ids = [...new Set(members.map((m) => str(m.data.user)).filter(isId))];
  const db = await getDb();
  const names = new Map(ids.length ? (await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, orgId), inArray(users.id, ids)))).map((u) => [u.id, u.name]) : []);
  const origin = await siteOrigin();
  const admin = hasSystemPermission(cu, 'customizeApplication');
  const first = list[0];
  const templates = await rawRecords(orgId, 'WhatsappTemplate', undefined, 1000);
  return (
    <div className="space-y-4">
      <Section title="WhatsApp numbers" hint="As many numbers as you like. New conversations go to the number’s team in turn." action={<Link href={`${appHref}/WhatsappAccount/new`} className="btn-secondary">Add number</Link>}>
        {list.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Number</th>
                <th className={TH}>Status</th>
                <th className={TH}>Team</th>
                <th className={THR}>Templates</th>
                <th className={TH}>Webhook</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id} className="border-t border-line align-top">
                  <td className={TD}>
                    <Link href={`${appHref}/WhatsappAccount/${a.id}`} className="text-el hover:underline">
                      {a.name}
                    </Link>
                    <span className="block text-xs text-muted">
                      {str(a.data.displayNumber)}
                      {a.data.isDefault === true ? ' · default' : ''}
                    </span>
                  </td>
                  <td className={TD}>
                    {recordSecret(a) ? str(a.data.status) || 'Connected' : 'Not connected'}
                    {str(a.data.lastError) && <span className="block text-xs text-red-700">{str(a.data.lastError)}</span>}
                  </td>
                  <td className={`${TD} text-xs`}>
                    {members
                      .filter((m) => m.data.account === a.id && m.data.isActive !== false)
                      .map((m) => names.get(str(m.data.user)) ?? '?')
                      .join(', ') || 'The owner'}
                  </td>
                  <td className={TDR}>{templates.filter((t) => t.data.account === a.id).length}</td>
                  <td className={`${TD} text-xs`}>
                    <code className="break-all">{`${origin}/api/whatsapp/${a.id}`}</code>
                    {admin && <span className="block text-muted">Verify token: {str(a.data.verifyToken)}</span>}
                  </td>
                  <td className={TD}>
                    {admin && (
                      <MiniForm
                        action={connectWhatsapp.bind(null, a.id) as never}
                        label={recordSecret(a) ? 'Reconnect' : 'Connect'}
                        submit="Connect"
                        busy="Checking…"
                        fields={[
                          { name: 'token', label: 'Permanent access token', type: 'textarea', required: true },
                          { name: 'appSecret', label: 'App secret', hint: 'To check that webhook calls come from Meta. Required for incoming messages.' },
                        ]}
                      />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="No numbers yet." />
        )}
      </Section>
      <Section title="Setting up a number">
        <ol className="list-decimal space-y-1.5 px-9 py-4 text-sm">
          <li>
            In <a className="underline" href="https://business.facebook.com" target="_blank" rel="noreferrer">Meta Business Suite</a>, verify your business, then add a WhatsApp Business account and a phone number (it can’t be in use on the WhatsApp app).
          </li>
          <li>In developers.facebook.com, create an app of type Business and add the WhatsApp product. Note the Phone number ID and the WhatsApp Business Account ID.</li>
          <li>Add the number here (Add number) with those two IDs.</li>
          <li>In Business Settings → System users, create a system user, give it the app and the WhatsApp account, and generate a permanent token with whatsapp_business_messaging and whatsapp_business_management. Paste it with Connect, with the app secret (App settings → Basic).</li>
          <li>
            In the app’s WhatsApp → Configuration, set the callback URL to the webhook address above
            {first ? ` (e.g. ${origin}/api/whatsapp/${first.id})` : ''} and the verify token shown, then subscribe to <em>messages</em>.
          </li>
          <li>Press Sync from Meta on the Templates tab. Add team members as WhatsApp Account Users on the number’s page.</li>
        </ol>
        <p className="px-5 pb-4 text-xs text-muted">
          Cost: Meta charges per conversation or per template message, by category (marketing costs more than utility and authentication) and by the recipient’s country; replies within 24 hours of the customer’s message are free. Your Meta account is billed directly; Vinnora adds nothing. See Meta’s WhatsApp Business pricing page for current rates.
        </p>
      </Section>
    </div>
  );
}
