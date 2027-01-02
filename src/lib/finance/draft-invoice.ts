/**
 * "Create Draft Invoice" for automations: a draft invoice from a sales order (its lines), a delivery
 * (the delivered product and quantity at the order's price), a timesheet, or a project's billable
 * timesheets, or expenses to re-bill to the customer (one expense, or those in an expense claim). Each
 * source is invoiced once. Server-only.
 */
import { sql } from 'drizzle-orm';
import { listAllRecords, saveRecord } from '@/lib/data/records';
import { records } from '@/lib/db/schema';
import { formatDateIN, istDay } from '@/lib/india';
import { isId, num, patchData, rawRecord, rawRecords, str, type CU } from './system';


type Line = { product?: unknown; description?: string; quantity: number; unit?: unknown; unitPrice: number; discount?: unknown; gstRate?: unknown; hsnCode?: unknown };
export type DraftResult = { ok: true; id: string; name: string; lines: number } | { ok: false; reason: string };

const COPY = ['billingStreet', 'billingLocality', 'billingCity', 'billingState', 'billingPincode', 'shippingStreet', 'shippingLocality', 'shippingCity', 'shippingState', 'shippingPincode', 'placeOfSupply', 'customerGstin', 'paymentTerms'];

async function create(cu: CU, header: Record<string, unknown>, lines: Line[]): Promise<DraftResult> {
  if (!lines.length) return { ok: false, reason: 'Nothing to invoice' };
  const customer = await rawRecord(cu.org.id, 'Customer', header.customer);
  if (!customer) return { ok: false, reason: 'No customer to invoice' };
  const today = istDay();
  const days = num(customer.data.creditDays);
  const { id } = await saveRecord(cu, 'Invoice', null, {
    invoiceDate: today,
    dueDate: istDay(new Date(Date.now() + days * 86400000)),
    status: 'Draft',
    ...header,
  });
  for (const l of lines) {
    await saveRecord(cu, 'InvoiceLine', null, { invoice: id, ...Object.fromEntries(Object.entries(l).filter(([, v]) => v !== undefined && v !== null && v !== '')) });
  }
  const inv = await rawRecord(cu.org.id, 'Invoice', id);
  return { ok: true, id, name: inv?.name ?? 'Invoice', lines: lines.length };
}

/**
 * The product invoice lines use when there is none (hours, subscriptions): found by name, else created.
 * The lines take its GST rate and SAC, so changing them on the product changes what is charged.
 */
export async function serviceProduct(cu: CU, name = 'Professional Services'): Promise<string> {
  const found = await rawRecords(cu.org.id, 'Product', sql`lower(${records.name}) = ${name.toLowerCase()}`, 1);
  if (found[0]) return found[0].id;
  const { id } = await saveRecord(cu, 'Product', null, { name, productType: 'Service', category: 'Service', unit: name === 'Subscription' ? 'Month' : 'Hour', gstRate: '18', description: 'Used for invoices of hours worked and subscriptions without a product.' }, { quiet: true, skipDuplicateCheck: true });
  return id;
}

/** The invoices of an order that are not cancelled, and how much of each product they bill. */
async function billedOn(orgId: string, orderId: string) {
  const prior = await rawRecords(orgId, 'Invoice', sql`${records.data}->>'salesOrder' = ${orderId} and coalesce(${records.data}->>'status', '') <> 'Cancelled' and coalesce(${records.data}->>'invoiceType', '') <> 'Proforma'`, 500);
  const billed = new Map<string, number>();
  for (const inv of prior) {
    for (const l of await rawRecords(orgId, 'InvoiceLine', sql`${records.data}->>'invoice' = ${inv.id}`, 1000)) {
      if (isId(l.data.product)) billed.set(l.data.product, (billed.get(l.data.product) ?? 0) + num(l.data.quantity));
    }
  }
  return { prior, billed };
}

export async function draftInvoiceFrom(cu: CU, object: string, id: string, v: Record<string, unknown>): Promise<DraftResult> {
  const orgId = cu.org.id;
  switch (object) {
    case 'SalesOrder': {
      // What earlier invoices of this order (not cancelled) already billed, by product.
      const { prior, billed } = await billedOn(orgId, id);
      // Ordered: everything ordered. Delivered: what has been dispatched so far. Time & Materials:
      // goods as dispatched and services through the hours of projects for this order.
      const policy = str(v.invoicePolicy) || 'Ordered Quantity';
      const delivered = policy !== 'Ordered Quantity';
      const tm = policy === 'Time & Materials';
      const rows = (await listAllRecords(cu, 'SalesOrderLine', { parentField: 'salesOrder', parentId: id, sortField: 'name', sortDir: 'asc' }, 500)).records;
      const lines: Line[] = [];
      for (const r of rows) {
        if (tm && isId(r.values.product) && (await rawRecord(orgId, 'Product', r.values.product))?.data.productType === 'Service') continue;
        const upTo = delivered ? num(r.values.dispatchedQty) : num(r.values.quantity);
        const product = isId(r.values.product) ? r.values.product : '';
        const done = Math.min(billed.get(product) ?? 0, upTo);
        if (product) billed.set(product, (billed.get(product) ?? 0) - done);
        const quantity = Math.round((upTo - done) * 1000) / 1000;
        if (quantity <= 0) continue;
        lines.push({
          product: r.values.product,
          description: str(r.values.description) || undefined,
          quantity,
          unit: r.values.unit,
          unitPrice: num(r.values.unitPrice),
          discount: r.values.discount,
          gstRate: r.values.gstRate,
          hsnCode: r.values.hsnCode,
        });
      }
      let sheets: { id: string }[] = [];
      if (tm) {
        const projects = await rawRecords(orgId, 'Project', sql`${records.data}->>'salesOrder' = ${id}`, 100);
        for (const p of projects) {
          const open = (await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'project' = ${p.id} and ${records.data}->>'status' in ('Submitted', 'Approved')`, 2000)).filter(
            (t) => t.data.billable !== false && !isId(t.data.invoice) && num(t.data.hours) > 0,
          );
          if (!open.length) continue;
          const product = await serviceProduct(cu);
          for (const t of open) {
            lines.push({
              product,
              description: `${p.name} · ${formatDateIN(t.data.workDate)}: ${str(t.data.description) || 'Work done'}`.slice(0, 250),
              quantity: num(t.data.hours),
              unit: 'Hour',
              unitPrice: num(t.data.hourlyRate) || num(p.data.hourlyRate),
            });
          }
          sheets = [...sheets, ...open];
        }
      }
      if (!lines.length) {
        if (prior.length) return { ok: false, reason: `Everything ${delivered ? 'dispatched' : 'ordered'} so far is already invoiced (${prior.map((p) => p.name).join(', ')})` };
        return { ok: false, reason: delivered ? `Nothing has been dispatched yet${tm ? ' and no hours are waiting' : ''}: this order is invoiced on ${tm ? 'time and materials' : 'delivered quantities'}` : 'Nothing to invoice' };
      }
      // Freight goes on the first invoice only.
      const header: Record<string, unknown> = { customer: v.customer, salesOrder: id, quotation: v.quotation, shippingCharges: prior.length ? undefined : num(v.shippingCharges) || undefined, freightTaxed: v.freightTaxed === true, showDiscount: v.showDiscount };
      for (const k of COPY) if (v[k] !== undefined && v[k] !== null && v[k] !== '') header[k] = v[k];
      const r = await create(cu, header, lines);
      if (r.ok) for (const t of sheets) await patchData(orgId, t.id, { invoice: r.id, status: 'Invoiced' });
      return r;
    }
    case 'StockMove': {
      if (v.moveType !== 'Delivery') return { ok: false, reason: 'Only deliveries are invoiced' };
      if (isId(v.invoice)) return { ok: false, reason: 'This delivery is already invoiced' };
      const so = await rawRecord(orgId, 'SalesOrder', v.salesOrder);
      if (!so) return { ok: false, reason: 'The delivery has no sales order' };
      const soLines = await rawRecords(orgId, 'SalesOrderLine', sql`${records.data}->>'salesOrder' = ${so.id}`);
      const match = soLines.find((l) => l.data.product === v.product);
      const product = await rawRecord(orgId, 'Product', v.product);
      // Goods already billed with the order, before they were sent, are not billed again when they go.
      const { prior, billed } = await billedOn(orgId, so.id);
      const sent = await rawRecords(orgId, 'StockMove', sql`${records.data}->>'salesOrder' = ${so.id} and ${records.data}->>'product' = ${str(v.product)} and ${records.data}->>'moveType' = 'Delivery' and ${records.data}->>'status' = 'Done' and ${records.id} <> ${id}`);
      const here = Math.abs(num(v.quantity));
      const unbilled = sent.reduce((s, m) => s + Math.abs(num(m.data.quantity)), here) - (billed.get(str(v.product)) ?? 0);
      const quantity = Math.round(Math.min(here, unbilled) * 1000) / 1000;
      if (quantity <= 0) return { ok: false, reason: `These goods are already invoiced (${prior.map((p) => p.name).join(', ')})` };
      const header: Record<string, unknown> = { customer: so.data.customer, salesOrder: so.id, eWayBillNo: v.eWayBill || undefined };
      for (const k of COPY) if (so.data[k] !== undefined && so.data[k] !== '') header[k] = so.data[k];
      const r = await create(cu, header, [
        {
          product: v.product,
          description: `Delivered ${formatDateIN(v.moveDate)}${str(v.batchNo) ? `, batch ${str(v.batchNo)}` : ''}`,
          quantity,
          unit: v.unit || product?.data.unit,
          unitPrice: num(match?.data.unitPrice ?? product?.data.listPrice),
          discount: match?.data.discount,
          gstRate: match?.data.gstRate ?? product?.data.gstRate,
          hsnCode: match?.data.hsnCode ?? product?.data.hsnCode,
        },
      ]);
      if (r.ok) await patchData(orgId, id, { invoice: r.id });
      return r;
    }
    case 'Timesheet':
    case 'Project': {
      const project = object === 'Project' ? { id, data: v } : await rawRecord(orgId, 'Project', v.project);
      if (!project || !isId(project.data.customer)) return { ok: false, reason: 'The project has no customer' };
      const sheets =
        object === 'Timesheet'
          ? [{ id, name: str(v.name), data: v }]
          : await rawRecords(orgId, 'Timesheet', sql`${records.data}->>'project' = ${id} and ${records.data}->>'status' in ('Submitted', 'Approved')`);
      const open = sheets.filter((t) => t.data.billable !== false && !isId(t.data.invoice) && t.data.status !== 'Invoiced' && num(t.data.hours) > 0);
      if (!open.length) return { ok: false, reason: 'No billable hours left to invoice' };
      const rate = (t: { data: Record<string, unknown> }) => num(t.data.hourlyRate) || num(project.data.hourlyRate);
      const product = await serviceProduct(cu);
      const lines: Line[] = open.map((t) => ({
        product,
        description: `${formatDateIN(t.data.workDate)}: ${str(t.data.description) || 'Work done'}`,
        quantity: num(t.data.hours),
        unit: 'Hour',
        unitPrice: rate(t),
      }));
      const r = await create(cu, { customer: project.data.customer, salesOrder: isId(project.data.salesOrder) ? project.data.salesOrder : undefined }, lines);
      if (r.ok) for (const t of open) await patchData(orgId, t.id, { invoice: r.id, status: 'Invoiced' });
      return r;
    }
    case 'Expense':
    case 'ExpenseClaim': {
      const list =
        object === 'Expense'
          ? [{ id, name: str(v.name), data: v }]
          : await rawRecords(orgId, 'Expense', sql`${records.data}->>'claim' = ${id}`);
      const open = list.filter((e) => e.data.rebillToCustomer === true && isId(e.data.customer) && !isId(e.data.invoice) && num(e.data.amount) > 0);
      if (!open.length) return { ok: false, reason: 'No expenses marked to re-bill to a customer are left to invoice' };
      const product = await serviceProduct(cu, 'Reimbursable Expenses');
      // One invoice per customer.
      const byCustomer = new Map<string, typeof open>();
      for (const e of open) byCustomer.set(e.data.customer as string, [...(byCustomer.get(e.data.customer as string) ?? []), e]);
      let first: DraftResult | null = null;
      let made = 0;
      let lineCount = 0;
      for (const [customer, items] of byCustomer) {
        const c = await rawRecord(orgId, 'Customer', customer);
        const header: Record<string, unknown> = { customer };
        for (const k of COPY) if (c?.data[k] !== undefined && c?.data[k] !== null && c?.data[k] !== '') header[k] = c.data[k];
        const r = await create(
          cu,
          header,
          items.map((e) => {
            const gst = str(e.data.vendorGstin) ? Math.min(num(e.data.gstAmount), num(e.data.amount)) : 0;
            return {
              product,
              description: `${formatDateIN(e.data.expenseDate)} · ${str(e.data.category) || 'Expense'}${str(e.data.merchant) ? ` at ${str(e.data.merchant)}` : ''}${str(e.data.description) ? `: ${str(e.data.description)}` : ''} (${e.name})`.slice(0, 250),
              quantity: 1,
              unit: 'Nos',
              unitPrice: Math.round((num(e.data.amount) - gst) * 100) / 100,
            };
          }),
        );
        if (!r.ok) continue;
        first ??= r;
        made++;
        lineCount += r.lines;
        for (const e of items) await patchData(orgId, e.id, { invoice: r.id });
      }
      if (!first || !first.ok) return { ok: false, reason: 'The draft invoice could not be made' };
      return made > 1 ? { ...first, name: `${first.name} and ${made - 1} more`, lines: lineCount } : first;
    }
  }
  return { ok: false, reason: `Invoices can't be made from ${object}` };
}
