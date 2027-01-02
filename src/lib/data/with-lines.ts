/**
 * A document saved together with its lines, for the API: all of it, or nothing. It is made as a draft,
 * gets its lines, and only then takes the status asked for, so it is never in the books half made.
 * Server-only.
 */
import type { CurrentUser } from '@/lib/auth/current';
import { allOrNothing, RecordError, saveRecord, type SaveOptions } from './records';

const LINE: Record<string, { object: string; parent: string }> = {
  Quotation: { object: 'QuotationLine', parent: 'quotation' },
  SalesOrder: { object: 'SalesOrderLine', parent: 'salesOrder' },
  Invoice: { object: 'InvoiceLine', parent: 'invoice' },
  PurchaseOrder: { object: 'PurchaseOrderLine', parent: 'purchaseOrder' },
  JournalEntry: { object: 'JournalLine', parent: 'journalEntry' },
};
export const MAX_LINES = 500;

export async function saveWithLines(cu: NonNullable<CurrentUser>, object: string, body: Record<string, unknown>, opts: SaveOptions): Promise<string> {
  const { lines, ...values } = body;
  if (!Array.isArray(lines)) return (await saveRecord(cu, object, null, body, opts)).id;
  const line = LINE[object];
  if (!line) throw new RecordError(`Lines can be sent with ${Object.keys(LINE).join(', ')}`);
  if (lines.length > MAX_LINES) throw new RecordError(`Send up to ${MAX_LINES} lines`);
  return allOrNothing(async () => {
    const { id } = await saveRecord(cu, object, null, { ...values, status: 'Draft' }, opts);
    for (const [i, l] of lines.entries()) {
      if (!l || typeof l !== 'object' || Array.isArray(l)) throw new RecordError(`Line ${i + 1}: send each line as an object`);
      try {
        await saveRecord(cu, line.object, null, { ...l, [line.parent]: id }, opts);
      } catch (e) {
        if (!(e instanceof RecordError)) throw e;
        throw new RecordError(`Line ${i + 1}: ${Object.values(e.fieldErrors)[0] ?? e.message}`, e.status, e.fieldErrors);
      }
    }
    if (values.status && values.status !== 'Draft') await saveRecord(cu, object, id, { status: values.status }, opts);
    return id;
  });
}
