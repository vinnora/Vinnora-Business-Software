/**
 * Returns started by customers on their portal: what an order has that can still come back, and
 * the return request itself (with a to-do for whoever owns the order). Server-only.
 */
import { isId, isoDay, num, rawRecord, rawRecords, round2, str, type CU } from '@/lib/finance/system';
import { unitInfo } from '@/lib/sales/fulfil';
import { DEFAULT_RETURN_INSTRUCTIONS } from '@/components/inventory/return-label';
import { clean, eqData, isStocked, round3 } from './stock';

export const RETURN_REASONS = ['Damaged', 'Defective', 'Wrong Item', 'Not as Described', 'No Longer Needed', 'Excess Quantity', 'Other'];
export const RETURNABLE_STATUSES = ['Partially Dispatched', 'Dispatched', 'Delivered'];

/** Lines of an order that can still be returned: dispatched less what is already on open or done returns, in the line's unit. */
export async function returnableLines(orgId: string, orderId: string) {
  const returns = (await rawRecords(orgId, 'ReturnOrder', eqData('salesOrder', orderId), 200)).filter((r) => !['Rejected', 'Cancelled'].includes(str(r.data.status)));
  const back = new Map<string, number>();
  for (const r of returns) for (const l of await rawRecords(orgId, 'ReturnLine', eqData('returnOrder', r.id), 500)) back.set(str(l.data.product), (back.get(str(l.data.product)) ?? 0) + num(l.data.quantity));
  const out: { id: string; name: string; product: string; unit: string; left: number; per: number; price: number }[] = [];
  for (const l of (await rawRecords(orgId, 'SalesOrderLine', eqData('salesOrder', orderId), 500)).sort((a, b) => a.name.localeCompare(b.name))) {
    const product = await rawRecord(orgId, 'Product', l.data.product);
    if (!product || !isStocked(product)) continue;
    const { per } = await unitInfo(orgId, product, l.data.unit);
    const taken = Math.min(back.get(product.id) ?? 0, num(l.data.dispatchedQty) * per);
    back.set(product.id, (back.get(product.id) ?? 0) - taken);
    const left = round3(num(l.data.dispatchedQty) - taken / per);
    if (left <= 0) continue;
    out.push({ id: l.id, name: product.name, product: product.id, unit: str(l.data.unit) || str(product.data.unit), left, per, price: round2(num(l.data.unitPrice) * (1 - num(l.data.discount) / 100)) });
  }
  return out;
}

/** A customer's return request from the portal. Returns the new return's id. */
export async function portalReturn(cu: CU, customerId: string, orderId: string, input: { quantities: Record<string, number>; reason: string; notes: string }): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const orgId = cu.org.id;
  const order = await rawRecord(orgId, 'SalesOrder', orderId);
  if (!order || order.data.customer !== customerId) return { ok: false, error: 'Order not found' };
  if (!RETURNABLE_STATUSES.includes(str(order.data.status))) return { ok: false, error: 'Nothing on this order has been shipped yet' };
  const lines = await returnableLines(orgId, orderId);
  const picked = lines.map((l) => ({ l, q: num(input.quantities[l.id]) })).filter((x) => x.q > 0);
  if (!picked.length) return { ok: false, error: 'Enter how many of each item you are returning' };
  for (const { l, q } of picked) if (q > l.left + 1e-9) return { ok: false, error: `You can return up to ${l.left} ${l.unit} of ${l.name}` };
  const reason = RETURN_REASONS.includes(input.reason) ? input.reason : 'Other';
  const { saveRecord } = await import('@/lib/data/records');
  const [invoice] = (await rawRecords(orgId, 'Invoice', eqData('salesOrder', orderId), 20)).filter((i) => i.data.status !== 'Cancelled' && i.data.status !== 'Draft');
  const { id } = await saveRecord(
    cu,
    'ReturnOrder',
    null,
    clean({
      returnType: 'Customer Return',
      customer: customerId,
      salesOrder: orderId,
      invoice: invoice?.id,
      warehouse: isId(order.data.warehouse) ? order.data.warehouse : undefined,
      reason,
      route: reason === 'Damaged' || reason === 'Defective' || reason === 'Not as Described' ? 'Assess (Quality Check)' : 'Restock',
      status: 'Requested',
      source: 'Customer Portal',
      requestDate: isoDay(),
      instructions: DEFAULT_RETURN_INSTRUCTIONS,
      notes: str(input.notes).slice(0, 2000) || undefined,
      ownerId: order.ownerId ?? undefined,
    }),
    { quiet: true, skipDuplicateCheck: true },
  );
  for (const { l, q } of picked) await saveRecord(cu, 'ReturnLine', null, clean({ returnOrder: id, product: l.product, quantity: round3(q * l.per), unitValue: l.per ? round2(l.price / l.per) : undefined, condition: reason === 'Damaged' ? 'Damaged' : reason === 'Defective' ? 'Defective' : 'Unknown' }), { quiet: true, skipDuplicateCheck: true });
  const ret = await rawRecord(orgId, 'ReturnOrder', id);
  await saveRecord(
    cu,
    'FollowUp',
    null,
    { name: `Approve return ${ret?.name ?? ''} from the portal (${order.name}: ${reason})`.slice(0, 255), type: 'To-do', status: 'Open', priority: 'High', dueDate: isoDay(), relatedObject: 'ReturnOrder', relatedId: id, ownerId: order.ownerId ?? undefined },
    { quiet: true, skipDuplicateCheck: true },
  );
  return { ok: true, id };
}
