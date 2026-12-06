'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ArrowRight, Building2, Handshake, UserRound } from 'lucide-react';
import { convertEnquiry } from '@/lib/crm/convert';

interface Option {
  id: string;
  name: string;
}

function Choice({ name, options, value, onChange, newLabel }: { name: string; options: Option[]; value: string; onChange: (v: string) => void; newLabel: string }) {
  return (
    <div className="space-y-1.5">
      {[{ id: 'new', name: newLabel }, ...options.map((o) => ({ id: o.id, name: `Use existing: ${o.name}` }))].map((o) => (
        <label key={o.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2.5 text-sm ${value === o.id ? 'border-slate-900 bg-slate-50' : 'border-line hover:bg-gray-50'}`}>
          <input type="radio" name={name} checked={value === o.id} onChange={() => onChange(o.id)} className="accent-slate-900" />
          {o.name}
        </label>
      ))}
    </div>
  );
}

export function ConvertForm({
  appHref,
  enquiryId,
  personName,
  company,
  customers,
  contacts,
  canCreateDeal,
  defaults,
}: {
  appHref: string;
  enquiryId: string;
  personName: string;
  company: string;
  customers: Option[];
  contacts: Option[];
  canCreateDeal: boolean;
  defaults: { dealName: string; amount: string; closeDate: string };
}) {
  const router = useRouter();
  const [customer, setCustomer] = useState('new');
  const [contact, setContact] = useState('new');
  const [createDeal, setCreateDeal] = useState(canCreateDeal);
  const [deal, setDeal] = useState(defaults);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      setError(null);
      const r = await convertEnquiry(appHref, enquiryId, { customer, contact, createDeal, ...deal });
      if (!r.ok) return setError(r.error);
      router.push(r.href);
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {error && (
        <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
      <section className="card p-5">
        <h2 className="mb-3 flex items-center gap-2 font-semibold">
          <Building2 className="h-4 w-4 text-el" /> Customer
        </h2>
        <Choice name="customer" options={customers} value={customer} onChange={setCustomer} newLabel={`Create a new customer: ${company}`} />
      </section>
      <section className="card p-5">
        <h2 className="mb-3 flex items-center gap-2 font-semibold">
          <UserRound className="h-4 w-4 text-el" /> Contact
        </h2>
        <Choice name="contact" options={contacts} value={contact} onChange={setContact} newLabel={`Create a new contact: ${personName}`} />
      </section>
      {canCreateDeal && (
        <section className="card p-5">
          <label className="flex items-center gap-2 font-semibold">
            <input type="checkbox" checked={createDeal} onChange={(e) => setCreateDeal(e.target.checked)} className="h-4 w-4 accent-slate-900" />
            <Handshake className="h-4 w-4 text-el" /> Create a deal
          </label>
          {createDeal && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block sm:col-span-2">
                <span className="mb-1 block text-xs font-medium">Deal name</span>
                <input className="field-input" value={deal.dealName} onChange={(e) => setDeal({ ...deal, dealName: e.target.value })} required maxLength={255} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium">Amount (₹)</span>
                <input className="field-input" inputMode="decimal" value={deal.amount} onChange={(e) => setDeal({ ...deal, amount: e.target.value })} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium">Expected closing date</span>
                <input type="date" className="field-input" value={deal.closeDate} onChange={(e) => setDeal({ ...deal, closeDate: e.target.value })} required />
              </label>
            </div>
          )}
        </section>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={() => router.back()}>
          Cancel
        </button>
        <button type="submit" className="btn-primary" disabled={pending}>
          {pending ? 'Converting…' : 'Convert'} <ArrowRight className="h-4 w-4" />
        </button>
      </div>
    </form>
  );
}
