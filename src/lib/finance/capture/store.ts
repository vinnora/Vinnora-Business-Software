/** Saves an incoming bill file as a queued document. Server-only. */
import { eq, and } from 'drizzle-orm';
import { cleanFileName } from '@/lib/data/collab';
import { saveRecord } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { objects, recordFiles } from '@/lib/db/schema';
import { rawRecord, type CU } from '@/lib/finance/system';
import { ACCEPTED_TYPES, MAX_BILL_BYTES } from './types';

/** Browsers sometimes send no type, or a generic one, for PDFs and photos. */
export function billType(name: string, type: string): string | null {
  const t = type.toLowerCase();
  if (ACCEPTED_TYPES.includes(t)) return t === 'image/jpg' ? 'image/jpeg' : t;
  const ext = name.toLowerCase().split('.').pop();
  return ({ pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' } as Record<string, string>)[ext ?? ''] ?? null;
}

export class BillFileError extends Error {}

export async function storeBillFile(
  cu: CU,
  file: { name: string; type: string; bytes: Buffer },
  meta: { source: 'Upload' | 'Camera Scan' | 'Email'; emailFrom?: string; emailSubject?: string; kind?: 'Vendor Bill' | 'Expense Receipt'; employee?: string; ownerId?: string },
): Promise<{ id: string; name: string }> {
  const type = billType(file.name, file.type);
  if (!type) throw new BillFileError(`“${file.name}” is not a PDF or a JPEG, PNG, WebP or GIF image.`);
  if (file.bytes.length > MAX_BILL_BYTES) throw new BillFileError(`“${file.name}” is larger than 10 MB.`);
  if (!file.bytes.length) throw new BillFileError(`“${file.name}” is empty.`);
  const fileName = cleanFileName(file.name || 'bill');
  const { id } = await saveRecord(
    cu,
    'CapturedDocument',
    null,
    {
      status: 'Queued',
      source: meta.source,
      fileName,
      kind: meta.kind ?? 'Vendor Bill',
      ...(meta.employee ? { employee: meta.employee } : {}),
      // Receipts belong to the employee, who may not have access to the document queue itself.
      ...(meta.ownerId ? { ownerId: meta.ownerId } : {}),
      ...(meta.emailFrom ? { emailFrom: meta.emailFrom.slice(0, 250) } : {}),
      ...(meta.emailSubject ? { emailSubject: meta.emailSubject.slice(0, 250) } : {}),
    },
    { channel: meta.source === 'Email' ? 'api' : 'app', skipDuplicateCheck: true },
  );
  const db = await getDb();
  const [obj] = await db.select({ id: objects.id }).from(objects).where(and(eq(objects.orgId, cu.org.id), eq(objects.apiName, 'CapturedDocument'))).limit(1);
  await db.insert(recordFiles).values({ orgId: cu.org.id, objectId: obj.id, recordId: id, fileName, contentType: type, size: file.bytes.length, content: file.bytes, uploadedById: cu.user.id });
  return { id, name: (await rawRecord(cu.org.id, 'CapturedDocument', id))?.name ?? '' };
}
