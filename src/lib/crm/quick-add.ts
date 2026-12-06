'use server';

/** Quick Add Lead from a phone: name and mobile in seconds, plus an optional photo of the visiting card. */
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { cleanFileName, MAX_FILE_BYTES } from '@/lib/data/collab';
import { RecordError, saveRecord } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { recordFiles } from '@/lib/db/schema';
import { describeObject } from '@/lib/metadata/describe';

export type QuickAddState = { ok?: boolean; error?: string; id?: string; name?: string } | undefined;

export async function quickAddEnquiry(appHref: string, _prev: QuickAddState, form: FormData): Promise<QuickAddState> {
  const cu = await requireUser();
  if (!/^\/app\/[A-Za-z0-9_-]+$/.test(appHref)) return { error: 'Invalid request' };
  const name = String(form.get('name') ?? '').trim().slice(0, 120);
  const mobile = String(form.get('mobile') ?? '').trim();
  const photo = form.get('card');
  const hasPhoto = typeof photo === 'object' && photo !== null && 'size' in photo && photo.size > 0;
  if (!name && !hasPhoto) return { error: 'Enter a name, or snap the visiting card' };
  if (hasPhoto) {
    if (!/^image\//.test(photo.type)) return { error: 'The visiting card must be a photo' };
    if (photo.size > MAX_FILE_BYTES) return { error: 'The photo is larger than 10 MB' };
  }
  const obj = await describeObject(cu.org.id, 'Enquiry');
  if (!obj) return { error: 'Enquiries are not set up in this workspace' };

  const full = name || 'Visiting card lead';
  const [firstName, ...rest] = full.split(/\s+/);
  const input: Record<string, unknown> = { name: full, mobile: mobile || undefined };
  if (obj.byApi.firstName) input.firstName = firstName;
  if (obj.byApi.lastName && rest.length) input.lastName = rest.join(' ');
  for (const k of ['company', 'requirement', 'source']) {
    const v = String(form.get(k) ?? '').trim();
    if (v && obj.byApi[k]) input[k] = v;
  }
  // Company is often required: a person without one is their own customer.
  if (obj.byApi.company?.required && !input.company) input.company = full;
  try {
    const { id } = await saveRecord(cu, 'Enquiry', null, input);
    if (hasPhoto) {
      const db = await getDb();
      await db.insert(recordFiles).values({
        orgId: cu.org.id,
        objectId: obj.id,
        recordId: id,
        fileName: cleanFileName(photo.name || 'visiting-card.jpg'),
        contentType: photo.type.slice(0, 100),
        size: photo.size,
        content: Buffer.from(await photo.arrayBuffer()),
        uploadedById: cu.user.id,
      });
    }
    revalidatePath(appHref);
    return { ok: true, id, name: full };
  } catch (e) {
    if (e instanceof RecordError) return { error: Object.values(e.fieldErrors)[0] || e.messages[0]?.text || e.message };
    throw e;
  }
}
