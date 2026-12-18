import { NextResponse, type NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth/current';
import { cleanFileName, MAX_FILE_BYTES } from '@/lib/data/collab';
import { cleanFileLabel } from '@/lib/data/file-labels';
import { getRecord, RecordError } from '@/lib/data/records';
import { getDb } from '@/lib/db';
import { recordFiles } from '@/lib/db/schema';

/** POST multipart: object, recordId, file (one or more) and, for objects with named documents, label. Needs edit access to the record. */
export async function POST(req: NextRequest) {
  const cu = await getCurrentUser();
  if (!cu) return NextResponse.json({ error: 'Please sign in' }, { status: 401 });
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'The upload could not be read. Files can be up to 10 MB.' }, { status: 400 });
  }
  const object = String(form.get('object') || '');
  const recordId = String(form.get('recordId') || '');
  if (!/^[A-Za-z0-9_]+$/.test(object) || !/^[0-9a-f-]{36}$/i.test(recordId)) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });

  try {
    const { object: obj, record } = await getRecord(cu, object, recordId);
    if (!record.access.edit) return NextResponse.json({ error: 'You can’t add files to this record' }, { status: 403 });
    const files = form.getAll('file').filter((f): f is File => typeof f === 'object' && 'arrayBuffer' in f);
    if (!files.length) return NextResponse.json({ error: 'Choose a file' }, { status: 400 });
    const tooBig = files.find((f) => f.size > MAX_FILE_BYTES);
    if (tooBig) return NextResponse.json({ error: `“${tooBig.name}” is larger than 10 MB` }, { status: 413 });
    const db = await getDb();
    for (const f of files) {
      await db.insert(recordFiles).values({
        orgId: cu.org.id,
        objectId: obj.id,
        recordId,
        fileName: cleanFileName(f.name),
        label: cleanFileLabel(obj.apiName, form.get('label')),
        contentType: (f.type || 'application/octet-stream').slice(0, 100),
        size: f.size,
        content: Buffer.from(await f.arrayBuffer()),
        uploadedById: cu.user.id,
      });
    }
    return NextResponse.json({ ok: true, count: files.length });
  } catch (e) {
    if (e instanceof RecordError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
