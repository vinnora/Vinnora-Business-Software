import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { Download, History, LifeBuoy, Search } from 'lucide-react';
import { requireSetupAccess } from '@/lib/auth/current';
import { AUDIT_CATEGORIES, CATEGORY_LABELS } from '@/lib/audit/log';
import { auditActors, canViewAuditTrail, detailLines, isAuditCategory, listAuditEvents } from '@/lib/audit/queries';
import { formatDateTimeIN } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Audit Trail' };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function AuditTrailPage(props: Props) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <AuditTrail {...props} />
    </Suspense>
  );
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const PERIODS = [
  { key: '7', label: 'Last 7 days' },
  { key: '30', label: 'Last 30 days' },
  { key: '90', label: 'Last 90 days' },
  { key: 'all', label: 'All time' },
] as const;

/** The start of a period of days before now, or null for all time. */
function sinceFor(period: string, now = Date.now()): Date | null {
  return period === 'all' ? null : new Date(now - Number(period) * 86400_000);
}

const TONES: Record<string, string> = {
  settings: 'bg-sky-50 text-sky-700',
  users: 'bg-violet-50 text-violet-700',
  security: 'bg-amber-50 text-amber-800',
  'sign-in': 'bg-gray-100 text-gray-700',
  data: 'bg-emerald-50 text-emerald-700',
  billing: 'bg-teal-50 text-teal-700',
  support: 'bg-rose-50 text-rose-700',
  platform: 'bg-red-50 text-red-700',
};

/** Who changed what in the workspace: Settings, users and security, sign-ins, data, billing and Vinnora's staff. */
async function AuditTrail({ searchParams }: Props) {
  const cu = await requireSetupAccess();
  if (!canViewAuditTrail(cu)) redirect('/setup');
  const sp = await searchParams;
  const q = one(sp.q).trim().slice(0, 100);
  const category = isAuditCategory(one(sp.category)) ? one(sp.category) : null;
  const actorId = /^[0-9a-f-]{36}$/i.test(one(sp.user)) ? one(sp.user) : null;
  const period = PERIODS.some((p) => p.key === one(sp.period)) ? one(sp.period) : '30';
  const since = sinceFor(period);
  const beforeRaw = one(sp.before);
  const before = beforeRaw && !Number.isNaN(Date.parse(beforeRaw)) ? new Date(beforeRaw) : null;

  const [{ rows, more }, actors] = await Promise.all([
    listAuditEvents(cu.org.id, { category: category as never, q, actorId, since, before }),
    auditActors(cu.org.id),
  ]);
  const tz = cu.org.timezone;

  const params = (change: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const cur: Record<string, string | null> = { q: q || null, category, user: actorId, period: period === '30' ? null : period, ...change };
    for (const [k, v] of Object.entries(cur)) if (v) p.set(k, v);
    return p.toString();
  };
  const href = (change: Record<string, string | null>) => {
    const s = params({ before: null, ...change });
    return s ? `/setup/audit-trail?${s}` : '/setup/audit-trail';
  };
  const exportHref = `/api/audit/export?${params({ before: null })}`;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="grid h-10 w-10 place-items-center rounded-lg bg-el text-white">
          <History className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="text-2xl font-semibold">Audit Trail</h1>
          <p className="text-sm text-muted">Who changed what, and when: Settings, users and security, sign-ins, data imports, exports and deletions, your plan, and anything Vinnora did. Field-by-field record edits are in each record&apos;s History.</p>
        </div>
        <a href={exportHref} className="btn-secondary inline-flex items-center gap-1.5">
          <Download className="h-4 w-4" /> Download CSV
        </a>
      </div>

      <form action="/setup/audit-trail" className="flex flex-wrap items-center gap-2">
        {category && <input type="hidden" name="category" value={category} />}
        <div className="relative w-full max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input name="q" defaultValue={q} placeholder="What changed, or who" className="field-input pl-8" aria-label="Search the audit trail" />
        </div>
        <select name="user" defaultValue={actorId ?? ''} className="field-input w-auto" aria-label="Person">
          <option value="">Everyone</option>
          {actors.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select name="period" defaultValue={period} className="field-input w-auto" aria-label="Period">
          {PERIODS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.label}
            </option>
          ))}
        </select>
        <button className="btn-secondary">Show</button>
      </form>

      <div className="flex flex-wrap gap-1.5 text-sm">
        <Link href={href({ category: null })} className={`rounded-full px-3 py-1 ${category ? 'bg-gray-100 text-gray-700 hover:bg-gray-200' : 'bg-el text-white'}`}>
          All
        </Link>
        {AUDIT_CATEGORIES.map((c) => (
          <Link key={c} href={href({ category: c })} className={`rounded-full px-3 py-1 ${category === c ? 'bg-el text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
            {CATEGORY_LABELS[c]}
          </Link>
        ))}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-line bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
            <tr>
              <th className="px-4 py-2.5 whitespace-nowrap">When</th>
              <th className="px-4 py-2.5">Who</th>
              <th className="px-4 py-2.5">What happened</th>
              <th className="px-4 py-2.5">Area</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const lines = detailLines(r.details);
              return (
                <tr key={r.id} className="border-b border-line align-top last:border-0 hover:bg-gray-50">
                  <td className="px-4 py-2 whitespace-nowrap text-gray-600">{formatDateTimeIN(r.createdAt, tz)}</td>
                  <td className="px-4 py-2">
                    <span className="font-medium">{r.actorName}</span>
                    {r.actorEmail && <span className="block text-xs text-muted">{r.actorEmail}</span>}
                    {r.supportBy && (
                      <span className="mt-0.5 inline-flex items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-xs text-rose-700" title="Done by Vinnora support while signed in as this user, with your consent">
                        <LifeBuoy className="h-3 w-3" /> Vinnora support: {r.supportBy}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    {r.href ? (
                      <Link href={r.href} className="text-el hover:underline">
                        {r.summary}
                      </Link>
                    ) : (
                      r.summary
                    )}
                    {(lines.length > 0 || r.ip) && (
                      <details className="mt-1 text-xs text-muted">
                        <summary className="cursor-pointer select-none">Details</summary>
                        <ul className="mt-1 space-y-0.5">
                          {lines.map((l, i) => (
                            <li key={i} className="break-words">
                              {l}
                            </li>
                          ))}
                          {r.ip && <li>Network address: {r.ip}</li>}
                        </ul>
                      </details>
                    )}
                  </td>
                  <td className="px-4 py-2">
                    <span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ${TONES[r.category] ?? 'bg-gray-100 text-gray-700'}`}>{isAuditCategory(r.category) ? CATEGORY_LABELS[r.category] : r.category}</span>
                  </td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-muted">
                  {q || category || actorId ? 'Nothing matches.' : 'Nothing recorded in this period yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm">
        {before ? (
          <Link href={href({})} className="text-el hover:underline">
            ← Newest
          </Link>
        ) : (
          <span />
        )}
        {more && rows.length > 0 && (
          <Link href={`/setup/audit-trail?${params({ before: rows[rows.length - 1].createdAt.toISOString() })}`} className="text-el hover:underline">
            Older →
          </Link>
        )}
      </div>
    </div>
  );
}
