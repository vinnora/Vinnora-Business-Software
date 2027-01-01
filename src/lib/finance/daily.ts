/**
 * Finance work done once a day per workspace, the first time anyone opens the Finance app that day
 * (there is no separate scheduler): overdue invoices, payment reminders, invoices from subscriptions,
 * currency rates, depreciation, deferred revenue and expenses, and reversing entries. Runs as the
 * workspace administrator. Server-only.
 */
import { sql } from "drizzle-orm";
import { sendEmail, sendWhatsApp } from "@/lib/automation/senders";
import { listAllRecords, saveRecord } from "@/lib/data/records";
import { records } from "@/lib/db/schema";
import { dateFromToday, formatDateIN, formatINR } from "@/lib/india";
import { sharePath } from "@/lib/crm/share-link";
import { ACCOUNT } from "./chart";
import { serviceProduct } from "./draft-invoice";
import { addMonths } from "./hooks";
import { missingEntries, post, postMissing } from "./posting";
import { financeOf } from "./settings";
import {
  adminContext,
  isId,
  num,
  patchData,
  patchFinance,
  rawRecord,
  rawRecords,
  round2,
  str,
  type CU,
} from "./system";
import { reportError } from '@/lib/ops/report';

export interface DailyReport {
  overdue: number;
  reminders: number;
  subscriptionInvoices: number;
  rates: number;
  depreciation: number;
  deferrals: number;
  reversals: number;
  /** Documents that had missed their journal entry and were posted. */
  posted: number;
  /** Documents still without one. */
  notPosted: number;
  errors: string[];
}

const g = globalThis as unknown as {
  __vinnoraFinanceRuns?: Map<string, string>;
};
const running = (g.__vinnoraFinanceRuns ??= new Map());

/** Runs the day's jobs unless they already ran today. Safe to call on every page view. */
export async function runDailyIfDue(
  orgId: string,
  timeZone: string,
  settingsLastRun: string | undefined,
  origin: string,
) {
  const today = dateFromToday(timeZone);
  if (settingsLastRun === today || running.get(orgId) === today) return null;
  running.set(orgId, today);
  await patchFinance(orgId, { lastDailyRun: today });
  const cu = await adminContext(orgId);
  if (!cu) return null;
  return runDaily(cu, today, origin);
}

/** A readable reason, with field messages when a save was refused. */
const reason = (e: unknown) => {
  const fields = (e as { fieldErrors?: Record<string, string> })?.fieldErrors;
  if (fields && Object.keys(fields).length)
    return Object.values(fields).join(" ");
  return e instanceof Error ? e.message : String(e);
};

const step = async (
  report: DailyReport,
  name: string,
  fn: () => Promise<void>,
) => {
  try {
    await fn();
  } catch (e) {
    report.errors.push(`${name}: ${reason(e)}`);
    reportError('finance daily', e, name);
  }
};

export async function runDaily(
  cu: CU,
  today: string,
  origin = process.env.APP_URL || "",
  /** Started by a person from Settings, not by the calendar. */
  manual = false,
): Promise<DailyReport> {
  const report: DailyReport = {
    overdue: 0,
    reminders: 0,
    subscriptionInvoices: 0,
    rates: 0,
    depreciation: 0,
    deferrals: 0,
    reversals: 0,
    posted: 0,
    notPosted: 0,
    errors: [],
  };
  const fin = financeOf(cu.org.settings);
  await step(report, "Subscriptions", () => subscriptions(cu, today, report));
  await step(report, "Overdue invoices", () =>
    overdue(cu, today, report, fin.reminders.enabled, origin),
  );
  if (fin.autoRates)
    await step(
      report,
      "Currency rates",
      async () => void (report.rates = await refreshRates(cu.org.id, today, fin.rateFrequency)),
    );
  await step(report, "Depreciation", () => depreciation(cu, today, report));
  await step(report, "Deferrals", () => deferrals(cu, today, report));
  await step(report, "Reversing entries", () => reversals(cu, today, report));
  await step(report, "Ledger", () => missing(cu, manual, report));
  return report;
}

/* Subscriptions → invoices ------------------------------------------ */

const PERIOD_MONTHS: Record<string, number> = {
  Monthly: 1,
  Quarterly: 3,
  "Half-Yearly": 6,
  Yearly: 12,
};

async function subscriptions(cu: CU, today: string, report: DailyReport) {
  const subs = await rawRecords(
    cu.org.id,
    "Subscription",
    sql`${records.data}->>'status' = 'Active' and ${records.data}->>'nextInvoiceDate' <= ${today}`,
  );
  for (const s of subs) {
    const v = s.data;
    let next = str(v.nextInvoiceDate);
    const months = PERIOD_MONTHS[str(v.billingPeriod)] ?? 1;
    const customer = await rawRecord(cu.org.id, "Customer", v.customer);
    if (!customer) continue;
    const options = await rawRecords(
      cu.org.id,
      "SubscriptionOption",
      sql`${records.data}->>'subscription' = ${s.id}`,
      200,
    );
    // Subscriptions that renew automatically run on past their end date.
    if (v.autoRenew === true && str(v.endDate)) {
      const { renewSubscription } = await import("@/lib/sales/renewals");
      await renewSubscription(cu, s, today);
    }
    // Catch up at most a year of missed periods.
    for (let i = 0; i < 12 && next && next <= today; i++) {
      if (str(v.endDate) && next > str(v.endDate)) break;
      const creditDays = num(customer.data.creditDays);
      const dueDate = new Date(
        Date.parse(`${next}T00:00:00Z`) + creditDays * 86400000,
      )
        .toISOString()
        .slice(0, 10);
      const { id } = await saveRecord(cu, "Invoice", null, {
        customer: customer.id,
        subscription: s.id,
        invoiceDate: next,
        dueDate,
        status: "Draft",
        currency: isId(customer.data.currency)
          ? customer.data.currency
          : undefined,
      });
      await saveRecord(cu, "InvoiceLine", null, {
        invoice: id,
        product: isId(v.product)
          ? v.product
          : await serviceProduct(cu, "Subscription"),
        description: `${s.name}: ${str(v.billingPeriod).toLowerCase()} subscription from ${formatDateIN(next)}`,
        quantity: num(v.quantity) || 1,
        unitPrice: num(v.unitPrice),
        gstRate: str(v.gstRate) || "18",
      });
      // Add-ons billed with the plan from their start date.
      for (const o of options) {
        if (str(o.data.startDate) && str(o.data.startDate) > next) continue;
        await saveRecord(cu, "InvoiceLine", null, {
          invoice: id,
          product: isId(o.data.product)
            ? o.data.product
            : await serviceProduct(cu, "Subscription"),
          description: `${str(o.data.description) || "Option"} (${s.name})`.slice(0, 250),
          quantity: num(o.data.quantity) || 1,
          unitPrice: num(o.data.unitPrice),
          gstRate: str(v.gstRate) || "18",
        });
      }
      if (v.autoIssue === true)
        await saveRecord(cu, "Invoice", id, { status: "Issued" });
      report.subscriptionInvoices++;
      next = addMonths(next, months);
    }
    await patchData(cu.org.id, s.id, {
      nextInvoiceDate: next,
      ...(str(v.endDate) && next > str(v.endDate) ? { status: "Expired" } : {}),
    });
  }
}

/* Overdue invoices and reminders ------------------------------------- */

const fill = (t: string, m: Record<string, string>) =>
  t.replace(/\{(\w+)\}/g, (all, k) => m[k] ?? all);

async function overdue(
  cu: CU,
  today: string,
  report: DailyReport,
  remind: boolean,
  origin: string,
) {
  const open = await listAllRecords(cu, "Invoice", {
    filters: [
      { field: "status", operator: "notEquals", value: "Draft" },
      { field: "status", operator: "notEquals", value: "Cancelled" },
      { field: "status", operator: "notEquals", value: "Paid" },
      { field: "dueDate", operator: "lessThan", value: today },
    ],
  });
  const levels = remind
    ? (
        await rawRecords(
          cu.org.id,
          "DunningLevel",
          sql`coalesce(${records.data}->>'isActive', 'true') = 'true'`,
        )
      ).sort((a, b) => num(a.data.daysOverdue) - num(b.data.daysOverdue))
    : [];
  for (const inv of open.records) {
    const v = inv.values;
    const balance = num(v.balanceDue);
    if (balance <= 0.5) continue;
    if (v.status !== "Overdue") {
      await patchData(cu.org.id, inv.id, { status: "Overdue" });
      report.overdue++;
    }
    if (!levels.length || v.noReminders === true) continue;
    const days = Math.floor(
      (Date.parse(today) - Date.parse(str(v.dueDate))) / 86400000,
    );
    const current = levels.findIndex((l) => l.id === v.dunningLevel);
    const due = levels.filter((l) => num(l.data.daysOverdue) <= days);
    const level = due[due.length - 1];
    if (!level || levels.indexOf(level) <= current) continue;
    const customer = await rawRecord(cu.org.id, "Customer", v.customer);
    if (!customer || customer.data.noReminders === true) continue;
    const merge = {
      customer: customer.name,
      invoice: str(inv.values.name),
      amount: formatINR(balance),
      dueDate: formatDateIN(v.dueDate),
      days: String(days),
      payLink: `${origin}${sharePath("Invoice", inv.id)}/pay`,
    };
    const text = fill(
      str(level.data.message) ||
        "Invoice {invoice} for {amount} was due on {dueDate}. Pay here: {payLink}",
      merge,
    );
    const channels = str(level.data.channels || "Email");
    let sent = false;
    if (channels.includes("Email") && str(customer.data.email)) {
      const r = await sendEmail({
        fromName: cu.org.legalName || cu.org.name,
        replyTo: cu.user.email,
        to: [str(customer.data.email)],
        subject: `Payment reminder: ${str(inv.values.name)} (${merge.amount})`,
        text,
      });
      sent ||= r.status === "done";
    }
    if (channels.includes("WhatsApp") && str(customer.data.phone)) {
      const r = await sendWhatsApp(str(customer.data.phone), text);
      sent ||= r.status === "done";
    }
    await patchData(cu.org.id, inv.id, {
      dunningLevel: level.id,
      lastReminder: today,
    });
    if (sent) report.reminders++;
  }
}

/* Currency rates ------------------------------------------------------ */

/** Whether a rate fetched on `last` is due for an update today, at the chosen frequency. */
export function rateDue(last: string, today: string, frequency: "daily" | "weekly" | "monthly" = "daily") {
  if (!last) return true;
  if (frequency === "monthly") return last.slice(0, 7) !== today.slice(0, 7);
  if (frequency === "weekly") return Date.parse(`${today}T00:00:00Z`) - Date.parse(`${last}T00:00:00Z`) >= 7 * 86400000;
  return last !== today;
}

/**
 * Rupees per unit for every currency set to update automatically, daily, weekly or monthly (Settings →
 * Finance). `force` updates them all now. Returns how many were updated.
 */
export async function refreshRates(
  orgId: string,
  today: string,
  frequency: "daily" | "weekly" | "monthly" = "daily",
  force = false,
): Promise<number> {
  const list = (
    await rawRecords(
      orgId,
      "Currency",
      sql`coalesce(${records.data}->>'autoUpdate', 'true') = 'true'`,
    )
  ).filter((c) => force || rateDue(str(c.data.rateDate), today, frequency));
  const codes = list
    .map((c) => str(c.data.code).toUpperCase())
    .filter((c) => /^[A-Z]{3}$/.test(c) && c !== "INR");
  if (!codes.length) return 0;
  const res = await fetch("https://open.er-api.com/v6/latest/INR", {
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Rate service answered ${res.status}`);
  const body = (await res.json()) as {
    result?: string;
    rates?: Record<string, number>;
  };
  if (body.result !== "success" || !body.rates)
    throw new Error("Rate service gave no rates");
  let n = 0;
  for (const c of list) {
    const perInr = body.rates[str(c.data.code).toUpperCase()];
    if (!perInr || perInr <= 0) continue;
    await patchData(orgId, c.id, {
      rateToInr: Math.round((1 / perInr) * 1e6) / 1e6,
      rateDate: today,
    });
    n++;
  }
  return n;
}

/* Documents that missed their entry --------------------------------------- */

async function missing(cu: CU, manual: boolean, report: DailyReport) {
  // Opening balances may already include old documents: posting those is a person's decision.
  const opening = await rawRecords(
    cu.org.id,
    "LedgerAccount",
    sql`coalesce(${records.data}->>'openingBalance', '0') not in ('0', '')`,
    1,
  );
  if (opening.length && !manual) {
    report.notPosted = (await missingEntries(cu)).length;
    return;
  }
  const r = await postMissing(cu);
  report.posted = r.posted;
  report.notPosted = r.failed.length;
  report.errors.push(...r.failed.slice(0, 5).map((m) => `Not posted: ${m}`));
}

/* Depreciation --------------------------------------------------------- */

async function depreciation(cu: CU, today: string, report: DailyReport) {
  const lines = await rawRecords(
    cu.org.id,
    "DepreciationLine",
    sql`coalesce(${records.data}->>'isPosted', 'false') <> 'true' and ${records.data}->>'depreciationDate' <= ${today}`,
  );
  const assets = new Map<string, Awaited<ReturnType<typeof rawRecord>>>();
  for (const l of lines.sort((a, b) =>
    str(a.data.depreciationDate).localeCompare(str(b.data.depreciationDate)),
  )) {
    const aid = str(l.data.asset);
    if (!assets.has(aid))
      assets.set(aid, await rawRecord(cu.org.id, "Asset", aid));
    const asset = assets.get(aid);
    if (!asset || asset.data.status !== "Running") continue;
    let entry: string | null;
    try {
      entry = await post(cu, {
        source: `DepreciationLine:${l.id}`,
        entryDate: str(l.data.depreciationDate),
        journal: "General",
        reference: l.name,
        narration: `Depreciation on ${asset.name}`,
        lines: [
          { account: ACCOUNT.depreciation, debit: num(l.data.amount) },
          { account: ACCOUNT.accumulatedDep, credit: num(l.data.amount) },
        ],
      });
    } catch (e) {
      // e.g. a closed period: leave this line for later and go on with the others.
      const msg = `${l.name} (${asset.name}): ${reason(e)}`;
      if (report.errors.length < 10) report.errors.push(`Depreciation ${msg}`);
      continue;
    }
    await patchData(cu.org.id, l.id, {
      isPosted: true,
      ...(entry ? { journalEntry: entry } : {}),
    });
    report.depreciation++;
    if (num(l.data.remaining) <= num(asset.data.salvageValue) + 0.5)
      await patchData(cu.org.id, asset.id, { status: "Fully Depreciated" });
  }
}

/* Deferred revenue and expenses ---------------------------------------- */

const monthsBetween = (from: string, to: string) => {
  const [y1, m1] = from.split("-").map(Number);
  const [y2, m2] = to.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
};

async function deferrals(cu: CU, today: string, report: DailyReport) {
  const list = await rawRecords(
    cu.org.id,
    "DeferralSchedule",
    sql`${records.data}->>'status' = 'Running'`,
  );
  for (const d of list) {
    const months = Math.max(1, Math.round(num(d.data.months)));
    const done = Math.round(num(d.data.monthsRecognised));
    const due = Math.min(
      months,
      Math.max(0, monthsBetween(str(d.data.startDate), today)),
    );
    if (due <= done) continue;
    const total = num(d.data.totalAmount);
    const amount = round2((total * due) / months - (total * done) / months);
    const revenue = d.data.deferralType === "Deferred Revenue";
    const deferral = isId(d.data.deferralAccount)
      ? await rawRecord(cu.org.id, "LedgerAccount", d.data.deferralAccount)
      : null;
    const target = isId(d.data.recognitionAccount)
      ? await rawRecord(cu.org.id, "LedgerAccount", d.data.recognitionAccount)
      : null;
    const defCode =
      str(deferral?.data.code) ||
      (revenue ? ACCOUNT.deferredRevenue : ACCOUNT.prepaid);
    const tgtCode =
      str(target?.data.code) || (revenue ? ACCOUNT.sales : ACCOUNT.expenses);
    await post(cu, {
      source: `DeferralSchedule:${d.id}:${due}`,
      entryDate: today,
      journal: "General",
      reference: d.name,
      narration: `${revenue ? "Revenue" : "Expense"} recognised for months ${done + 1}–${due} of ${months} (${d.name})`,
      lines: revenue
        ? [
            { account: defCode, debit: amount },
            { account: tgtCode, credit: amount },
          ]
        : [
            { account: tgtCode, debit: amount },
            { account: defCode, credit: amount },
          ],
      extra: { deferral: d.id },
    });
    await patchData(cu.org.id, d.id, {
      monthsRecognised: due,
      ...(due >= months ? { status: "Done" } : {}),
    });
    report.deferrals++;
  }
}

/* Reversing (cut-off) entries ------------------------------------------- */

async function reversals(cu: CU, today: string, report: DailyReport) {
  const list = await rawRecords(
    cu.org.id,
    "JournalEntry",
    sql`${records.data}->>'status' = 'Posted' and ${records.data}->>'autoReverse' = 'true' and ${records.data}->>'reverseOn' <= ${today}`,
  );
  for (const e of list) {
    const lines = await rawRecords(
      cu.org.id,
      "JournalLine",
      sql`${records.data}->>'journalEntry' = ${e.id}`,
    );
    const codes = new Map<string, string>();
    for (const l of lines) {
      const acc = await rawRecord(cu.org.id, "LedgerAccount", l.data.account);
      if (acc) codes.set(l.id, str(acc.data.code));
    }
    if (!lines.length || lines.some((l) => !codes.get(l.id))) continue;
    await post(cu, {
      source: `Reversal:${e.id}`,
      entryDate: str(e.data.reverseOn),
      journal: (str(e.data.journal) || "General") as "General",
      reference: e.name,
      narration: `Reversal of ${e.name}${str(e.data.narration) ? `: ${str(e.data.narration)}` : ""}`,
      lines: lines.map((l) => ({
        account: codes.get(l.id)!,
        debit: num(l.data.credit),
        credit: num(l.data.debit),
        customer: l.data.customer,
        vendor: l.data.vendor,
      })),
      extra: { reversalOf: e.id },
    });
    await patchData(cu.org.id, e.id, { autoReverse: false });
    report.reversals++;
  }
}
