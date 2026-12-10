/**
 * Sales additions to record pages: header buttons (follow, email from a template, quotation → order
 * → invoice, variants, loyalty, enrichment, calendar) and panels (sales warnings, the stage guide,
 * a 360° summary of customers and deals, the predicted win chance, the variant grid). Server component.
 */
import Link from 'next/link';
import { sql } from 'drizzle-orm';
import { AlertTriangle, ArrowRight, CalendarPlus, Layers, Printer, Sparkles } from 'lucide-react';
import type { CurrentUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { listAllRecords, type RecordView } from '@/lib/data/records';
import { records } from '@/lib/db/schema';
import { isId, num, rawRecords, str } from '@/lib/finance/system';
import { formatDateIN, formatINR } from '@/lib/india';
import { addVariantLines, dispatchSalesOrder, enrichEnquiry, makeVariants, orderToInvoice, quotationToOrder, redeemPoints, toggleFollow } from '@/lib/sales/actions';
import { kitOf } from '@/lib/sales/fulfil';
import { googleCalendarLink } from '@/lib/sales/calendar';
import { explainWinChance } from '@/lib/sales/predict';
import { isFollowing } from '@/lib/sales/rules';
import { ActionButton, DispatchButton, FollowButton, RedeemPointsButton, TemplateEmailButton, VariantGrid, type DispatchLine, type VariantFamily } from './sales-buttons';

type CU = NonNullable<CurrentUser>;

/** Objects people follow and email from. */
const FOLLOWABLE = new Set(['Enquiry', 'Deal', 'Customer', 'Contact', 'Quotation', 'SalesOrder', 'Invoice', 'Ticket', 'Project', 'ProjectTask', 'Subscription']);
const EMAILABLE = new Set(['Enquiry', 'Deal', 'Customer', 'Contact', 'Quotation', 'SalesOrder', 'Invoice']);

export async function SalesButtons({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const v = record.values;
  const id = record.id;
  const following = FOLLOWABLE.has(object) && objectAccess(cu, 'RecordFollow').create ? Boolean(await isFollowing(cu.user.id, cu.org.id, object, id)) : null;
  const loyalty = cu.org.settings?.sales?.loyalty;
  return (
    <>
      {following !== null && <FollowButton following={following} action={toggleFollow.bind(null, appHref, object, id)} />}
      {EMAILABLE.has(object) && objectAccess(cu, 'FollowUp').create && <TemplateEmailButton appHref={appHref} object={object} id={id} />}
      {object === 'Quotation' && objectAccess(cu, 'SalesOrder').create && v.status !== 'Rejected' && v.status !== 'Expired' && (
        <ActionButton
          primary={v.status === 'Accepted' && !isId(v.salesOrder)}
          action={quotationToOrder.bind(null, appHref, id)}
          label={isId(v.salesOrder) ? 'Open sales order' : 'Confirm as order'}
          busy="Creating…"
          title="Make a sales order from this quotation, with the same lines (optional extras left out)"
          icon={<ArrowRight className="h-4 w-4" />}
        />
      )}
      {object === 'SalesOrder' && objectAccess(cu, 'Invoice').create && v.status !== 'Draft' && v.status !== 'Cancelled' && (
        <ActionButton
          action={orderToInvoice.bind(null, appHref, id)}
          label="Create invoice"
          busy="Creating…"
          title="A draft invoice for what is not invoiced yet: ordered or dispatched quantities, or time and materials, per the order's Invoice On"
          icon={<ArrowRight className="h-4 w-4" />}
        />
      )}
      {object === 'SalesOrder' && <DispatchControl cu={cu} id={id} v={v} appHref={appHref} />}
      {object === 'SalesOrder' && v.status !== 'Draft' && v.status !== 'Cancelled' && (
        <Link className="btn-secondary" href={`/print/label/${id}?app=${encodeURIComponent(appHref.split('/').pop() ?? 'crm')}`} title="Print a shipping label for each package">
          <Printer className="h-4 w-4" /> Shipping label
        </Link>
      )}
      {object === 'Product' && str(v.variantAttributes) && !isId(v.variantOf) && objectAccess(cu, 'Product').create && (
        <ActionButton action={makeVariants.bind(null, appHref, id)} label="Make variants" busy="Making…" title="One product for each combination of the variant options" icon={<Layers className="h-4 w-4" />} />
      )}
      {object === 'Customer' && loyalty?.enabled && num(v.loyaltyPoints) > 0 && (
        <RedeemPointsButton action={redeemPoints.bind(null, appHref, id)} points={num(v.loyaltyPoints)} pointValue={num(loyalty.pointValue) || 1} />
      )}
      {object === 'Enquiry' && record.access.edit && str(v.email) && (
        <ActionButton action={enrichEnquiry.bind(null, appHref, id)} label="Enrich" busy="Looking up…" title="Fill in the company and website from the email's domain" icon={<Sparkles className="h-4 w-4" />} />
      )}
      {object === 'Meeting' && str(v.startAt) && str(v.endAt) && (
        <a
          className="btn-secondary"
          target="_blank"
          rel="noreferrer"
          href={googleCalendarLink({ title: str(v.name), startAt: str(v.startAt), endAt: str(v.endAt), details: str(v.agenda), location: str(v.location) })}
        >
          <CalendarPlus className="h-4 w-4" /> Google Calendar
        </a>
      )}
    </>
  );
}

const DISPATCHABLE = ['Confirmed', 'In Production', 'Ready to Dispatch', 'Partially Dispatched'];

/** The Dispatch button with what is left on each line (services left out) and the warehouses. */
async function DispatchControl({ cu, id, v, appHref }: { cu: CU; id: string; v: Record<string, unknown>; appHref: string }) {
  if (!DISPATCHABLE.includes(str(v.status)) || !objectAccess(cu, 'StockMove').create) return null;
  const orgId = cu.org.id;
  const lines: DispatchLine[] = [];
  const rows = (await rawRecords(orgId, 'SalesOrderLine', sql`${records.data}->>'salesOrder' = ${id}`, 500)).sort((a, b) => a.name.localeCompare(b.name));
  for (const l of rows) {
    const left = Math.round((num(l.data.quantity) - num(l.data.dispatchedQty)) * 1000) / 1000;
    if (left <= 0 || !isId(l.data.product)) continue;
    const [p] = await rawRecords(orgId, 'Product', sql`${records.id} = ${l.data.product}`, 1);
    if (!p || p.data.productType === 'Service' || p.data.productType === 'Digital Product') continue;
    lines.push({ id: l.id, name: p.name, unit: str(l.data.unit), left, kit: Boolean(await kitOf(orgId, p.id)) });
  }
  if (!lines.length) return null;
  const warehouses = (await rawRecords(orgId, 'Warehouse', undefined, 200)).filter((w) => w.data.isActive !== false).map((w) => ({ id: w.id, name: w.name }));
  return <DispatchButton action={dispatchSalesOrder.bind(null, appHref, id)} lines={lines} warehouses={warehouses} defaultWarehouse={isId(v.warehouse) ? v.warehouse : ''} />;
}

async function safeList(cu: CU, object: string, field: string, value: string) {
  if (!objectAccess(cu, object).read) return [];
  try {
    return (await listAllRecords(cu, object, { filters: [{ field, operator: 'equals', value }], sortField: 'createdAt', sortDir: 'desc' }, 2000)).records;
  } catch {
    return [];
  }
}

function Stat({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="truncate text-sm font-semibold tabular-nums">{href ? <Link href={href} className="text-el hover:underline">{value}</Link> : value}</dd>
    </div>
  );
}

function Visits({ visits }: { visits: { title: string; at: string; where: string }[] }) {
  if (!visits.length) return null;
  return (
    <div className="border-t border-line px-5 py-3">
      <p className="mb-1 text-xs font-medium text-muted">Recent website visits</p>
      <ul className="space-y-0.5 text-sm">
        {visits.slice(0, 5).map((v, i) => (
          <li key={i} className="truncate">
            {v.title} <span className="text-xs text-muted">· {formatDateIN(v.at)}{v.where ? ` · ${v.where}` : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const visitRows = (rows: { data: Record<string, unknown> }[]) =>
  rows
    .map((r) => ({ title: str(r.data.pageTitle) || str(r.data.pageUrl), at: str(r.data.visitedAt), where: [str(r.data.city), str(r.data.country)].filter(Boolean).join(', ') }))
    .sort((a, b) => b.at.localeCompare(a.at));

export async function SalesPanels({ cu, object, record, appHref }: { cu: CU; object: string; record: RecordView; appHref: string }) {
  const v = record.values;
  const id = record.id;
  const orgId = cu.org.id;
  const panels: React.ReactNode[] = [];
  const dueOf = (list: RecordView[]) => list.filter((r) => r.values.status !== 'Draft' && r.values.status !== 'Cancelled').reduce((s, r) => s + Math.max(0, num(r.values.balanceDue)), 0);

  if (str(v.salesWarning)) {
    panels.push(
      <div key="warn" role="alert" className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p className="whitespace-pre-wrap">{str(v.salesWarning)}</p>
      </div>,
    );
  }

  if (object === 'Deal' && str(v.stage)) {
    const guides = await rawRecords(orgId, 'StageGuide', sql`${records.data}->>'stage' = ${str(v.stage)}`, 20);
    const g = guides.find((x) => isId(v.team) && x.data.team === v.team) ?? guides.find((x) => !isId(x.data.team));
    if (g) {
      panels.push(
        <section key="guide" className="card px-5 py-3 text-sm">
          <p className="text-xs font-medium uppercase tracking-wide text-el">{str(v.stage)}</p>
          <p className="mt-1 whitespace-pre-wrap">{str(g.data.guidance)}</p>
          {str(g.data.exitCriteria) && <p className="mt-2 whitespace-pre-wrap text-muted"><b className="text-ink">To move on:</b> {str(g.data.exitCriteria)}</p>}
        </section>,
      );
    }
  }

  if (object === 'Customer') {
    const [deals, orders, invoices, quotes, contacts] = await Promise.all([safeList(cu, 'Deal', 'customer', id), safeList(cu, 'SalesOrder', 'customer', id), safeList(cu, 'Invoice', 'customer', id), safeList(cu, 'Quotation', 'customer', id), safeList(cu, 'Contact', 'customer', id)]);
    const open = deals.filter((d) => d.values.stage !== 'Won' && d.values.stage !== 'Lost');
    const won = deals.filter((d) => d.values.stage === 'Won');
    const sales = invoices.filter((r) => r.values.status !== 'Draft' && r.values.status !== 'Cancelled' && r.values.invoiceType !== 'Proforma').reduce((s, r) => s + num(r.values.grandTotal), 0);
    const visits = contacts.length ? await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'contact' in (${sql.join(contacts.map((c) => sql`${c.id}`), sql`, `)})`, 50) : [];
    panels.push(
      <section key="360" className="card">
        <h2 className="border-b border-line px-5 py-2.5 text-sm font-semibold">At a glance</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-3 sm:grid-cols-4">
          <Stat label="Open deals" value={`${open.length} · ${formatINR(open.reduce((s, d) => s + num(d.values.amount), 0), { decimals: 0 })}`} />
          <Stat label="Won deals" value={String(won.length)} />
          <Stat label="Open quotations" value={String(quotes.filter((q) => q.values.status === 'Draft' || q.values.status === 'Sent').length)} />
          <Stat label="Orders" value={String(orders.length)} />
          <Stat label="Invoiced (all time)" value={formatINR(sales, { decimals: 0 })} />
          <Stat label="Total due" value={formatINR(dueOf(invoices), { decimals: 0 })} />
          {v.loyaltyPoints !== undefined && <Stat label="Loyalty points" value={String(num(v.loyaltyPoints))} />}
          {str(v.preferredLanguage) && <Stat label="Language" value={str(v.preferredLanguage)} />}
        </dl>
        <Visits visits={visitRows(visits)} />
      </section>,
    );
  }

  if (object === 'Deal') {
    const [quotes, orders, follow, meetings, enquiries] = await Promise.all([
      safeList(cu, 'Quotation', 'deal', id),
      safeList(cu, 'SalesOrder', 'deal', id),
      safeList(cu, 'FollowUp', 'relatedId', id),
      safeList(cu, 'Meeting', 'relatedId', id),
      safeList(cu, 'Enquiry', 'convertedDeal', id),
    ]);
    const now = new Date().toISOString();
    const next = follow.filter((f) => f.values.status === 'Open' || f.values.status === 'In Progress').sort((a, b) => str(a.values.dueDate).localeCompare(str(b.values.dueDate)))[0];
    const nextMeeting = meetings.filter((m) => str(m.values.startAt) >= now).sort((a, b) => str(a.values.startAt).localeCompare(str(b.values.startAt)))[0];
    const visits = enquiries.length ? await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'enquiry' = ${enquiries[0].id}`, 50) : [];
    panels.push(
      <section key="360" className="card">
        <h2 className="border-b border-line px-5 py-2.5 text-sm font-semibold">At a glance</h2>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-3 sm:grid-cols-4">
          <Stat label="Next action" value={next ? `${formatDateIN(next.values.dueDate)} · ${str(next.values.name)}` : str(v.nextStep) || 'None planned'} href={next ? `${appHref}/FollowUp/${next.id}` : undefined} />
          <Stat label="Next meeting" value={nextMeeting ? formatDateIN(nextMeeting.values.startAt) : '—'} href={nextMeeting ? `${appHref}/Meeting/${nextMeeting.id}` : undefined} />
          <Stat label="Emails & calls logged" value={String(follow.filter((f) => f.values.status === 'Completed' && (f.values.type === 'Email' || f.values.type === 'Call')).length)} />
          <Stat label="Quotations · Orders" value={`${quotes.length} · ${orders.length}`} />
        </dl>
        <Visits visits={visitRows(visits)} />
      </section>,
    );
  }

  if (object === 'Enquiry' && v.winProbability !== null && v.winProbability !== undefined) {
    const why = await explainWinChance(orgId, v);
    const visits = await rawRecords(orgId, 'WebVisit', sql`${records.data}->>'enquiry' = ${id}`, 50);
    panels.push(
      <section key="win" className="card">
        <div className="px-5 py-3 text-sm">
          <p>
            <b className="text-lg tabular-nums">{num(v.winProbability)}%</b> predicted chance of converting, from how enquiries like this one went before.
          </p>
          {why.length > 0 && (
            <p className="mt-1 text-xs text-muted">
              Most telling: {why.map((w) => `${w.label} (${w.effect > 0 ? 'helps' : 'hurts'})`).join(' · ')}
            </p>
          )}
        </div>
        <Visits visits={visitRows(visits)} />
      </section>,
    );
  }

  if ((object === 'Quotation' || object === 'SalesOrder' || object === 'PurchaseOrder') && record.access.edit) {
    const mains = await rawRecords(orgId, 'Product', sql`coalesce(${records.data}->>'variantAttributes', '') <> '' and coalesce(${records.data}->>'variantOf', '') = ''`, 100);
    if (mains.length) {
      const families: VariantFamily[] = [];
      for (const m of mains) {
        const attributes = str(m.data.variantAttributes)
          .split(';')
          .map((p) => {
            const [k, vs = ''] = p.split(':');
            return [k.trim(), vs.split(',').map((x) => x.trim()).filter(Boolean)] as [string, string[]];
          })
          .filter(([k, vs]) => k && vs.length)
          .slice(0, 2);
        const kids = await rawRecords(orgId, 'Product', sql`${records.data}->>'variantOf' = ${m.id} and coalesce(${records.data}->>'isActive', 'true') <> 'false'`, 500);
        if (!attributes.length || !kids.length) continue;
        families.push({
          id: m.id,
          name: m.name,
          attributes,
          variants: kids.map((k) => ({ id: k.id, values: Object.fromEntries(str(k.data.variantValues).split(';').map((p) => p.split(':').map((x) => x.trim()) as [string, string])) })),
        });
      }
      if (families.length) panels.push(<VariantGrid key="grid" families={families} action={addVariantLines.bind(null, appHref, object, id)} />);
    }
  }

  if (object === 'SalesOrder' && str(v.trackingLink)) {
    panels.push(
      <p key="track" className="text-sm">
        Shipment {str(v.trackingNumber)}:{' '}
        <a className="text-el hover:underline" href={str(v.trackingLink)} target="_blank" rel="noreferrer">
          track it
        </a>
      </p>,
    );
  }
  if (object === 'Quotation' && str(v.signedBy)) {
    panels.push(
      <section key="signed" className="card flex flex-wrap items-center gap-4 px-5 py-3 text-sm">
        <p>
          Accepted online by <b>{str(v.signedBy)}</b> on {formatDateIN(v.signedAt)}.
        </p>
        {/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(str(v.signature)) && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={str(v.signature)} alt={`Signature of ${str(v.signedBy)}`} className="h-14 rounded border border-line bg-white" />
        )}
      </section>,
    );
  }

  return panels.length ? <div className="space-y-3">{panels}</div> : null;
}
