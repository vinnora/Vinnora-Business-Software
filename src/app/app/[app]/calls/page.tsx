import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { sql } from 'drizzle-orm';
import { CallQueue, type QueuedCall } from '@/components/sales/call-queue';
import { requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { isId, rawRecords, str } from '@/lib/finance/system';
import { dateFromToday } from '@/lib/india';
import { siteOrigin } from '@/lib/crm/share-link';
import { calendarPath } from '@/lib/sales/calendar';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Call Queue' };

export default function CallsPage(props: PageProps<'/app/[app]/calls'>) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Calls {...props} />
    </Suspense>
  );
}

const PRIORITY: Record<string, number> = { High: 0, Normal: 1, Low: 2 };
/** Where the number to dial is, by the object the call is about. */
const PHONE_FIELDS: Record<string, string[]> = { Enquiry: ['mobile', 'whatsapp'], Contact: ['mobile', 'phone', 'whatsapp'], Customer: ['phone'] };

async function Calls({ params, searchParams }: PageProps<'/app/[app]/calls'>) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'FollowUp').read) notFound();
  const appHref = `/app/${app}`;
  const today = dateFromToday(cu.org.timezone, 0);
  // Managers (who can see every follow-up) can look at the whole team's queue.
  const team = sp.who === 'team' && objectAccess(cu, 'FollowUp').viewAll;
  const orgId = cu.org.id;
  const rows = await rawRecords(
    orgId,
    'FollowUp',
    sql`${records.data}->>'type' = 'Call' and coalesce(${records.data}->>'status', 'Open') in ('Open', 'In Progress') and coalesce(${records.data}->>'dueDate', ${today}) <= ${today} ${team ? sql`` : sql`and ${records.ownerId} = ${cu.user.id}`}`,
    500,
  );
  rows.sort((a, b) => str(a.data.dueDate).localeCompare(str(b.data.dueDate)) || (PRIORITY[str(a.data.priority)] ?? 1) - (PRIORITY[str(b.data.priority)] ?? 1) || str(a.data.reminderAt).localeCompare(str(b.data.reminderAt)));

  // The record each call is about, its phone number and the contact's.
  const queue: QueuedCall[] = [];
  for (const f of rows.slice(0, 200)) {
    const object = str(f.data.relatedObject);
    const rel = isId(f.data.relatedId) && /^[A-Za-z]+$/.test(object) ? (await rawRecords(orgId, object, sql`${records.id} = ${f.data.relatedId}`, 1))[0] : undefined;
    const contact = isId(f.data.contact) ? (await rawRecords(orgId, 'Contact', sql`${records.id} = ${f.data.contact}`, 1))[0] : undefined;
    let phone = contact ? PHONE_FIELDS.Contact.map((k) => str(contact.data[k])).find(Boolean) : undefined;
    if (!phone && rel) phone = (PHONE_FIELDS[object] ?? []).map((k) => str(rel.data[k])).find(Boolean);
    if (!phone && rel && object === 'Deal') {
      const c = isId(rel.data.primaryContact) ? (await rawRecords(orgId, 'Contact', sql`${records.id} = ${rel.data.primaryContact}`, 1))[0] : undefined;
      const cust = isId(rel.data.customer) ? (await rawRecords(orgId, 'Customer', sql`${records.id} = ${rel.data.customer}`, 1))[0] : undefined;
      phone = str(c?.data.mobile) || str(cust?.data.phone) || undefined;
    }
    queue.push({
      id: f.id,
      subject: f.name,
      dueDate: str(f.data.dueDate),
      overdue: str(f.data.dueDate) < today,
      priority: str(f.data.priority) || 'Normal',
      notes: str(f.data.comments),
      phone: phone || null,
      related: rel ? { object, id: rel.id, name: rel.name, href: `${appHref}/${object}/${rel.id}` } : null,
      contact: contact ? { name: contact.name, href: `${appHref}/Contact/${contact.id}` } : null,
    });
  }
  const templates = (await rawRecords(orgId, 'EmailTemplate', undefined, 200)).filter((t) => t.data.isActive !== false && t.data.sendOn !== 'Order Confirmed').map((t) => ({ id: t.id, name: t.name, object: str(t.data.relatedObject) }));
  const feed = `${await siteOrigin()}${calendarPath(cu.user.id)}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Call Queue</h1>
          <p className="text-sm text-muted">Calls due today and overdue, most urgent first. Tap a number to dial; log how it went and the next call is planned for you. Calls nobody answered come back on the next working day.</p>
        </div>
        {objectAccess(cu, 'FollowUp').viewAll && (
          <div className="ml-auto inline-flex rounded-lg bg-gray-100 p-1 text-sm" role="group" aria-label="Whose calls">
            {(
              [
                ['me', 'My calls'],
                ['team', 'Everyone'],
              ] as const
            ).map(([val, label]) => (
              <Link key={val} href={val === 'me' ? `${appHref}/calls` : `${appHref}/calls?who=team`} aria-current={(team ? 'team' : 'me') === val ? 'page' : undefined} className={`rounded-md px-3 py-1 ${(team ? 'team' : 'me') === val ? 'bg-white font-medium shadow' : 'text-gray-600 hover:text-ink'}`}>
                {label}
              </Link>
            ))}
          </div>
        )}
      </div>
      <CallQueue appHref={appHref} calls={queue} templates={templates} />
      <details className="card px-5 py-3 text-sm">
        <summary className="cursor-pointer font-medium">Sync meetings and calls to your calendar</summary>
        <p className="mt-2 text-muted">
          In Google Calendar choose <b>Other calendars → From URL</b> (Outlook: <b>Add calendar → Subscribe from web</b>) and paste this private address. Your meetings and timed calls appear there and on your phone; calendars refresh it every few hours. Don’t share it.
        </p>
        <input readOnly value={feed} className="field-input mt-2 w-full font-mono text-xs" aria-label="Your calendar address" />
      </details>
    </div>
  );
}
