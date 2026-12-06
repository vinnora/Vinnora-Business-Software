'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { FileText } from 'lucide-react';
import { convertToProforma } from '@/lib/crm/proforma';

/** Quotation → Proforma Invoice, copying the customer, GST details and line items. */
export function ProformaButton({ appHref, quotationId }: { appHref: string; quotationId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="inline-flex flex-col">
      <button
        type="button"
        className="btn-secondary"
        disabled={pending}
        title="Make a proforma invoice from this quotation, for an advance payment"
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await convertToProforma(appHref, quotationId);
            if (r.ok) router.push(r.href);
            else setError(r.error);
          })
        }
      >
        <FileText className="h-4 w-4" /> {pending ? 'Creating…' : 'Proforma'}
      </button>
      {error && (
        <span role="alert" className="mt-1 max-w-56 text-xs text-red-700">
          {error}
        </span>
      )}
    </span>
  );
}
