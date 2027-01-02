import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Star } from 'lucide-react';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { isId, rawRecord, rawRecords, str, type CU } from '@/lib/finance/system';
import { describeObject } from '@/lib/metadata/describe';
import { AUDIENCE_OBJECTS } from '@/lib/metadata/marketing-objects';
import { filterFields, parseConditions } from '@/lib/marketing/audience';
import { canMarket } from '@/lib/marketing/common';
import { blockAddress, countFilter, filterToList, pasteSubscribers, saveFilter, setSubscribed, toggleFavoriteFilter, unblockAddress } from '@/lib/marketing/actions';
import { FilterEditor, PasteBox } from '@/components/marketing/controls';
import { MiniForm } from '@/components/manufacturing/mfg-controls';
import { ActionButton } from '@/components/sales/sales-buttons';
import { ConfirmActionButton } from '@/components/marketing/confirm-action-button';
import { formatDateIN } from '@/lib/india';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR } from '@/components/hr/ui';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Audience' };

const VIEWS = [
  ['lists', 'Mailing lists'],
  ['filters', 'Recipient filters'],
  ['optouts', 'Opt-out list'],
] as const;

export default function AudiencePage(props: PageProps<'/app/[app]/audience'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Audience {...props} />
    </Suspense>
  );
}

async function Audience({ params, searchParams }: PageProps<'/app/[app]/audience'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'MailingList').read) notFound();
  const appHref = `/app/${app}`;
  const base = `${appHref}/audience`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'lists';
  const edit = canMarket(cu);
  return (
    <div className="space-y-5">
      <Head title="Audience" text="Who campaigns go to: mailing lists, saved filters on any people (contacts, enquiries, customers, employees, applicants, course attendees…), and those who opted out." />
      <Tabs base={base} views={VIEWS} current={view} label="Audience views" />
      {view === 'lists' && <Lists cu={cu} orgId={cu.org.id} appHref={appHref} base={base} listId={one(sp.list)} edit={edit} />}
      {view === 'filters' && <Filters cu={cu} orgId={cu.org.id} base={base} filterId={one(sp.filter)} edit={edit} readable={(api) => objectAccess(cu, api).read} />}
      {view === 'optouts' && <OptOuts orgId={cu.org.id} edit={edit && objectAccess(cu, 'MarketingOptOut').edit} />}
    </div>
  );
}

async function Lists({ cu, orgId, appHref, base, listId, edit }: { cu: CU; orgId: string; appHref: string; base: string; listId: string; edit: boolean }) {
  const lists = await rawRecords(orgId, 'MailingList', undefined, 500);
  const members = await rawRecords(orgId, 'MailingContact', undefined, 200000);
  const count = new Map<string, { n: number; out: number }>();
  for (const m of members) {
    const c = count.get(str(m.data.mailingList)) ?? { n: 0, out: 0 };
    c.n++;
    if (m.data.optedOut === true) c.out++;
    count.set(str(m.data.mailingList), c);
  }
  const list = isId(listId) ? lists.find((l) => l.id === listId) : undefined;
  // The Import / Export page is in Settings.
  const setup = hasSystemPermission(cu, 'viewSetup') || hasSystemPermission(cu, 'customizeApplication');
  const mine = list ? members.filter((m) => m.data.mailingList === list.id) : [];
  return (
    <div className="space-y-4">
      <Section title="Mailing lists" hint="Send campaigns to a list by choosing “Mailing List” as the audience." action={<Link href={`${appHref}/MailingList/new`} className="btn-secondary">New list</Link>}>
        {lists.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>List</th>
                <th className={THR}>Subscribed</th>
                <th className={THR}>Opted out</th>
                <th className={TH}>Shown when unsubscribing</th>
              </tr>
            </thead>
            <tbody>
              {lists.map((l) => {
                const c = count.get(l.id) ?? { n: 0, out: 0 };
                return (
                  <tr key={l.id} className={`border-t border-line ${l.id === list?.id ? 'bg-el/5' : ''}`}>
                    <td className={TD}>
                      <Link href={`${base}?view=lists&list=${l.id}`} className="text-el hover:underline">
                        {l.name}
                      </Link>
                    </td>
                    <td className={TDR}>{c.n - c.out}</td>
                    <td className={TDR}>{c.out}</td>
                    <td className={TD}>{l.data.isPublic === false ? 'No' : 'Yes'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty text="No mailing lists yet." />
        )}
      </Section>
      {list && (
        <Section
          title={list.name}
          hint={`${mine.length} people. Duplicates (same email or mobile) are skipped when adding.`}
          action={
            <div className="flex flex-wrap gap-2">
              {setup && hasSystemPermission(cu, 'importData') && (
                <Link href={`/setup/import-export?tab=import&object=MailingContact`} className="btn-secondary">
                  Import CSV / Excel
                </Link>
              )}
              {setup && hasSystemPermission(cu, 'exportReports') && (
                <Link href={`/setup/import-export?tab=export&object=MailingContact`} className="btn-secondary">
                  Export
                </Link>
              )}
              <Link href={`${appHref}/MailingList/${list.id}`} className="btn-secondary">
                Open list
              </Link>
            </div>
          }
        >
          {edit && hasSystemPermission(cu, 'importData') && <PasteBox send={pasteSubscribers.bind(null, list.id)} label="Add to the list" placeholder={'Paste one person per line: name, email, mobile, company, city\nAsha Rao, asha@example.com, 98450 12345, Rao Traders, Pune'} />}
          {mine.length ? (
            <table className="w-full text-sm">
              <thead className="bg-gray-50">
                <tr>
                  <th className={TH}>Name</th>
                  <th className={TH}>Email</th>
                  <th className={TH}>Mobile</th>
                  <th className={TH}>Came from</th>
                  <th className={TH}>Subscribed</th>
                </tr>
              </thead>
              <tbody>
                {mine.slice(0, 300).map((m) => (
                  <tr key={m.id} className="border-t border-line">
                    <td className={TD}>
                      <Link href={`${appHref}/MailingContact/${m.id}`} className="hover:underline">
                        {m.name}
                      </Link>
                    </td>
                    <td className={TD}>{str(m.data.email)}</td>
                    <td className={TD}>{str(m.data.mobile)}</td>
                    <td className={TD}>{str(m.data.source)}</td>
                    <td className={TD}>
                      {edit ? <ActionButton action={setSubscribed.bind(null, m.id, m.data.optedOut === true)} label={m.data.optedOut === true ? 'Opted out: subscribe' : 'Yes: opt out'} busy="Saving…" /> : m.data.optedOut === true ? 'Opted out' : 'Yes'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="Nobody on this list yet: paste people above, import a file, or add a filter’s people from Recipient filters." />
          )}
          {mine.length > 300 && <p className="px-5 py-2 text-xs text-muted">Showing 300 of {mine.length}: open the list for all.</p>}
        </Section>
      )}
    </div>
  );
}

async function Filters({ cu, orgId, base, filterId, edit, readable }: { cu: CU; orgId: string; base: string; filterId: string; edit: boolean; readable: (api: string) => boolean }) {
  const filters = (await rawRecords(orgId, 'MarketingFilter', undefined, 500)).sort((a, b) => Number(b.data.isFavorite === true) - Number(a.data.isFavorite === true) || a.name.localeCompare(b.name));
  const current = filterId === 'new' ? null : isId(filterId) ? await rawRecord(orgId, 'MarketingFilter', filterId) : null;
  const objects = [];
  for (const api of AUDIENCE_OBJECTS) {
    if (!readable(api)) continue;
    const def = await describeObject(orgId, api);
    if (def) objects.push({ api, label: def.pluralLabel, fields: await filterFields(cu, api) });
  }
  const lists = await rawRecords(orgId, 'MailingList', undefined, 500);
  const showEditor = edit && (filterId === 'new' || current);
  return (
    <div className="space-y-4">
      <Section title="Saved filters" hint="Favourites first. Campaigns and journeys can use any of them as their audience." action={edit ? <Link href={`${base}?view=filters&filter=new`} className="btn-secondary">New filter</Link> : undefined}>
        {filters.length ? (
          <table className="w-full text-sm">
            <thead className="bg-gray-50">
              <tr>
                <th className={TH}>Filter</th>
                <th className={TH}>People from</th>
                <th className={THR}>Matched (last count)</th>
                <th className={TH} />
              </tr>
            </thead>
            <tbody>
              {filters.map((f) => (
                <tr key={f.id} className={`border-t border-line ${f.id === current?.id ? 'bg-el/5' : ''}`}>
                  <td className={TD}>
                    {edit ? (
                      <ActionButton action={toggleFavoriteFilter.bind(null, f.id)} label="" busy="" title={f.data.isFavorite === true ? 'Favourite: click to remove' : 'Add to favourites'} icon={<Star className={`h-4 w-4 ${f.data.isFavorite === true ? 'fill-amber-400 text-amber-500' : 'text-muted'}`} />} />
                    ) : null}{' '}
                    <Link href={`${base}?view=filters&filter=${f.id}`} className="text-el hover:underline">
                      {f.name}
                    </Link>
                  </td>
                  <td className={TD}>{str(f.data.targetObject) || 'Contact'}</td>
                  <td className={TDR}>{str(f.data.lastCount)}</td>
                  <td className={TD}>
                    {edit && lists.length > 0 && (
                      <MiniForm action={filterToList.bind(null, f.id) as never} label="Add to a list" submit="Add" busy="Adding…" fields={[{ name: 'listId', label: 'Mailing list', type: 'select', options: lists.map((l) => ({ value: l.id, label: l.name })) }]} />
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <Empty text="No saved filters yet." />
        )}
      </Section>
      {showEditor && (
        <Section title={current ? `Edit: ${current.name}` : 'New filter'} hint="Conditions can follow links: “Customer → City”, or type a path through several links such as customer.parentCustomer.city.">
          <div className="p-4">
            <FilterEditor
              id={current?.id ?? null}
              objects={objects}
              initial={{ name: current?.name ?? '', targetObject: str(current?.data.targetObject) || 'Contact', matchMode: str(current?.data.matchMode) || 'All conditions', conditions: current ? parseConditions(current.data.conditions) : [], isFavorite: current?.data.isFavorite === true }}
              count={countFilter}
              save={saveFilter}
            />
          </div>
        </Section>
      )}
    </div>
  );
}

async function OptOuts({ orgId, edit }: { orgId: string; edit: boolean }) {
  const rows = (await rawRecords(orgId, 'MarketingOptOut', undefined, 20000)).sort((a, b) => str(b.data.optedOutAt).localeCompare(str(a.data.optedOutAt)));
  return (
    <Section
      title="Opt-out list"
      hint="Nobody here gets marketing on that channel, whatever list or filter they are in. Unsubscribe links, SMS stop links, WhatsApp STOP replies, hard bounces and spam complaints add to it."
      action={
        edit ? (
          <MiniForm
            action={blockFromForm as never}
            label="Add"
            submit="Add"
            busy="Adding…"
            fields={[
              { name: 'address', label: 'Email or mobile', required: true },
              { name: 'channel', label: 'No more', type: 'select', options: ['All', 'Email', 'SMS', 'WhatsApp'].map((v) => ({ value: v, label: v === 'All' ? 'Marketing at all' : v })) },
              { name: 'reason', label: 'Why (optional)' },
            ]}
          />
        ) : undefined
      }
    >
      {rows.length ? (
        <table className="w-full text-sm">
          <thead className="bg-gray-50">
            <tr>
              <th className={TH}>Address</th>
              <th className={TH}>Channel</th>
              <th className={TH}>How</th>
              <th className={TH}>Why</th>
              <th className={TH}>When</th>
              <th className={TH} />
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 1000).map((o) => (
              <tr key={o.id} className="border-t border-line">
                <td className={TD}>{o.name}</td>
                <td className={TD}>{str(o.data.channel)}</td>
                <td className={TD}>{str(o.data.origin)}</td>
                <td className={`${TD} text-xs text-muted`}>{str(o.data.reason)}</td>
                <td className={TD}>{formatDateIN(o.data.optedOutAt)}</td>
                <td className={TD}>{edit && <ConfirmActionButton action={unblockAddress.bind(null, o.id)} label="Remove" busy="Removing…" title="Only if they asked to hear from you again" confirm="They asked not to be contacted. Remove them from the opt-out list?" />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <Empty text="Nobody has opted out." />
      )}
    </Section>
  );
}

async function blockFromForm(input: { address?: string; channel?: string; reason?: string }) {
  'use server';
  return blockAddress(str(input?.address), str(input?.channel), str(input?.reason) || undefined);
}

