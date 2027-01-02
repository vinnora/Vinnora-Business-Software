'use server';

/** Settings → Finance, and the customer's "I have paid" form on the pay page. */
import { sql } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { hasSystemPermission, requireUser } from '@/lib/auth/current';
import { openShareToken, siteOrigin } from '@/lib/crm/share-link';
import { saveRecord } from '@/lib/data/records';
import { records, type FinanceSettings } from '@/lib/db/schema';
import { audit } from '@/lib/audit/log';
import { loadIndiaSetup } from './chart';
import { saveOpening } from './opening';
import { refreshRates, runDaily } from './daily';
import { invoiceValues } from './hooks';
import { ACCENTS, DEFAULT_QR, QR_DOCUMENTS, isUpiId } from './settings';
import { adminContext, isForeign, isoDay, num, patchFinance, rawRecords, str } from './system';

export type FinanceResult = { ok: true; message?: string } | { ok: false; error: string };

async function requireFinanceAdmin() {
  const cu = await requireUser();
  if (!hasSystemPermission(cu, 'manageAccounting') && !hasSystemPermission(cu, 'customizeApplication')) throw new Error('Only administrators and finance managers can change this');
  return cu;
}

const guard = async (fn: () => Promise<FinanceResult>): Promise<FinanceResult> => {
  try {
    return await fn();
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong' };
  }
};

/** Settings → Accounting & Payments → Opening balances: the whole trial balance, or nothing. */
export async function saveOpeningBalances(entries: { id: string; debit: number; credit: number }[]): Promise<FinanceResult> {
  return guard(async () => {
    const cu = await requireFinanceAdmin();
    if (!Array.isArray(entries) || entries.length > 5000) return { ok: false, error: 'Invalid request' };
    const r = await saveOpening(cu, entries);
    if (r.changed) await audit(cu, { category: 'data', action: 'books.opening-balances', summary: `Changed the opening balance of ${r.changed} account${r.changed === 1 ? '' : 's'}`, details: { entries: entries.filter((e) => e.debit || e.credit) } });
    revalidatePath('/setup/finance', 'layout');
    return { ok: true, message: [r.changed ? 'Opening balances saved.' : 'Nothing changed.', ...r.warnings].join(' ') };
  });
}

const isDay = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isColor = (v: unknown) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

export async function saveFinanceSettings(input: FinanceSettings): Promise<FinanceResult> {
  return guard(async () => {
    const cu = await requireFinanceAdmin();
    const t = input.template ?? {};
    const q = input.paymentQr ?? DEFAULT_QR;
    const upiId = str(q.upiId);
    if (upiId && !isUpiId(upiId)) return { ok: false, error: 'The UPI ID should look like name@bank, for example business@okhdfcbank' };
    const logoUrl = str(t.logoUrl);
    if (logoUrl && !/^https:\/\/\S+$/.test(logoUrl)) return { ok: false, error: 'The logo must be an https:// web address' };
    const lock = input.lockDates ?? {};
    if ((lock.all && !isDay(lock.all)) || (lock.others && !isDay(lock.others))) return { ok: false, error: 'Lock dates must be dates' };
    const docs = new Set(QR_DOCUMENTS.map((d) => d.key));
    await patchFinance(cu.org.id, {
      template: {
        accent: isColor(t.accent) ? t.accent : ACCENTS[0],
        font: t.font === 'serif' || t.font === 'mono' ? t.font : 'sans',
        style: t.style === 'modern' || t.style === 'compact' ? t.style : 'classic',
        logoUrl: logoUrl || undefined,
        footer: str(t.footer).slice(0, 500) || undefined,
        signatory: str(t.signatory).slice(0, 80) || undefined,
      },
      paymentQr: {
        enabled: Boolean(q.enabled),
        on: (q.on ?? []).filter((d) => docs.has(d)),
        includeAmount: Boolean(q.includeAmount),
        size: q.size === 'small' || q.size === 'large' ? q.size : 'medium',
        position: q.position === 'header' ? 'header' : 'payment',
        upiId: upiId || undefined,
        payeeName: str(q.payeeName).slice(0, 50) || undefined,
        caption: str(q.caption).slice(0, 80) || undefined,
        note: str(q.note).slice(0, 50) || undefined,
        showApps: Boolean(q.showApps),
        payLink: Boolean(q.payLink),
      },
      lockDates: { all: lock.all || undefined, others: lock.others || undefined },
      creditLimit: input.creditLimit === 'off' || input.creditLimit === 'block' ? input.creditLimit : 'warn',
      taxBasis: input.taxBasis === 'cash' ? 'cash' : 'accrual',
      reminders: { enabled: Boolean(input.reminders?.enabled) },
      autoRates: Boolean(input.autoRates),
      rateFrequency: input.rateFrequency === 'weekly' || input.rateFrequency === 'monthly' ? input.rateFrequency : 'daily',
      numberOnConfirm: input.numberOnConfirm !== false,
      roundTotals: Boolean(input.roundTotals),
      threeWay: {
        enabled: input.threeWay?.enabled !== false,
        tolerancePct: Math.min(50, Math.max(0, Number(input.threeWay?.tolerancePct) || 0)),
        block: Boolean(input.threeWay?.block),
      },
      portal: { enabled: input.portal?.enabled !== false },
    });
    revalidatePath('/setup/finance');
    return { ok: true, message: 'Finance settings saved.' };
  });
}

export async function loadAccountingSetup(): Promise<FinanceResult> {
  return guard(async () => {
    const cu = await requireFinanceAdmin();
    const n = await loadIndiaSetup(cu);
    revalidatePath('/setup/finance');
    return { ok: true, message: n ? `Added ${n} records: chart of accounts, GST taxes, fiscal positions, journals, currencies, payment follow-ups and analytic plans.` : 'Everything in the accounting setup is already there.' };
  });
}

export async function refreshRatesNow(): Promise<FinanceResult> {
  return guard(async () => {
    const cu = await requireFinanceAdmin();
    const n = await refreshRates(cu.org.id, isoDay(), 'daily', true);
    return { ok: true, message: n ? `Updated ${n} currency rate${n === 1 ? '' : 's'}.` : 'No currencies are set to update automatically. Add currencies first (Load accounting setup adds the common ones).' };
  });
}

export async function runFinanceJobsNow(): Promise<FinanceResult> {
  return guard(async () => {
    const cu = await requireFinanceAdmin();
    const actor = (await adminContext(cu.org.id)) ?? cu;
    const r = await runDaily(actor, isoDay(), await siteOrigin(), true);
    const parts = [
      `${r.overdue} invoice${r.overdue === 1 ? '' : 's'} marked overdue`,
      `${r.reminders} reminder${r.reminders === 1 ? '' : 's'} sent`,
      `${r.subscriptionInvoices} subscription invoice${r.subscriptionInvoices === 1 ? '' : 's'}`,
      `${r.depreciation} depreciation line${r.depreciation === 1 ? '' : 's'} posted`,
      `${r.deferrals} deferral${r.deferrals === 1 ? '' : 's'} recognised`,
      `${r.reversals} reversal${r.reversals === 1 ? '' : 's'}`,
      `${r.posted} missing journal entr${r.posted === 1 ? 'y' : 'ies'} posted`,
    ];
    if (r.errors.length) return { ok: false, error: `${parts.join(', ')}. Problems: ${r.errors.join('; ')}` };
    return { ok: true, message: `${parts.join(', ')}.` };
  });
}

/**
 * The customer tells us they paid by UPI or bank transfer from the pay page. It is recorded as a
 * pending online payment for the finance team to confirm against the bank.
 */
export async function reportPayment(token: string, input: { utr: string; amount: number; upiApp?: string }): Promise<FinanceResult> {
  return guard(async () => {
    const opened = await openShareToken(token);
    if (!opened || opened.object !== 'Invoice') return { ok: false, error: 'This payment link is not valid any more' };
    const utr = str(input.utr).toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(utr)) return { ok: false, error: 'Enter the UTR or transaction ID from your UPI app or bank (6 to 30 letters and digits)' };
    const actor = (await adminContext(opened.cu.org.id)) ?? opened.cu;
    const seen = await rawRecords(actor.org.id, 'OnlinePayment', sql`${records.data}->>'utr' = ${utr}`, 1);
    if (seen.length) return { ok: true, message: 'We already have this payment. Thank you!' };
    const inv = await invoiceValues(actor, opened.id);
    if (!inv) return { ok: false, error: 'Invoice not found' };
    if (isForeign(inv.values)) return { ok: false, error: 'This invoice is not in rupees. Please write to us about your payment.' };
    const due = num(inv.values.balanceDue);
    const amount = Math.round(num(input.amount) * 100) / 100;
    if (!(amount > 0) || amount > due + 1) return { ok: false, error: `Enter an amount up to ${due.toFixed(2)}` };
    await saveRecord(actor, 'OnlinePayment', null, {
      invoice: inv.record.id,
      customer: inv.values.customer,
      amount,
      method: 'UPI',
      upiApp: input.upiApp || undefined,
      status: 'Pending',
      utr,
      paidAt: new Date().toISOString(),
    });
    return { ok: true, message: 'Thank you. We have noted your payment and will confirm it once it reaches our bank.' };
  });
}
