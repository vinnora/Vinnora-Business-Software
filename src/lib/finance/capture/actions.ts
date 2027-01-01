'use server';
/** Scan Bills page: upload or photograph bills, and read a document again. */
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { requireUser } from '@/lib/auth/current';
import { siteOrigin } from '@/lib/crm/share-link';
import { objectAccess } from '@/lib/data/access';
import { getRecord, RecordError } from '@/lib/data/records';
import { patchData } from '@/lib/finance/system';
import { reportError } from '@/lib/ops/report';
import { kickBillQueue } from './process';
import { BillFileError, storeBillFile } from './store';

export type CaptureResult = { ok: true; id: string; name: string } | { ok: false; error: string };

async function canCapture() {
  const cu = await requireUser();
  if (!objectAccess(cu, 'VendorBill').create || !objectAccess(cu, 'CapturedDocument').create) throw new RecordError("You can't add vendor bills", 403);
  return cu;
}

/** One file per call, so a batch of hundreds goes up a few at a time and each shows its own result. */
export async function captureBill(form: FormData): Promise<CaptureResult> {
  try {
    const cu = await canCapture();
    const file = form.get('file');
    if (!(file instanceof File)) return { ok: false, error: 'Choose a file' };
    const source = form.get('source') === 'Camera Scan' ? 'Camera Scan' : 'Upload';
    const doc = await storeBillFile(cu, { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) }, { source });
    const origin = await siteOrigin();
    const orgId = cu.org.id;
    after(() => kickBillQueue(orgId, origin));
    return { ok: true, ...doc };
  } catch (e) {
    if (e instanceof BillFileError || e instanceof RecordError) return { ok: false, error: e.message };
    reportError('bill capture', e, 'upload');
    return { ok: false, error: 'The file could not be saved. Try again.' };
  }
}

/** Puts a document back in the queue, e.g. after setting up the AI key or adding the vendor. */
export async function rereadDocument(id: string, appHref: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const cu = await canCapture();
    const { record } = await getRecord(cu, 'CapturedDocument', id);
    if (!record.access.edit) return { ok: false, error: "You can't change this document" };
    await patchData(cu.org.id, id, { status: 'Queued', message: null });
    const origin = await siteOrigin();
    const orgId = cu.org.id;
    after(() => kickBillQueue(orgId, origin));
    revalidatePath(appHref);
    return { ok: true };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
}
