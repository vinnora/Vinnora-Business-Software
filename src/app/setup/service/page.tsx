import type { Metadata } from 'next';
import { Suspense } from 'react';
import { desc } from 'drizzle-orm';
import { AllowButton, TestButton } from '@/components/platform/service-actions';
import { getDb } from '@/lib/db';
import { emailBlocks, serviceErrors } from '@/lib/db/schema';
import { formatDateTimeIN } from '@/lib/india';
import { checkService, COMMIT } from '@/lib/ops/health';
import { requirePlatformAdmin } from '@/lib/platform/access';

export const metadata: Metadata = { title: 'Service Status' };

export default function ServicePage() {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Service />
    </Suspense>
  );
}

/** How the server itself is doing: checks, what went wrong, and addresses that can't be emailed. */
async function Service() {
  await requirePlatformAdmin();
  const db = await getDb();
  const [checks, errors, blocks] = await Promise.all([
    checkService(),
    db.select().from(serviceErrors).orderBy(desc(serviceErrors.lastAt)).limit(50),
    db.select().from(emailBlocks).orderBy(desc(emailBlocks.createdAt)).limit(100),
  ]);
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Service Status</h1>
        <p className="text-sm text-muted">
          How the Vinnora server is doing. Version <code className="font-mono">{COMMIT.slice(0, 12)}</code>
          {COMMIT.endsWith('-changed') && ' (built with changes that are not in GitHub)'}. Only administrators of Vinnora&apos;s own workspace see this.
        </p>
      </div>

      <section className="card p-5 text-sm">
        <h2 className="font-semibold">Checks</h2>
        <ul className="mt-3 divide-y divide-line">
          {checks.map((c) => (
            <li key={c.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.ok ? 'bg-emerald-50 text-emerald-800' : c.critical ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>{c.ok ? 'OK' : 'Look'}</span>
              <span className="w-40 font-medium">{c.label}</span>
              <span className="min-w-0 flex-1 text-gray-700">{c.note}</span>
            </li>
          ))}
        </ul>
        <div className="mt-3 flex flex-wrap gap-3">
          <TestButton kind="alert" label="Send a test alert" />
          <TestButton kind="email" label="Email me a test" />
        </div>
      </section>

      <section className="card p-5 text-sm">
        <h2 className="font-semibold">What went wrong</h2>
        <p className="text-muted">The same problem is one line with a count. Personal data is taken out. Kept for 180 days.</p>
        {!errors.length && <p className="mt-3">Nothing so far.</p>}
        <ul className="mt-3 divide-y divide-line">
          {errors.map((e) => (
            <li key={e.id} className="py-2">
              <details>
                <summary className="cursor-pointer">
                  <span className="font-medium">{e.area}</span> · {e.message || e.what || 'No message'}
                  <span className="text-muted">
                    {' '}
                    · {e.count}× · last {formatDateTimeIN(e.lastAt)}
                  </span>
                </summary>
                <div className="mt-2 space-y-1 text-xs text-gray-700">
                  {e.what && <p>While: {e.what}</p>}
                  <p>First seen {formatDateTimeIN(e.firstAt)}{e.orgId && ` · workspace ${e.orgId}`}</p>
                  {e.stack && <pre className="overflow-x-auto rounded bg-gray-50 p-2">{e.stack}</pre>}
                </div>
              </details>
            </li>
          ))}
        </ul>
      </section>

      <section className="card p-5 text-sm">
        <h2 className="font-semibold">Addresses we don&apos;t email</h2>
        <p className="text-muted">Mail to them came back for good, or was marked as spam. Allow one again only when the person says it is fixed; also take it off the suppression list in Resend.</p>
        {!blocks.length && <p className="mt-3">None.</p>}
        <ul className="mt-3 divide-y divide-line">
          {blocks.map((b) => (
            <li key={b.email} className="flex flex-wrap items-center gap-3 py-2">
              <span className="min-w-0 flex-1 break-all">
                {b.email} <span className="text-muted">· {b.reason === 'bounced' ? 'Came back' : 'Marked as spam'} {formatDateTimeIN(b.createdAt)}{b.detail && ` · ${b.detail}`}</span>
              </span>
              <AllowButton email={b.email} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
