/**
 * The parts of a daily job. Each record is its own piece of work: locked, read again and saved as a whole,
 * so one that fails doesn't stop the others, and running the job again after a crash repeats nothing that
 * was done. Server-only.
 */
import { and, eq } from 'drizzle-orm';
import { getDb, inTransaction } from '@/lib/db';
import { records, requestKeys } from '@/lib/db/schema';
import type { RawRecord } from '@/lib/finance/system';
import { reportError } from './report';

/** Part of a job failed, and was reported already: the job is tried again later. */
export class Unfinished extends Error {}

/** Something for a person in the workspace to correct (a closed period, a missing value): trying again won't help. */
const refused = (e: unknown) => {
  const status = (e as { status?: unknown } | undefined)?.status;
  return typeof status === 'number' && status < 500;
};

/** Runs `fn` with the record as it is now, locked, saving all of its work or none. Nothing happens when it is gone. */
export function withRecord(orgId: string, id: string, fn: (r: RawRecord) => Promise<unknown>): Promise<void> {
  return inTransaction(async () => {
    const db = await getDb();
    const [r] = await db
      .select({ id: records.id, name: records.name, ownerId: records.ownerId, data: records.data })
      .from(records)
      .where(and(eq(records.id, id), eq(records.orgId, orgId), eq(records.isDeleted, false)))
      .for('update');
    if (r) await fn(r);
  });
}

/** Runs `fn` the first time this key is used in the workspace (kept a week). Call it inside `withRecord`, so both are saved together. */
export async function firstTime(orgId: string, key: string, fn: () => Promise<unknown>) {
  const db = await getDb();
  const [fresh] = await db.insert(requestKeys).values({ orgId, key: `daily:${key}`, hash: '' }).onConflictDoNothing().returning({ key: requestKeys.key });
  if (fresh) await fn();
}

export interface Tasks {
  /** One piece of work for the whole workspace. */
  step(name: string, fn: () => Promise<unknown>): Promise<void>;
  /** One piece of work per record. */
  each(name: string, rows: { id: string; name: string }[], fn: (r: RawRecord) => Promise<unknown>): Promise<void>;
  /** Throws when something has to be tried again. */
  end(): void;
}

export function tasks(area: string, orgId: string, onError?: (name: string, e: unknown) => void): Tasks {
  const failed = new Map<string, number>();
  const run = async (name: string, what: string, fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      reportError(area, e, what, { org: orgId });
      onError?.(what, e);
      if (!refused(e)) failed.set(name, (failed.get(name) ?? 0) + 1);
    }
  };
  return {
    step: (name, fn) => run(name, name, fn),
    async each(name, rows, fn) {
      for (const row of rows) await run(name, `${name}: ${row.name}`, () => withRecord(orgId, row.id, fn));
    },
    end() {
      if (failed.size) throw new Unfinished(`Not finished: ${[...failed].map(([n, c]) => (c > 1 ? `${n} (${c})` : n)).join(', ')}`);
    },
  };
}
