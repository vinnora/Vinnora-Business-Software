/** Comments and files on records: reading them for the record page. Server-only. */
import { and, desc, eq, inArray } from 'drizzle-orm';
import type { CurrentUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { recordComments, recordFiles, users } from '@/lib/db/schema';

type CU = NonNullable<CurrentUser>;

export const MAX_FILE_BYTES = 10 * 1024 * 1024;

export interface CommentView {
  id: string;
  body: string;
  mentions: { id: string; name: string }[];
  authorId: string;
  author: string;
  at: string;
  edited: boolean;
}

export interface FileView {
  id: string;
  fileName: string;
  /** Which document it is, when it was attached as one. */
  label: string | null;
  contentType: string;
  size: number;
  uploadedBy: string;
  uploadedById: string | null;
  at: string;
}

async function userNames(cu: CU, ids: string[]) {
  const map = new Map<string, string>();
  if (!ids.length) return map;
  const db = await getDb();
  for (const u of await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.orgId, cu.org.id), inArray(users.id, [...new Set(ids)])))) map.set(u.id, u.name);
  return map;
}

/** Newest first. The caller checks the user may read the record. */
export async function listComments(cu: CU, recordId: string): Promise<CommentView[]> {
  const db = await getDb();
  const rows = await db
    .select()
    .from(recordComments)
    .where(and(eq(recordComments.orgId, cu.org.id), eq(recordComments.recordId, recordId)))
    .orderBy(desc(recordComments.createdAt))
    .limit(200);
  const names = await userNames(cu, rows.flatMap((r) => [r.authorId, ...r.mentions]));
  return rows.map((r) => ({
    id: r.id,
    body: r.body,
    mentions: r.mentions.filter((m) => names.has(m)).map((m) => ({ id: m, name: names.get(m)! })),
    authorId: r.authorId,
    author: names.get(r.authorId) || 'Former user',
    at: r.createdAt.toISOString(),
    edited: r.updatedAt.getTime() - r.createdAt.getTime() > 1000,
  }));
}

/** Newest first, without file contents. The caller checks the user may read the record. */
export async function listFiles(cu: CU, recordId: string): Promise<FileView[]> {
  const db = await getDb();
  const rows = await db
    .select({ id: recordFiles.id, fileName: recordFiles.fileName, label: recordFiles.label, contentType: recordFiles.contentType, size: recordFiles.size, uploadedById: recordFiles.uploadedById, createdAt: recordFiles.createdAt })
    .from(recordFiles)
    .where(and(eq(recordFiles.orgId, cu.org.id), eq(recordFiles.recordId, recordId)))
    .orderBy(desc(recordFiles.createdAt))
    .limit(200);
  const names = await userNames(cu, rows.map((r) => r.uploadedById).filter((x): x is string => Boolean(x)));
  return rows.map((r) => ({
    id: r.id,
    fileName: r.fileName,
    label: r.label,
    contentType: r.contentType,
    size: r.size,
    uploadedById: r.uploadedById,
    uploadedBy: (r.uploadedById && names.get(r.uploadedById)) || 'Former user',
    at: r.createdAt.toISOString(),
  }));
}

/** Keep a file name safe for storage and Content-Disposition. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() || 'file';
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|:*?]/g, '_').trim().slice(0, 200);
  return cleaned || 'file';
}
