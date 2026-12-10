import Link from 'next/link';
import { Suspense } from 'react';
import { MessageCircle, Phone } from 'lucide-react';
import { DoneButton } from '@/components/mobile/done-button';
import { requireUser } from '@/lib/auth/current';
import { dueReminders, type Reminder } from '@/lib/crm/reminders';
import { waLink } from '@/lib/crm/whatsapp';
import { personFor } from '@/lib/crm/whatsapp-templates';
import { objectAccess } from '@/lib/data/access';
import { getRecord } from '@/lib/data/records';
import { formatDateIN } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Today' };

export default function TodayPage(props: PageProps<'/app/[app]/today'>) {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Today {...props} />
    </Suspense>
  );
}

const timeIn = (iso: string, tz: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: tz });

async function Today({ params }: PageProps<'/app/[app]/today'>) {
  const { app } = await params;
  const base = `/app/${app}`;
  const cu = await requireUser();
  const tz = cu.org.timezone || 'Asia/Kolkata';
  if (!objectAccess(cu, 'FollowUp').read) return <p className="text-sm text-muted">You don&apos;t have access to follow-ups.</p>;
  const [today, overdue] = await Promise.all([dueReminders(cu, 30, 'today'), dueReminders(cu, 30, 'overdue')]);

  // Who to call or message for each follow-up: the person on the record it belongs to.
  const people = new Map<string, { name: string; person: Awaited<ReturnType<typeof personFor>> }>();
  await Promise.all(
    [...today.items, ...overdue.items].map(async (r) => {
      if (!r.related) return;
      try {
        const { record } = await getRecord(cu, r.related.object, r.related.id);
        people.set(r.id, { name: String(record.values.name ?? ''), person: await personFor(cu, r.related.object, record.values) });
      } catch {
        // No access to the related record: show the follow-up without call buttons.
      }
    }),
  );

  const Item = ({ r }: { r: Reminder }) => {
    const p = people.get(r.id);
    const who = p?.person;
    const hi = who?.person && who.to ? `Hello ${who.to.split(/\s+/)[0]},` : 'Hello,';
    return (
      <li className="card p-3">
        <Link href={r.related ? `${base}/${r.related.object}/${r.related.id}` : `${base}/FollowUp/${r.id}`} className="block">
          <span className="block font-medium">{r.name}</span>
          <span className={`block text-xs ${r.overdue ? 'font-medium text-red-600' : 'text-muted'}`}>
            {[r.type, p?.name, r.overdue ? `Overdue since ${formatDateIN(r.dueDate)}` : r.remindAt ? timeIn(r.remindAt, tz) : 'Today'].filter(Boolean).join(' · ')}
          </span>
        </Link>
        <div className="mt-2 flex gap-2">
          {who?.call && (
            <a href={`tel:+${who.call}`} className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-el text-sm font-medium text-white active:opacity-80">
              <Phone className="h-4 w-4" /> Call
            </a>
          )}
          {who && (
            <a
              href={waLink(who.number, `${hi} this is ${cu.user.name.split(' ')[0]} from ${cu.org.name}, following up as promised. Is this a good time to talk?`)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-600 text-sm font-medium text-white active:opacity-80"
            >
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </a>
          )}
          <DoneButton appHref={base} id={r.id} />
        </div>
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-md space-y-5">
      <section>
        <h1 className="mb-2 text-xl font-semibold">Calls &amp; tasks due today ({today.total})</h1>
        {today.items.length ? <ul className="space-y-2">{today.items.map((r) => <Item key={r.id} r={r} />)}</ul> : <p className="card p-4 text-sm text-muted">Nothing due today.</p>}
      </section>
      <section>
        <h2 className="mb-2 text-lg font-semibold text-red-700">Overdue follow-ups ({overdue.total})</h2>
        {overdue.items.length ? <ul className="space-y-2">{overdue.items.map((r) => <Item key={r.id} r={r} />)}</ul> : <p className="card p-4 text-sm text-muted">Nothing overdue. Well done!</p>}
      </section>
    </div>
  );
}
