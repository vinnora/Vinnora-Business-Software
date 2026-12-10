'use server';

/** The user's own view choices. Each user changes only their own. */
import { eq } from 'drizzle-orm';
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth/current';
import { getDb } from '@/lib/db';
import { users } from '@/lib/db/schema';

const KEY = /^[A-Za-z0-9_]{1,80}\.[A-Za-z0-9_]{1,80}$/;
const API = /^[A-Za-z0-9_]{1,80}$/;

/** Hide or show a related list ("ChildObject.field") on this user's record pages of an object. */
export async function setRelatedListHidden(objectApi: string, key: string, hidden: boolean, path: string) {
  const cu = await requireUser();
  if (!API.test(objectApi) || !KEY.test(key)) return;
  const db = await getDb();
  const prefs = cu.user.preferences ?? {};
  const now = new Set(prefs.hiddenRelatedLists?.[objectApi] ?? []);
  if (hidden) now.add(key);
  else now.delete(key);
  const lists = { ...(prefs.hiddenRelatedLists ?? {}), [objectApi]: [...now] };
  if (!lists[objectApi].length) delete lists[objectApi];
  await db.update(users).set({ preferences: { ...prefs, hiddenRelatedLists: lists } }).where(eq(users.id, cu.user.id));
  if (path.startsWith('/app/')) revalidatePath(path);
}
