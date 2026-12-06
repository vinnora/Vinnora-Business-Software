'use server';

/** Comments (with @mentions) and file deletion on records. Uploads go through /api/files. */
import { and, eq, inArray } from 'drizzle-orm';
import { headers } from 'next/headers';
import { after } from 'next/server';
import { requireUser } from '@/lib/auth/current';
import { sendEmail } from '@/lib/automation/senders';
import { getDb } from '@/lib/db';
import { recordComments, recordFiles, users } from '@/lib/db/schema';
import { getObjectById } from '@/lib/metadata/describe';
import { objectAccess } from './access';
import { getRecord, RecordError } from './records';

const SAFE = /^[A-Za-z0-9_]+$/;
const UUID_RE = /^[0-9a-f-]{36}$/i;
const MAX_COMMENT = 5000;

export type CollabResult = { ok: true } | { ok: false; error: string };

async function recordFor(object: string, recordId: string, need: 'read' | 'edit') {
  const cu = await requireUser();
  if (!SAFE.test(object) || !UUID_RE.test(recordId)) throw new RecordError('Invalid request');
  const found = await getRecord(cu, object, recordId);
  if (!found.record.access[need]) throw new RecordError(need === 'edit' ? 'You can’t change this record' : 'Record not found', 403);
  return { cu, ...found };
}

const wrap = async (fn: () => Promise<void>): Promise<CollabResult> => {
  try {
    await fn();
    return { ok: true };
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: e.message };
    throw e;
  }
};

/** Mentioned users must belong to the workspace and still be named in the text. */
async function validMentions(orgId: string, body: string, ids: string[]) {
  const list = [...new Set(ids.filter((i) => UUID_RE.test(i)))].slice(0, 20);
  if (!list.length) return [];
  const db = await getDb();
  const rows = await db.select({ id: users.id, name: users.name, email: users.email, isActive: users.isActive }).from(users).where(and(eq(users.orgId, orgId), inArray(users.id, list)));
  return rows.filter((u) => body.includes(`@${u.name}`));
}

/** Anyone who can see a record can comment on it. Mentioned people get an email (when email is set up). */
export async function addComment(object: string, recordId: string, body: string, mentionIds: string[]): Promise<CollabResult> {
  return wrap(async () => {
    const { cu, object: obj, record } = await recordFor(object, recordId, 'read');
    const text = String(body || '').trim();
    if (!text) throw new RecordError('Write a comment first');
    if (text.length > MAX_COMMENT) throw new RecordError(`Comments can be up to ${MAX_COMMENT.toLocaleString('en-IN')} characters`);
    const mentioned = await validMentions(cu.org.id, text, mentionIds);
    const db = await getDb();
    await db.insert(recordComments).values({ orgId: cu.org.id, objectId: obj.id, recordId, body: text, mentions: mentioned.map((m) => m.id), authorId: cu.user.id });

    const notify = mentioned.filter((m) => m.isActive && m.id !== cu.user.id && objectAccess(cu, obj.apiName).read);
    if (notify.length) {
      const h = await headers();
      const host = h.get('x-forwarded-host') || h.get('host');
      const proto = h.get('x-forwarded-proto') || (host?.startsWith('localhost') ? 'http' : 'https');
      const referer = h.get('referer');
      const link = referer && host && referer.includes(host) ? referer.split('?')[0] : host ? `${proto}://${host}` : '';
      const recName = String(record.values.name || obj.label);
      after(async () => {
        await sendEmail({
          fromName: cu.user.name,
          replyTo: cu.user.email,
          to: notify.map((m) => m.email),
          subject: `${cu.user.name} mentioned you on ${obj.label} ${recName}`,
          text: `${cu.user.name} mentioned you in a comment on ${obj.label} “${recName}”:\n\n${text}\n\n${link}`,
        });
      });
    }
  });
}

export async function editComment(commentId: string, body: string, mentionIds: string[]): Promise<CollabResult> {
  return wrap(async () => {
    const cu = await requireUser();
    if (!UUID_RE.test(commentId)) throw new RecordError('Invalid request');
    const text = String(body || '').trim();
    if (!text) throw new RecordError('A comment can’t be empty');
    if (text.length > MAX_COMMENT) throw new RecordError(`Comments can be up to ${MAX_COMMENT.toLocaleString('en-IN')} characters`);
    const db = await getDb();
    const [c] = await db.select().from(recordComments).where(and(eq(recordComments.id, commentId), eq(recordComments.orgId, cu.org.id))).limit(1);
    if (!c) throw new RecordError('Comment not found', 404);
    if (c.authorId !== cu.user.id) throw new RecordError('You can only edit your own comments', 403);
    const mentioned = await validMentions(cu.org.id, text, [...c.mentions, ...mentionIds]);
    await db.update(recordComments).set({ body: text, mentions: mentioned.map((m) => m.id), updatedAt: new Date() }).where(eq(recordComments.id, commentId));
  });
}

/** Authors delete their own comments; people with Modify All on the object can delete any. */
export async function deleteComment(commentId: string): Promise<CollabResult> {
  return wrap(async () => {
    const cu = await requireUser();
    if (!UUID_RE.test(commentId)) throw new RecordError('Invalid request');
    const db = await getDb();
    const [c] = await db.select().from(recordComments).where(and(eq(recordComments.id, commentId), eq(recordComments.orgId, cu.org.id))).limit(1);
    if (!c) throw new RecordError('Comment not found', 404);
    const obj = await getObjectById(cu.org.id, c.objectId);
    if (c.authorId !== cu.user.id && !(obj && objectAccess(cu, obj.apiName).modifyAll)) throw new RecordError('You can only delete your own comments', 403);
    await db.delete(recordComments).where(eq(recordComments.id, commentId));
  });
}

/** The uploader, or anyone who can edit the record, may delete a file. */
export async function deleteFile(object: string, fileId: string): Promise<CollabResult> {
  return wrap(async () => {
    const cu = await requireUser();
    if (!SAFE.test(object) || !UUID_RE.test(fileId)) throw new RecordError('Invalid request');
    const db = await getDb();
    const [f] = await db
      .select({ id: recordFiles.id, recordId: recordFiles.recordId, uploadedById: recordFiles.uploadedById })
      .from(recordFiles)
      .where(and(eq(recordFiles.id, fileId), eq(recordFiles.orgId, cu.org.id)))
      .limit(1);
    if (!f) throw new RecordError('File not found', 404);
    if (f.uploadedById !== cu.user.id) await recordFor(object, f.recordId, 'edit');
    await db.delete(recordFiles).where(eq(recordFiles.id, fileId));
  });
}
