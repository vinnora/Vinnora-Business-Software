import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import QRCode from 'qrcode';
import { FinanceSettingsForm } from '@/components/setup/finance-settings-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { financeOf, upiLink } from '@/lib/finance/settings';
import { missingEntries } from '@/lib/finance/posting';
import { rawRecords } from '@/lib/finance/system';
import { isOldGstRate } from '@/lib/gst-rates';
import { dateFromToday } from '@/lib/india';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Accounting & Payments' };

export default function FinanceSettingsPage() {
  return (
    <Suspense fallback={<div className="card h-64 animate-pulse" />}>
      <FinanceSettings />
    </Suspense>
  );
}

async function FinanceSettings() {
  const cu = await requireSetupAccess();
  const elsewhere = await settingOutsideApp(cu, '/setup/finance');
  if (elsewhere) return elsewhere;
  if (!hasSystemPermission(cu, 'customizeApplication') && !hasSystemPermission(cu, 'manageAccounting')) redirect('/setup');
  const fin = financeOf(cu.org.settings);
  const pay = cu.org.settings?.payment ?? {};
  const payee = cu.org.legalName || cu.org.name;
  // A sample QR for the preview: 1,180.00 against INV-00001.
  const sampleUpi = fin.paymentQr.upiId || pay.upiId || 'yourbusiness@upi';
  const sampleQr = await QRCode.toString(upiLink({ upiId: sampleUpi, payee: fin.paymentQr.payeeName || pay.payeeName || payee, amount: 1180, note: 'INV-00001' }), {
    type: 'svg',
    margin: 0,
    errorCorrectionLevel: 'M',
  });
  const left = await missingEntries(cu);
  const missing = left.length;
  const today = dateFromToday(cu.org.timezone);
  const oldRates = (await rawRecords(cu.org.id, 'Product')).filter((p) => p.data.isActive !== false && isOldGstRate(p.data.gstRate, today));
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Accounting &amp; Payments</h1>
        <p className="text-sm text-muted">How invoices look and get paid, the payment QR code, lock dates, credit limits, GST basis, payment reminders and currency rates.</p>
      </div>
      {(missing > 0 || oldRates.length > 0) && (
        <section className="card space-y-2 border-l-4 border-l-amber-500 p-5 text-sm">
          <h2 className="font-semibold">Needs attention</h2>
          {missing > 0 && (
            <p>
              {missing === 500 ? '500 or more' : missing} issued document{missing === 1 ? ' is' : 's are'} not in the ledgers. “Run now” under daily jobs posts {missing === 1 ? 'it' : 'them'}; first check that your opening balances don’t
              already include {missing === 1 ? 'it' : 'them'}: {left.slice(0, 10).map((m) => m.record.name).join(', ')}
              {missing > 10 ? '…' : '.'}
            </p>
          )}
          {oldRates.length > 0 && (
            <p>
              {oldRates.length} product{oldRates.length === 1 ? ' uses' : 's use'} a GST rate that has ended (12% or 28%), and new invoices copy it. Change the rate unless a notification still allows it:{' '}
              {oldRates.slice(0, 10).map((p) => p.name).join(', ')}
              {oldRates.length > 10 ? ` and ${oldRates.length - 10} more` : ''}.
            </p>
          )}
        </section>
      )}
      <section className="card flex flex-wrap items-center justify-between gap-3 p-5 text-sm">
        <div>
          <h2 className="font-semibold">Moving from other software</h2>
          <p className="text-muted">Enter the closing trial balance of your earlier software, and bring over the invoices and bills still unpaid.</p>
        </div>
        <Link href="/setup/finance/opening" className="btn-secondary">
          Opening balances
        </Link>
      </section>
      <FinanceSettingsForm
        initial={{
          template: fin.template,
          paymentQr: fin.paymentQr,
          lockDates: fin.lockDates,
          creditLimit: fin.creditLimit,
          taxBasis: fin.taxBasis,
          reminders: fin.reminders,
          autoRates: fin.autoRates,
          rateFrequency: fin.rateFrequency,
          numberOnConfirm: fin.numberOnConfirm,
          roundTotals: fin.roundTotals,
          threeWay: fin.threeWay,
          portal: fin.portal,
        }}
        defaultUpi={pay.upiId || ''}
        defaultPayee={pay.payeeName || payee}
        sampleQr={sampleQr}
        lastDailyRun={fin.lastDailyRun ?? null}
      />
    </div>
  );
}
