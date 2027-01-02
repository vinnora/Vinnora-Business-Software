import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronLeft } from 'lucide-react';
import { OpeningForm } from '@/components/setup/opening-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { broughtForward, openingAccounts } from '@/lib/finance/opening';
import { financeOf } from '@/lib/finance/settings';
import { formatDateIN, formatINR } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Opening balances' };

export default function OpeningPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <Opening />
    </Suspense>
  );
}

async function Opening() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/finance');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication') && !hasSystemPermission(cu, 'manageAccounting')) redirect('/setup');
  const [accounts, bf] = await Promise.all([openingAccounts(cu), broughtForward(cu)]);
  const locked = financeOf(cu.org.settings).lockDates.all;
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <Link href="/setup/finance" className="inline-flex items-center gap-1 text-sm text-el hover:underline">
          <ChevronLeft className="h-4 w-4" /> Accounting &amp; Payments
        </Link>
        <h1 className="text-2xl font-semibold">Opening balances</h1>
        <p className="text-sm text-muted">The closing trial balance of your earlier software, on the day before you start here. Debits and credits must be equal.</p>
      </div>
      <section className="card space-y-2 p-5 text-sm">
        <h2 className="font-semibold">Unpaid invoices and bills</h2>
        <p>
          Customers owe you <b className="tabular-nums">{formatINR(bf.owedToUs)}</b> and you owe vendors <b className="tabular-nums">{formatINR(bf.weOwe)}</b> on the {bf.documents} document{bf.documents === 1 ? '' : 's'} brought forward. These should match Sundry Debtors and Sundry
          Creditors below.
        </p>
        {hasSystemPermission(cu, 'importData') && (
          <p className="flex flex-wrap gap-2">
            <Link href="/setup/import-export?tab=import&object=Invoice" className="btn-secondary">Bring over unpaid invoices</Link>
            <Link href="/setup/import-export?tab=import&object=VendorBill" className="btn-secondary">Bring over unpaid bills</Link>
          </p>
        )}
      </section>
      {locked ? (
        <p className="card p-5 text-sm">The books are locked up to {formatDateIN(locked)}, so opening balances can&apos;t change.</p>
      ) : accounts.length ? (
        <OpeningForm accounts={accounts} />
      ) : (
        <p className="card p-5 text-sm">There are no ledger accounts yet. Load the chart of accounts under Accounting &amp; Payments first.</p>
      )}
    </div>
  );
}
