import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { Download } from 'lucide-react';
import type { Metadata } from 'next';
import { sql } from 'drizzle-orm';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { objectAccess } from '@/lib/data/access';
import { records } from '@/lib/db/schema';
import { rawRecords, str } from '@/lib/finance/system';
import { dateFromToday, formatDateIN, formatINR, formatNumberIN } from '@/lib/india';
import { expenses, expiries, fyStart, LOW_MILEAGE, mileage, running } from '@/lib/fleet/home';
import { DOC_WARN_DAYS, VEHICLE_DOCUMENTS } from '@/lib/metadata/fleet-objects';
import { Empty, Head, one, Section, Tabs, TD, TDR, TH, THR } from '@/components/hr/ui';

export const metadata: Metadata = { title: 'Fleet Overview' };

const VIEWS = [
  ['renewals', 'Renewals'],
  ['summary', 'Vehicle summary'],
] as const;

type Props = { params: Promise<{ app: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

export default function FleetPage(props: Props) {
  return (
    <Suspense fallback={<div className="card h-96 animate-pulse" />}>
      <Fleet {...props} />
    </Suspense>
  );
}

/** Red once expired or inside the warning days. */
const dueClass = (days: number | null) => (days !== null && days <= DOC_WARN_DAYS ? 'font-medium text-red-700' : '');
const daysTo = (today: string, d: string) => (d ? Math.round((Date.parse(`${d}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000) : null);

async function Fleet({ params, searchParams }: Props) {
  const { app } = await params;
  const sp = await searchParams;
  const cu = await requireUser();
  if (!objectAccess(cu, 'Vehicle').read) notFound();
  const orgId = cu.org.id;
  const appHref = `/app/${app}`;
  const view = VIEWS.find(([k]) => k === one(sp.view))?.[0] ?? 'renewals';
  const today = dateFromToday(cu.org.timezone, 0);
  const vehicles = (await rawRecords(orgId, 'Vehicle', undefined, 5000)).sort((a, b) => a.name.localeCompare(b.name));
  let body: React.ReactNode;

  if (view === 'renewals') {
    const crew = objectAccess(cu, 'Employee').read ? await rawRecords(orgId, 'Employee', sql`coalesce(${records.data}->>'licenceExpiry', '') <> ''`, 5000) : [];
    const contracts = objectAccess(cu, 'FleetContract').read ? await rawRecords(orgId, 'FleetContract', undefined, 10000) : [];
    const due = expiries(vehicles, crew, contracts, today).filter((e) => e.days <= DOC_WARN_DAYS);
    body = (
      <>
        <Section title={`Due now: ${due.length}`} hint={`Expired, or expiring within ${DOC_WARN_DAYS} days`}>
          {due.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Vehicle / Person</th>
                  <th className={TH}>Document</th>
                  <th className={TH}>Expiry</th>
                  <th className={THR}>Days left</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {due.map((e) => (
                  <tr key={`${e.id}-${e.document}`} className="bg-red-50/60">
                    <td className={TD}>
                      <Link className="text-el hover:underline" href={`${appHref}/${e.object}/${e.id}`}>
                        {e.name}
                      </Link>
                    </td>
                    <td className={TD}>{e.document}</td>
                    <td className={`${TD} font-medium text-red-700`}>{formatDateIN(e.expiry)}</td>
                    <td className={`${TDR} font-medium text-red-700`}>{e.days < 0 ? `Expired ${-e.days} days ago` : e.days}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty text="Nothing is due for renewal." />
          )}
        </Section>
        <Section title="Vehicle documents" hint="Insurance, FC, permit, road tax and PUC of every vehicle">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Vehicle</th>
                <th className={TH}>Type</th>
                {VEHICLE_DOCUMENTS.map(([f, label]) => (
                  <th key={f} className={TH}>
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {vehicles.map((v) => (
                <tr key={v.id}>
                  <td className={TD}>
                    <Link className="text-el hover:underline" href={`${appHref}/Vehicle/${v.id}`}>
                      {v.name}
                    </Link>
                  </td>
                  <td className={TD}>{str(v.data.vehicleType)}</td>
                  {VEHICLE_DOCUMENTS.map(([f]) => (
                    <td key={f} className={`${TD} ${dueClass(daysTo(today, str(v.data[f])))}`}>
                      {str(v.data[f]) ? formatDateIN(str(v.data[f])) : '—'}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {!vehicles.length && <Empty text="No vehicles yet." />}
        </Section>
        <Section title="Driver and conductor licences">
          {crew.length ? (
            <table className="w-full text-sm">
              <thead>
                <tr>
                  <th className={TH}>Name</th>
                  <th className={TH}>Licence No.</th>
                  <th className={TH}>Type</th>
                  <th className={TH}>Valid until</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {crew
                  .filter((e) => !['Resigned', 'Terminated'].includes(str(e.data.status)))
                  .sort((a, b) => str(a.data.licenceExpiry).localeCompare(str(b.data.licenceExpiry)))
                  .map((e) => (
                    <tr key={e.id}>
                      <td className={TD}>
                        <Link className="text-el hover:underline" href={`${appHref}/Employee/${e.id}`}>
                          {e.name}
                        </Link>
                      </td>
                      <td className={TD}>{str(e.data.licenceNumber)}</td>
                      <td className={TD}>{str(e.data.licenceType)}</td>
                      <td className={`${TD} ${dueClass(daysTo(today, str(e.data.licenceExpiry)))}`}>{formatDateIN(str(e.data.licenceExpiry))}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : (
            <Empty text="No licences recorded yet: add them on the employee." />
          )}
        </Section>
      </>
    );
  } else {
    const fy = fyStart(today);
    const [trips, logs] = await Promise.all([
      objectAccess(cu, 'FleetTrip').read ? rawRecords(orgId, 'FleetTrip', sql`${records.data}->>'tripDate' >= ${fy}`, 200000) : [],
      objectAccess(cu, 'VehicleLog').read ? rawRecords(orgId, 'VehicleLog', sql`${records.data}->>'logDate' >= ${fy}`, 200000) : [],
    ]);
    const rows = vehicles.map((v) => ({ v, r: running(trips.filter((t) => t.data.vehicle === v.id), logs.filter((l) => l.data.vehicle === v.id)) }));
    const typeAvg = (type: string) => {
      const same = rows.filter((x) => str(x.v.data.vehicleType) === type && x.r.litres > 0);
      const litres = same.reduce((s, x) => s + x.r.litres, 0);
      return litres > 0 ? same.reduce((s, x) => s + x.r.km, 0) / litres : null;
    };
    body = (
      <Section
        title={`Vehicle summary, since ${formatDateIN(fy)}`}
        hint={`Mileage in red is ${Math.round(LOW_MILEAGE * 100)}% or more below the average of the vehicle's type`}
        action={
          hasSystemPermission(cu, 'exportReports') && (
            <a className="inline-flex items-center gap-1 text-sm text-el hover:underline" href="/api/fleet/costs">
              <Download className="h-3.5 w-3.5" /> Costs by month (CSV)
            </a>
          )
        }
      >
        {rows.length ? (
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className={TH}>Vehicle</th>
                <th className={TH}>Type</th>
                <th className={THR}>Km</th>
                <th className={THR}>Loads / trips</th>
                <th className={THR}>Diesel (L)</th>
                <th className={THR}>km/L</th>
                <th className={THR}>Diesel cost</th>
                <th className={THR}>Other expenses</th>
                <th className={THR}>Revenue</th>
                <th className={THR}>Profit</th>
                <th className={THR}>Cost / km</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.map(({ v, r }) => {
                const kmpl = mileage(r);
                const avg = typeAvg(str(v.data.vehicleType));
                const low = kmpl !== null && avg !== null && kmpl < avg * (1 - LOW_MILEAGE);
                const cost = expenses(r);
                return (
                  <tr key={v.id}>
                    <td className={TD}>
                      <Link className="text-el hover:underline" href={`${appHref}/Vehicle/${v.id}`}>
                        {v.name}
                      </Link>
                    </td>
                    <td className={TD}>{str(v.data.vehicleType)}</td>
                    <td className={TDR}>{formatNumberIN(r.km)}</td>
                    <td className={TDR}>{formatNumberIN(r.loads)}</td>
                    <td className={TDR}>{formatNumberIN(r.litres)}</td>
                    <td className={`${TDR} ${low ? 'font-medium text-red-700' : ''}`}>{kmpl === null ? '—' : kmpl.toFixed(2)}</td>
                    <td className={TDR}>{formatINR(r.fuelCost)}</td>
                    <td className={TDR}>{formatINR(r.otherCost)}</td>
                    <td className={TDR}>{formatINR(r.revenue)}</td>
                    <td className={`${TDR} font-semibold ${r.revenue - cost < 0 ? 'text-red-700' : ''}`}>{formatINR(r.revenue - cost)}</td>
                    <td className={TDR}>{r.km > 0 ? formatINR(cost / r.km) : '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <Empty text="No vehicles yet." />
        )}
      </Section>
    );
  }

  return (
    <div className="space-y-4">
      <Head title="Fleet" text="Renewals of every vehicle and licence, and what each vehicle ran, earned and cost." />
      <Tabs base={`${appHref}/fleet`} views={VIEWS} current={view} label="Fleet views" />
      {body}
    </div>
  );
}
