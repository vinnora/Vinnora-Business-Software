import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import QRCode from 'qrcode';
import { FinanceSettingsForm } from '@/components/setup/finance-settings-form';
import { settingOutsideApp } from '@/components/setup/app-gate';
import { hasSystemPermission, requireSetupAccess } from '@/lib/auth/current';
import { financeOf, upiLink } from '@/lib/finance/settings';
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
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Accounting &amp; Payments</h1>
        <p className="text-sm text-muted">How invoices look and get paid, the payment QR code, lock dates, credit limits, GST basis, payment reminders and currency rates.</p>
      </div>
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
