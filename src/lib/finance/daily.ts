/**
 * Finance work done once a day per workspace (src/lib/ops/daily.ts): overdue invoices, payment reminders, invoices from subscriptions,
 * currency rates, depreciation, deferred revenue and expenses, and reversing entries. Runs as the
 * workspace administrator. Server-only.
 */
import { and, eq, sql } from "drizzle-orm";
import { queueMessage, sendOrQueue } from "@/lib/automation/outbox";
import { normalizeMobile } from "@/lib/automation/senders";
import { listAllRecords, RecordError, saveRecord } from "@/lib/data/records";
import { getDb } from "@/lib/db";
import { records, users } from "@/lib/db/schema";
import { formatDateIN, formatINR } from "@/lib/india";
import { sharePath } from "@/lib/crm/share-link";
import { ACCOUNT } from "./chart";
import { serviceProduct } from "./draft-invoice";
import { nextCycle } from "./hooks";
import { missingEntries, post, postMissing } from "./posting";
import { financeOf } from "./settings";
import {
  isId,
  num,
  patchData,
  rawRecord,
  rawRecords,
  round2,
  str,
  type CU,
} from "./system";
import { tasks, withRecord, type Tasks } from '@/lib/ops/tasks';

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
  /** What has to be tried again, if anything. */
  unfinished?: string;
}

/** A readable reason, with field messages when a save was refused. */
const reason = (e: unknown) => {
  const fields = (e as { fieldErrors?: Record<string, string> })?.fieldErrors;
  if (fields && Object.keys(fields).length)
    return Object.values(fields).join(" ");
  return e instanceof Error ? e.message : String(e);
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
  const work = tasks('finance daily', cu.org.id, (name, e) => report.errors.push(`${name}: ${reason(e)}`));
  await work.step("Subscriptions", () => subscriptions(work, cu, today, report));
  await work.step("Overdue invoices", () =>
    overdue(work, cu, today, report, fin.reminders.enabled, origin),
  );
  if (fin.autoRates)
    await work.step(
      "Currency rates",
      async () => void (report.rates = await refreshRates(cu.org.id, today, fin.rateFrequency)),
    );
  await work.step("Depreciation", () => depreciation(cu, today, report));
  await work.step("Deferrals", () => deferrals(work, cu, today, report));
  await work.step("Reversing entries", () => reversals(work, cu, today, report));
  await work.step("Ledger", () => missing(cu, manual, report));
  try {
    work.end();
  } catch (e) {
    report.unfinished = (e as Error).message;
  }
  return report;
}

/* Subscriptions → invoices ------------------------------------------ */

const PERIOD_MONTHS: Record<string, number> = {
  Monthly: 1,
  Quarterly: 3,
  "Half-Yearly": 6,
  Yearly: 12,
};

async function subscriptions(work: Tasks, cu: CU, today: string, report: DailyReport) {
  const subs = await rawRecords(
    cu.org.id,
    "Subscription",
    sql`${records.data}->>'status' = 'Active' and ${records.data}->>'nextInvoiceDate' <= ${today}`,
  );
  // An invoice and the date of the next one are saved together: never billed twice, never skipped.
  await work.each("Subscriptions", subs, async (s) => {
    const v = s.data;
    let next = str(v.nextInvoiceDate);
    if (v.status !== "Active" || !next || next > today) return;
    let made = 0;
    const months = PERIOD_MONTHS[str(v.billingPeriod)] ?? 1;
    const customer = await rawRecord(cu.org.id, "Customer", v.customer);
    if (!customer) return;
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
      if (v.autoIssue === true) {
        try {
          await saveRecord(cu, "Invoice", id, { status: "Issued" });
        } catch (e) {
          // Refused, e.g. over the credit limit: the period is billed as a draft, for a person to issue.
          if (!(e instanceof RecordError) || e.status >= 500) throw e;
          report.errors.push(`${s.name}: the invoice was left as a draft. ${reason(e)}`);
          await draftLeft(cu, s, id, reason(e));
        }
      }
      made++;
      next = nextCycle(str(v.startDate), next, months);
    }
    await patchData(cu.org.id, s.id, {
      nextInvoiceDate: next,
      ...(str(v.endDate) && next > str(v.endDate) ? { status: "Expired" } : {}),
    });
    report.subscriptionInvoices += made;
  });
}

/** Tells the subscription's owner that its invoice waits for them. */
async function draftLeft(cu: CU, s: { name: string; ownerId: string | null }, invoice: string, why: string) {
  const db = await getDb();
  const [owner] = s.ownerId
    ? await db.select({ email: users.email }).from(users).where(and(eq(users.id, s.ownerId), eq(users.orgId, cu.org.id), eq(users.isActive, true)))
    : [];
  const origin = process.env.APP_URL?.replace(/\/+$/, "");
  await queueMessage(cu.org.id, {
    kind: "email",
    payload: {
      fromName: cu.org.name,
      to: [owner?.email ?? cu.user.email],
      subject: `Invoice for ${s.name} needs you`,
      text: `The invoice for subscription ${s.name} was made, but could not be issued, so it is a draft.\n\n${why}${origin ? `\n\nOpen it: ${origin}/app/finance/Invoice/${invoice}` : ""}`,
    },
  });
}

/* Overdue invoices and reminders ------------------------------------- */

const fill = (t: string, m: Record<string, string>) =>
  t.replace(/\{(\w+)\}/g, (all, k) => m[k] ?? all);

async function overdue(
  work: Tasks,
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
  const one = async (inv: (typeof open.records)[number]) => {
    const v = inv.values;
    const balance = num(v.balanceDue);
    if (balance <= 0.5) return;
    if (v.status !== "Overdue") {
      await patchData(cu.org.id, inv.id, { status: "Overdue" });
      report.overdue++;
    }
    if (!levels.length || v.noReminders === true) return;
    const days = Math.floor(
      (Date.parse(today) - Date.parse(str(v.dueDate))) / 86400000,
    );
    const current = levels.findIndex((l) => l.id === v.dunningLevel);
    const due = levels.filter((l) => num(l.data.daysOverdue) <= days);
    const level = due[due.length - 1];
    if (!level || levels.indexOf(level) <= current) return;
    const customer = await rawRecord(cu.org.id, "Customer", v.customer);
    if (!customer || customer.data.noReminders === true) return;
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
    // Noted and queued together: a server that stops here neither loses the reminder nor sends it twice.
    await withRecord(cu.org.id, inv.id, async (now) => {
      if (str(now.data.dunningLevel) !== str(v.dunningLevel) || ['Paid', 'Cancelled'].includes(str(now.data.status))) return;
      let sent = false;
      if (channels.includes("Email") && str(customer.data.email)) {
        const r = await sendOrQueue(cu.org.id, {
          kind: "email",
          payload: {
            fromName: cu.org.legalName || cu.org.name,
            replyTo: cu.user.email,
            to: [str(customer.data.email)],
            subject: `Payment reminder: ${str(inv.values.name)} (${merge.amount})`,
            text,
          },
        });
        sent ||= r.status === "done";
      }
      const mobile = normalizeMobile(str(customer.data.phone) || str(customer.data.mobile));
      if (channels.includes("WhatsApp") && mobile) {
        const r = await sendOrQueue(cu.org.id, { kind: "whatsapp", payload: { to: mobile, text } });
        sent ||= r.status === "done";
      }
      // With no way to reach them yet, the reminder stays due.
      if (!sent) return;
      await patchData(cu.org.id, inv.id, { dunningLevel: level.id, lastReminder: today });
      report.reminders++;
    });
  };
  for (const inv of open.records) await work.step("Overdue invoices", () => one(inv));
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

async function deferrals(work: Tasks, cu: CU, today: string, report: DailyReport) {
  const list = await rawRecords(
    cu.org.id,
    "DeferralSchedule",
    sql`${records.data}->>'status' = 'Running'`,
  );
  await work.each("Deferrals", list, async (d) => {
    if (d.data.status !== "Running") return;
    const months = Math.max(1, Math.round(num(d.data.months)));
    const done = Math.round(num(d.data.monthsRecognised));
    const due = Math.min(
      months,
      Math.max(0, monthsBetween(str(d.data.startDate), today)),
    );
    if (due <= done) return;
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
  });
}

/* Reversing (cut-off) entries ------------------------------------------- */

async function reversals(work: Tasks, cu: CU, today: string, report: DailyReport) {
  const list = await rawRecords(
    cu.org.id,
    "JournalEntry",
    sql`${records.data}->>'status' = 'Posted' and ${records.data}->>'autoReverse' = 'true' and ${records.data}->>'reverseOn' <= ${today}`,
  );
  await work.each("Reversing entries", list, async (e) => {
    if (str(e.data.autoReverse) !== "true") return;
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
    if (!lines.length || lines.some((l) => !codes.get(l.id))) return;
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
  });
}
