/**
 * Work made of several saves, such as receiving an order or recording production: all of it is saved,
 * or none of it, also when it is refused half-way. With a request key from the form, a repeat of a
 * request that did go through (its answer was lost, or the button was pressed twice) gives the first
 * answer again instead of doing the work again. Server-only.
 */
import { createHash } from 'node:crypto';
import { and, eq, lt, sql } from 'drizzle-orm';
import { getDb } from '@/lib/db';
import { requestKeys } from '@/lib/db/schema';
import type { CU } from '@/lib/finance/system';
import { AccessError } from './access';
import { allOrNothing, RecordError } from './records';

type Outcome = { ok: true } | { ok: false; error: string };

class Refused extends RecordError {
  constructor(readonly outcome: unknown) {
    super('Refused');
  }
}

/** Runs `fn` as one piece: what it saved is undone when it fails or answers `ok: false`. */
export async function whole<R extends Outcome>(fn: () => Promise<R>): Promise<R> {
  try {
    return await allOrNothing(async () => {
      const r = await fn();
      if (!r.ok) throw new Refused(r);
      return r;
    });
  } catch (e) {
    if (e instanceof Refused) return e.outcome as R;
    throw e;
  }
}

/** How long a repeat is recognised. */
const KEEP_DAYS = 7;

/**
 * Like `whole`, once per key of a user. The key is kept together with the work, so a request that was
 * refused or failed leaves it unused. The same key with other `input` is refused. Without a key the work
 * just runs.
 */
export async function once<R extends Outcome>(cu: CU, key: unknown, what: string, input: unknown, fn: () => Promise<R>): Promise<R> {
  if (typeof key !== 'string' || !key || key.length > 255) return whole(fn);
  const orgId = cu.org.id;
  const mine = `${cu.user.id}:${key}`;
  const hash = createHash('sha256').update(JSON.stringify([what, input])).digest('hex');
  return whole(async () => {
    const db = await getDb();
    const here = and(eq(requestKeys.orgId, orgId), eq(requestKeys.key, mine));
    // A repeat that arrives while the first is still at work waits here for its outcome.
    const [fresh] = await db.insert(requestKeys).values({ orgId, key: mine, hash }).onConflictDoNothing().returning({ key: requestKeys.key });
    if (!fresh) {
      const [was] = await db.select().from(requestKeys).where(here).limit(1);
      if (was?.hash !== hash) throw new RecordError('This was already saved, with other details. Reload the page to see it before you enter more.', 409);
      return was.result as R;
    }
    const r = await fn();
    if (r.ok) await db.update(requestKeys).set({ result: r }).where(here);
    return r;
  });
}

/** `once` for the actions behind buttons: a refusal comes back as a message. */
export async function act<R extends Outcome>(cu: CU, key: unknown, what: string, input: unknown, fn: () => Promise<R>): Promise<R | { ok: false; error: string }> {
  try {
    return await once(cu, key, what, input, fn);
  } catch (e) {
    if (e instanceof RecordError) return { ok: false, error: Object.values(e.fieldErrors).join('; ') || e.message };
    if (e instanceof AccessError) return { ok: false, error: e.message };
    throw e;
  }
}

export async function forgetOldRequests() {
  await (await getDb()).delete(requestKeys).where(lt(requestKeys.createdAt, sql`now() - ${`${KEEP_DAYS} days`}::interval`));
}
