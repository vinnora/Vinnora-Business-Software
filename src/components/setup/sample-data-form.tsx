'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { Database, Trash2, Truck } from 'lucide-react';
import { addFleetSampleData, addSampleData, deleteSampleData } from '@/lib/crm/settings-actions';
import { formatDateTimeIN } from '@/lib/india';

const WHAT = [
  'Six customers in different states (so you see both CGST + SGST and IGST), with contacts',
  'Eight products with HSN or SAC codes, and a dealer price list',
  'Enquiries, and deals at every stage of your pipeline',
  'Quotations, sales orders and invoices with line items; payments, including one with TDS',
  'Follow-ups due today and overdue, and meetings',
  'Tickets, AMCs and warranties, installed products, job cards, visits, technicians, SLA policies and help articles',
  'A fleet: three buses on Tamil Nadu routes and four lorries, with crew, five weeks of trips, diesel and expenses, services, tyres, workshop job cards and contracts',
  'A few records for each custom object',
];

export function SampleDataForm({ loaded, loadedAt, businessType, fleet = true }: { loaded: number; loadedAt: string | null; businessType: 'goods' | 'services' | null; /** Whether the sample fleet is among the loaded records. */ fleet?: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: typeof addSampleData) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: r.message || 'Done.' } : { ok: false, text: r.error });
      if (r.ok) router.refresh();
    });

  return (
    <section className="card space-y-4 p-5">
      {loaded ? (
        <>
          <p className="text-sm">
            <span className="font-medium">{loaded} sample records</span> are in this workspace{loadedAt ? `, added on ${formatDateTimeIN(loadedAt)}` : ''}.
          </p>
          <p className="text-sm text-muted">
            Removing deletes these records for good, along with follow-ups, notes and files added to them. Records you created yourself stay. If one of your records links to a sample record, that link will be empty.
          </p>
          {!fleet && (
            <div className="rounded-lg border border-line p-3">
              <p className="text-sm">The sample fleet is not in this workspace yet: three buses and four lorries with crew, trips, diesel, services, tyres and workshop job cards.</p>
              <button type="button" className="btn-primary mt-2" disabled={pending} onClick={() => run(addFleetSampleData)}>
                <Truck className="h-4 w-4" /> {pending ? 'Adding… this takes up to a minute' : 'Add Fleet sample data'}
              </button>
            </div>
          )}
          <button
            type="button"
            className="btn-secondary text-red-700"
            disabled={pending}
            onClick={() => window.confirm(`Delete all ${loaded} sample records? This can't be undone.`) && run(deleteSampleData)}
          >
            <Trash2 className="h-4 w-4" /> {pending ? 'Removing…' : 'Remove sample data'}
          </button>
        </>
      ) : (
        <>
          <div>
            <h2 className="font-semibold">What gets added</h2>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-700">
              {WHAT.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </div>
          <p className="text-sm text-muted">
            Products follow {businessType === 'services' ? 'Services / Projects' : 'Goods / Products'} under What You Sell. Dates are set around today. Phone numbers are dummies (90000 xxxxx) and emails use example.com, and no
            automations, emails, WhatsApp messages or webhooks are sent while loading.
          </p>
          <button type="button" className="btn-primary" disabled={pending} onClick={() => run(addSampleData)}>
            <Database className="h-4 w-4" /> {pending ? 'Adding… this takes a few seconds' : 'Add sample data'}
          </button>
        </>
      )}
      {msg && (
        <p role="status" className={`text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>
          {msg.text}
        </p>
      )}
    </section>
  );
}
